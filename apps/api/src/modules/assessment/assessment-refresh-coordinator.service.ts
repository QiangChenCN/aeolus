import { Injectable, Logger } from '@nestjs/common';
import { ViolationFetchService } from '../../infra/fetch/sources/violation-fetch.service.js';
import { DeliveryFetchService } from '../../infra/fetch/sources/delivery-fetch.service.js';
import { parseXlsxBytes } from '../../common/delivery-xlsx-parse.js';
import { decodeCsvBytes, csvToRecords } from '../../common/csv.js';
import { AssessmentDetailStoreService } from './assessment-detail-store.service.js';
import { AssessmentCacheService } from './assessment-cache.service.js';
import { AssessmentEventBus } from './assessment-events.service.js';

export interface AssessmentRefreshOutcome {
  ok: boolean;
  violation: { ok: boolean; msg?: string; error?: string };
  delivery: { ok: boolean; msg?: string; error?: string };
  /** 各阶段耗时（毫秒）；只用于日志/排障，前端可忽略。 */
  durations_ms: { violation: number; delivery: number; total: number };
}

/**
 * 考核看板「同一天刷新」单飞：手动按钮与服务端自动 tick 共用一次取数。
 *
 * 为什么需要：手动刷新与自动 tick 各自直接打风神，重叠时会同时触发两次全站运单导出。
 * 风神导出按任务 id 认领，两个请求互相抢任务 / 排队，实测能把一次刷新从 5~15s
 * 拖到 30~180s。这里把「取数 → 落库 → 缓存失效 → SSE 广播」收口到一处，
 * 同日期的后来者直接复用在途 Promise，不再重复导出。
 */
@Injectable()
export class AssessmentRefreshCoordinatorService {
  private readonly logger = new Logger(AssessmentRefreshCoordinatorService.name);
  private readonly inFlight = new Map<string, Promise<AssessmentRefreshOutcome>>();

  constructor(
    private readonly violations: ViolationFetchService,
    private readonly orders: DeliveryFetchService,
    private readonly detail: AssessmentDetailStoreService,
    private readonly cacheSvc: AssessmentCacheService,
    private readonly events: AssessmentEventBus,
  ) {}

  isRefreshing(date: string): boolean {
    return this.inFlight.has(date);
  }

  /**
   * 考核看板违规处罚明细：直接复用「违规处罚明细导出」连接器取 CSV 原始字节，
   * 由本协调器解码/解析并写 PG（全站所有站点，与前端是否选中无关）。
   *   · 默认（手动 / 自动刷新）：只写 `violation_realtime`（当天覆盖写，source='assessment'）；
   *   · historyOnly=true（回补任务）：只写 `violation` 并打回补水位，不碰实时表。
   * 失败时不写表并抛出真实错误，不隐藏上游原因。
   */
  async refreshViolation(
    date: string,
    opts?: { historyOnly?: boolean },
  ): Promise<{ ok: boolean; msg: string }> {
    if (!/^\d{4}-\d{2}-\d{2}$/.test(date || '')) {
      throw new Error(`考核违规取数日期格式错误：${date}（需 YYYY-MM-DD）`);
    }
    const startMs = Date.parse(`${date}T00:00:00.000+08:00`);
    const endMs = Date.parse(`${date}T23:59:59.999+08:00`);
    const historyOnly = opts?.historyOnly === true;

    let rows: Record<string, string>[];
    try {
      const r = await this.violations.downloadCsv(startMs, endMs);
      // 连接器只取数（CSV 原始字节）；GBK 解码与解析由调用方做。
      rows = csvToRecords(decodeCsvBytes(r.buf));
    } catch (e) {
      const err = `违规取数失败：${(e as Error).message}`;
      this.logger.warn(err);
      throw new Error(err);
    }

    if (historyOnly) {
      await this.detail.upsertViolationHistoryDay(date, rows);
      await this.detail.markBackfill('violation', date, rows.length);
    } else {
      await this.detail.upsertViolationDay(date, rows);
    }
    const msg =
      `违规 ${rows.length} 条` +
      (historyOnly ? '（已写历史表 violation）' : '（已写实时表 violation_realtime）');
    this.logger.log(`考核看板违规取数 ${date}：${msg}`);
    return { ok: true, msg };
  }

  /**
   * 考核看板运单明细：直接复用「运单明细导出」连接器取数、解析并写实时表 delivery_realtime。
   * 时间窗：北京当日 00:00:00 ~ 当前（过去日为全天）；失败时不写表并抛出真实错误。
   */
  async refreshDelivery(date: string): Promise<{ ok: boolean; msg: string }> {
    if (!/^\d{4}-\d{2}-\d{2}$/.test(date || '')) {
      throw new Error(`考核运单取数日期格式错误：${date}（需 YYYY-MM-DD）`);
    }
    const [y, mo, day] = date.split('-').map(Number);
    const startMs = Date.UTC(y, mo - 1, day, -8, 0, 0); // 北京当日 00:00:00
    const endOfDayMs = Date.UTC(y, mo - 1, day, 16, 0, 0) - 1; // 北京当日 23:59:59.999
    const endMs = Math.min(Date.now() + 8 * 3600 * 1000, endOfDayMs); // 今日=现在;过去日=当日结束

    let rows;
    try {
      rows = parseXlsxBytes(await this.orders.fetchOrders(startMs, endMs));
    } catch (e) {
      const err = `运单取数失败：${(e as Error).message}`;
      this.logger.warn(err);
      throw new Error(err);
    }
    await this.detail.replaceDeliveryDay(date, rows as unknown as Record<string, unknown>[]);
    const msg = `运单 ${rows.length} 条（已写实时表 delivery_realtime）`;
    this.logger.log(`考核看板运单取数 ${date}：${msg}`);
    return { ok: true, msg };
  }

  refresh(date: string): Promise<AssessmentRefreshOutcome> {
    const running = this.inFlight.get(date);
    if (running) {
      this.logger.log(`考核看板刷新 ${date} 合并到已有在途刷新`);
      return running;
    }

    const started = Date.now();
    let p: Promise<AssessmentRefreshOutcome>;
    p = (async () => {
      const startedFetch = Date.now();
      // 两路必须并行：违规 CSV 与运单异步导出互不依赖，串行会让刷新耗时直接翻倍。
      const [v, d] = await Promise.all([
        this.refreshViolation(date)
          .catch((e) => ({ ok: false, error: (e as Error).message })),
        this.refreshDelivery(date)
          .catch((e) => ({ ok: false, error: (e as Error).message })),
      ]);
      const violationMs = Date.now() - startedFetch;
      const deliveryMs = violationMs;

      const ok = v.ok || d.ok;
      if (ok) {
        // 取数落盘后递增共享 generation，否则 Python 一直命中进程内旧缓存，
        // 表现就是「刷新了但数字没变」。失效与 SSE 必须在两路都落盘后各做一次。
        await this.cacheSvc.invalidate(date);
        this.events.emitUpdated(date);
      }
      const result: AssessmentRefreshOutcome = {
        ok,
        violation: { ok: v.ok, msg: (v as any).msg, error: (v as any).error },
        delivery: { ok: d.ok, msg: (d as any).msg, error: (d as any).error },
        durations_ms: {
          violation: violationMs,
          delivery: deliveryMs,
          total: Date.now() - started,
        },
      };
      this.logger.log(
        `考核看板刷新 ${date} 完成：${result.durations_ms.total}ms` +
          `（违规 ${violationMs}ms / 运单 ${deliveryMs}ms，violation.ok=${v.ok}, delivery.ok=${d.ok}）`,
      );
      return result;
    })().finally(() => {
      if (this.inFlight.get(date) === p) this.inFlight.delete(date);
    });

    this.inFlight.set(date, p);
    return p;
  }
}
