import { RequirePerm } from '../../common/decorators/require-perm.decorator.js';
import { Body, Controller, Get, Logger, Post, Sse } from '@nestjs/common';
import { MessageEvent } from '@nestjs/common';
import { Observable } from 'rxjs';
import { map } from 'rxjs/operators';
import { AssessmentViolationFetchService } from './assessment-violation-fetch.service.js';
import { AssessmentDeliveryFetchService } from './assessment-delivery-fetch.service.js';
import { VisitFetchService } from './visit-fetch.service.js';
import { AssessmentCooldownService } from './assessment-cooldown.service.js';
import { AssessmentCacheService } from './assessment-cache.service.js';
import { backfillDates, beijingDate } from './assessment-date.util.js';
import { AssessmentEventBus } from './assessment-events.service.js';
import { AssessmentAutoRefreshService } from './assessment-auto-refresh.service.js';
import { AssessmentRefreshCoordinatorService } from './assessment-refresh-coordinator.service.js';
import { DeliveryHistoryService } from '../delivery/delivery-history.service.js';
import { AssessmentDetailStoreService } from './assessment-detail-store.service.js';

/**
 * 考核看板自有取数端点。
 *
 * 注意：前缀用 `api/assessment-fetch` 而非 `api/assessment` —— 后者被 ProxyController 的
 * 通配 `assessment/{*path}` 转发给 Python，新原生端点若落在同前缀下会被通配吞掉。
 * 这里用独立前缀，彻底避开代理通配，互不干扰。
 *
 *   · `POST /api/assessment-fetch/refresh`   统一刷新（违规 + 运单两路 → PG 实时表，前端看板主用）
 *   · `POST /api/assessment-fetch/violation` 单独违规取数（兼容旧调用）
 *   · `POST /api/assessment-fetch/delivery`  单独运单取数（兼容旧调用）
 */
@Controller('api/assessment-fetch')
export class AssessmentController {
  private readonly logger = new Logger(AssessmentController.name);
  constructor(
    private readonly violationSvc: AssessmentViolationFetchService,
    private readonly deliverySvc: AssessmentDeliveryFetchService,
    private readonly visitSvc: VisitFetchService,
    private readonly cooldownSvc: AssessmentCooldownService,
    private readonly cacheSvc: AssessmentCacheService,
    private readonly events: AssessmentEventBus,
    private readonly auto: AssessmentAutoRefreshService,
    private readonly refresher: AssessmentRefreshCoordinatorService,
    private readonly deliveryHistorySvc: DeliveryHistoryService,
    private readonly detailStore: AssessmentDetailStoreService,
  ) {}

  /** 手动刷新冷却状态查询（页面加载恢复读秒用）。 */
  @RequirePerm('view')
  @Get('refresh-cooldown')
  getCooldown() {
    return this.cooldownSvc.status();
  }

  /** 主动写入一次冷却时间戳（如从自动切回手动时，默认进入 1 分钟冷却）。不触发取数。 */
  @RequirePerm('view')
  @Post('refresh-cooldown')
  markCooldown() {
    this.cooldownSvc.mark();
    return this.cooldownSvc.status();
  }

  /**
   * 拉取考核看板违规处罚明细（自有取数）：取 date 全天 → 按站点分组 → 落盘自有命名空间。
   * 入参：teams（站点 id 列表，必填）、date（YYYY-MM-DD，缺省今天）、
   *       manual（是否由前端「手动刷新按钮」触发；为 true 时走 1 分钟冷却节流并写入冷却时间戳，
   *       自动轮询不传，跳过冷却）。
   * 返回 {ok, msg, remaining_sec?}；冷却中返回 {ok:false, cooldown:true, remaining_sec}。
   */
  @RequirePerm('view')
  @Post('violation')
  async fetchViolation(@Body() b: { teams?: string[]; date?: string; manual?: boolean }) {
    const date =
      (b.date || '').trim() ||
      new Date(Date.now() + 8 * 3600 * 1000).toISOString().slice(0, 10);
    const teams = (b.teams || []).map(String).filter(Boolean);
    if (!teams.length) return { ok: false, error: 'teams 不能为空' };
    const manual = b.manual === true;
    if (manual && !this.cooldownSvc.tryBegin()) {
      return {
        ok: false,
        cooldown: true,
        remaining_sec: this.cooldownSvc.remainingSec(),
        error: '手动刷新冷却中，请稍后再试',
      };
    }
    try {
      const r = await this.violationSvc.fetchAndLand(teams, date);
      // 取数落盘后必须递增共享 generation，否则 Python 一直命中进程内旧缓存，
      // 表现就是「刷新了但数字没变」。
      if (r.ok) {
        // 违规明细是全站合并的全局单文件（fetchAndLand 忽略 teams 参数全站拉取），
        // 取数成功后递增当天全部站点的 generation，与运单取数保持一致。
        await this.cacheSvc.invalidate(date);
        this.events.emitUpdated(date);
      }
      if (manual) this.cooldownSvc.finish(r.ok);
      return {
        ok: r.ok,
        msg: r.msg,
        ...(manual ? { remaining_sec: this.cooldownSvc.remainingSec() } : {}),
      };
    } catch (e) {
      if (manual) this.cooldownSvc.finish(false);
      return { ok: false, error: (e as Error).message };
    }
  }

  /**
   * 拉取考核看板运单明细（兼容旧调用）：抓 date 当日（实时，截至当前）全站运单 →
   * UPSERT 到 PG `delivery_realtime`。看板主流程请走 /refresh 统一端点。
   * 入参：date（YYYY-MM-DD，缺省今天）。返回 {ok, msg}。
   * 运单是全站单文件，取数成功后必须递增当天**全部站点**的共享 generation
   * （否则 Python 仍返回旧聚合结果，表现就是「刷新了但推配送/完成/T8 没变」）。
   */
  @RequirePerm('view')
  @Post('delivery')
  async fetchDelivery(@Body() b: { date?: string }) {
    const date =
      (b.date || '').trim() ||
      new Date(Date.now() + 8 * 3600 * 1000).toISOString().slice(0, 10);
    try {
      const r = await this.deliverySvc.fetchAndLand(date);
      if (r.ok) {
        await this.cacheSvc.invalidate(date);
        // 取数落盘 + 缓存失效完成 → 通知所有前端「已更新」，由其回读（SSE 推送）。
        this.events.emitUpdated(date);
      }
      return { ok: r.ok, msg: r.msg };
    } catch (e) {
      return { ok: false, error: (e as Error).message };
    }
  }

  /**
   * 统一刷新：违规 + 运单两路并行，一次冷却占用、一次缓存失效、一次 SSE 广播。
   * 前端刷新按钮与自动轮询都走这里，避免两个独立端点各自判冷却导致
   * 「违规被拦但运单已刷新」的半刷新状态（旧实现的真实缺陷）。
   */
  @RequirePerm('view')
  @Post('refresh')
  async refreshAll(@Body() b: { teams?: string[]; date?: string; manual?: boolean }) {
    const date =
      (b.date || '').trim() || beijingDate(new Date());
    const manual = b.manual === true;
    if (manual && !this.cooldownSvc.tryBegin()) {
      const status = this.cooldownSvc.status();
      // 在途刷新期间 tryBegin 也会失败，此时冷却可能已归零：给 retry_after_sec 让前端
      // 继续读秒，避免按钮显示「可用」而请求反复被在途单飞合并/拦下。
      const cooldown = {
        ok: false as const,
        cooldown: true as const,
        pending: status.pending,
        remaining_sec: status.remaining_sec,
        retry_after_sec: status.remaining_sec > 0 ? status.remaining_sec : 1,
        status,
        error: status.remaining_sec > 0 ? '手动刷新冷却中，请稍后再试' : '已有刷新在途，请稍后再试',
      };
      return { ...cooldown, violation: cooldown, delivery: cooldown };
    }
    try {
      // 同一天的刷新（手动 / 自动 / 多端并发）由协调器单飞：重叠时复用在途取数，
      // 不再重复触发风神全站导出 —— 这是偶发 30~180s 长等待的主要来源。
      const r = await this.refresher.refresh(date);
      if (manual) this.cooldownSvc.finish(r.ok);
      return {
        ok: r.ok,
        violation: r.violation,
        delivery: r.delivery,
        durations_ms: r.durations_ms,
        ...(manual ? { remaining_sec: this.cooldownSvc.remainingSec(), status: this.cooldownSvc.status() } : {}),
      };
    } catch (e) {
      if (manual) this.cooldownSvc.finish(false);
      const err = { ok: false, error: (e as Error).message };
      return { ...err, violation: err, delivery: err };
    }
  }

  /**
   * 手动回补历史表（运单 delivery_history / 违规 violation）：与每日 04:00 定时回补同源。
   *   · 运单：调 DeliveryHistoryService.rollup（唯一写入者，整日覆盖写 delivery_history），
   *     成功后打回补水位（2026-12-12 起考核侧不再自写 delivery 表）；
   *   · 违规：violationSvc.fetchAndLand(historyOnly=true) 幂等 UPSERT 写 violation。
   * 用于定时任务未执行的场景：本地开发机 / 服务器停机跨 04:00、单日回补失败等。
   * 入参：dates（显式日期列表，YYYY-MM-DD）或 days（回补前 N 天 T-1~T-N，1~31，缺省 7）；
   *       两者都缺省时按 days=7 回补。
   * 返回 {ok, results:[{date, delivery, violation}]}；单日失败不影响其余日期。
   */
  @RequirePerm('view')
  @Post('backfill-history')
  async backfillHistory(@Body() b: { dates?: string[]; days?: number }) {
    const explicit = (b?.dates || []).map((s) => String(s).trim()).filter(Boolean);
    const days = Math.max(1, Math.min(31, Number(b?.days) || 7));
    const list: string[] = explicit.length
      ? Array.from(new Set(explicit)).sort()
      : backfillDates(days).sort();
    const results: Array<{
      date: string;
      delivery: { ok: boolean; msg?: string; error?: string };
      violation: { ok: boolean; msg?: string; error?: string };
    }> = [];
    for (const ds of list) {
      // 运单：走运单明细看板的 rollup（唯一写入者），再按实际入库行数打水位。
      let delivery: { ok: boolean; msg?: string; error?: string };
      try {
        const r = await this.deliveryHistorySvc.rollup([ds], {
          source: 'assessment.backfill-history',
          operator: 'api',
        });
        const day = r.days.find((d) => d.date === ds);
        if (day?.status === 'ok' && day.saved > 0) {
          await this.detailStore.markBackfill('delivery', ds, day.saved);
          delivery = { ok: true, msg: `delivery_history 入库 ${day.saved} 条` };
        } else {
          delivery = {
            ok: false,
            error: day?.error || 'delivery_history 未写入（取数为空或失败）',
          };
        }
      } catch (e) {
        delivery = { ok: false, error: (e as Error).message };
      }
      // 违规：串行取数，幂等 UPSERT 写历史表。
      const violation = await this.violationSvc
        .fetchAndLand([], ds, { historyOnly: true })
        .catch((e: unknown) => ({ ok: false, error: (e as Error).message }));
      results.push({ date: ds, delivery, violation });
      if (delivery.ok || violation.ok) {
        // 回补落库后递增该日期的 generation，保证回读即新数据。
        await this.cacheSvc.invalidate(ds);
      }
    }
    const okDays = results.filter((r) => r.delivery.ok && r.violation.ok).length;
    this.logger.log(`手动历史回补：成功 ${okDays}/${list.length} 天（${list.join(', ')}）`);
    return { ok: okDays === list.length, results };
  }

  /**
   * SSE 端点：考核看板取数完成后推送 `{type:'updated', date, at}`。
   * 前端 `EventSource('/api/assessment-fetch/stream')` 订阅，收到后回读，
   * 替代固定间隔盲轮询，且任一端取数 → 所有在线前端实时刷新。
   */
  @RequirePerm('view')
  @Sse('stream')
  stream(): Observable<MessageEvent> {
    // 附带服务端权威时钟/冷却/自动调度状态：前端收到 updated 后按绝对到期时刻校准读秒，
    // 不再从「取数完成」本地盲倒数（自动调度以取数开始时刻计时，二者相差整个取数耗时）。
    return this.events.toMessage().pipe(
      map((ev) => {
        try {
          const payload = JSON.parse(String(ev.data));
          const enriched = {
            ...payload,
            server_time_ms: Date.now(),
            cooldown: this.cooldownSvc.status(),
            auto: this.auto.getConfig(),
          };
          return { ...ev, data: JSON.stringify(enriched) } as MessageEvent;
        } catch {
          return ev;
        }
      }),
    );
  }

  /**
   * 拉取商家拜访明细（新专送拜访，15 分）：调风神 xtop querySubTaskPage → 落历史库。
   * 入参：mainTaskId（缺省 VISIT_MAIN_TASK_ID / 91467）、date（YYYY-MM-DD，缺省今天）。
   * 返回 {ok, msg, visited, total}（提取不到时 visited/total 为 null，由计算侧降级）。
   */
  @RequirePerm('view')
  @Post('visit')
  async fetchVisit(@Body() b: { mainTaskId?: number; date?: string }) {
    try {
      const r = await this.visitSvc.fetchAndLand(b.mainTaskId, b.date);
      return r;
    } catch (e) {
      return { ok: false, error: (e as Error).message };
    }
  }

  /** 读取服务端自动取数配置（enabled / intervalSec，多端共享）。 */
  @RequirePerm('view')
  @Get('auto')
  getAuto() {
    return this.auto.getConfig();
  }

  /**
   * 写入服务端自动取数配置：前端「自动/手动」开关与间隔选择落在这里（多端共享，末次写入生效）。
   * 自动 = 服务端按 intervalSec 定时取数并推送；手动 = 关闭服务端定时，仅手动刷新按钮取数。
   * 写操作比读操作敏感，单独用 data:auto-refresh 管控；自动调度走内部 service，不受此码影响。
   */
  @RequirePerm('data:auto-refresh')
  @Post('auto')
  setAuto(@Body() b: { enabled?: boolean; intervalSec?: number }) {
    this.auto.setConfig(b.enabled === true, b.intervalSec);
    return this.auto.getConfig();
  }

}
