import { Injectable } from '@nestjs/common';
import { todayYmd } from '../../common/date.util.js';
import { parseXlsxBytes } from '../../common/delivery-xlsx-parse.js';
import { DeliveryFetchService } from '../../infra/fetch/sources/delivery-fetch.service.js';
import { TeamsFetchService } from '../../infra/fetch/sources/teams-fetch.service.js';
import { CacheGenerationService } from '../../infra/fetch/storage/cache-generation.service.js';
import { RefreshAllService } from '../../infra/fetch/runners/refresh-all.service.js';
import { ViolationSchedulerService } from '../../infra/fetch/runners/violation-scheduler.service.js';
import { DailyBackfillStatusService } from '../../common/daily-backfill-status.service.js';
import { DeliveryStoreService } from '../delivery/delivery-store.service.js';
import { DeliveryHistoryService } from '../delivery/delivery-history.service.js';
import { AssessmentRefreshCoordinatorService } from '../assessment/assessment-refresh-coordinator.service.js';
import { AssessmentViolationHistorySchedulerService } from '../assessment/assessment-violation-history-scheduler.service.js';
import { AssessmentDeliveryHistorySchedulerService } from '../assessment/assessment-delivery-history-scheduler.service.js';
import { VisitFetchService } from '../assessment/visit-fetch.service.js';
import { ImContactFetchService } from '../im-contact/im-contact-fetch.service.js';
import { DataPermService } from '../auth/data-perm.service.js';
import { BackgroundSyncJobKey } from './background-sync-jobs.js';

export interface SourceSyncOutcome {
  ok: boolean;
  message: string;
  rows: number | null;
}

function dayRangeMs(date: string): [number, number] {
  return [Date.parse(`${date}T00:00:00.000+08:00`), Date.parse(`${date}T23:59:59.999+08:00`)];
}

/** T-1（北京时间）所在月起止，口径与 ImContactController 一致。 */
function tMinus1Month(): { start: string; end: string } {
  const b = new Date(Date.now() + 8 * 3600 * 1000);
  const d = new Date(Date.UTC(b.getUTCFullYear(), b.getUTCMonth(), b.getUTCDate() - 1));
  const y = d.getUTCFullYear();
  const m = d.getUTCMonth();
  const pad = (n: number) => String(n).padStart(2, '0');
  return {
    start: `${y}-${pad(m + 1)}-01`,
    end: `${y}-${pad(m + 1)}-${new Date(Date.UTC(y, m + 1, 0)).getUTCDate()}`,
  };
}

/**
 * 定时取数执行器：覆盖 7 个上游数据源同步与 4 个内置历史日补，统一由周期调度器触发。
 *
 * 一次取数 → 落一份本地原始层 → 统一失效缓存；所有看板只读这份本地数据，
 * 不再由看板各自触发上游取数。所有作业共用 UpstreamFetchGateService 串行，避免抢风神会话。
 *
 * 2026-12-30：不再有「排班出勤派生数据集」步骤 —— 排班出勤看板改为按需读本地原始层
 * 现算（见 services/compute/analytics/domains/attend_period/attend_period_source.py）。
 * 落一份全站共享快照的形态已删除：它会让受限用户读到全量站点，且单站查询恒空。
 * 取数落盘后只需递增共享 generation，看板下次请求即按新数据重算。
 */
@Injectable()
export class UpstreamSourceSyncService {
  constructor(
    private readonly orders: DeliveryFetchService,
    private readonly deliveryStore: DeliveryStoreService,
    private readonly deliveryHistory: DeliveryHistoryService,
    private readonly generation: CacheGenerationService,
    private readonly refreshAll: RefreshAllService,
    private readonly teams: TeamsFetchService,
    private readonly refresher: AssessmentRefreshCoordinatorService,
    private readonly violationDaily: ViolationSchedulerService,
    private readonly assessmentViolationHistory: AssessmentViolationHistorySchedulerService,
    private readonly assessmentDeliveryHistory: AssessmentDeliveryHistorySchedulerService,
    private readonly dailyStatus: DailyBackfillStatusService,
    private readonly visit: VisitFetchService,
    private readonly imContact: ImContactFetchService,
    private readonly dataPerm: DataPermService,
  ) {}

  async sync(key: BackgroundSyncJobKey): Promise<SourceSyncOutcome> {
    switch (key) {
      case 'orders': return this.syncOrders();
      case 'schedule': return this.syncSchedule();
      case 'attendance': return this.syncAttendance();
      case 'violation': return this.syncViolation();
      case 'im-contact': return this.syncImContact();
      case 'visit': return this.syncVisit();
      case 'teams': return this.syncTeams();
      case 'violation-daily': return this.syncDaily('violation-daily');
      case 'delivery-history': return this.syncDaily('delivery-history');
      case 'assessment-violation-history': return this.syncDaily('assessment-violation-history');
      case 'assessment-delivery-history': return this.syncDaily('assessment-delivery-history');
    }
  }

  /** 内置历史日补均无 @Cron 固定触发，由本调度按可配置周期调用；状态由各服务写 DailyBackfillStatusService。 */
  private async syncDaily(
    key: 'violation-daily' | 'delivery-history' | 'assessment-violation-history' | 'assessment-delivery-history',
  ): Promise<SourceSyncOutcome> {
    try {
      switch (key) {
        case 'violation-daily': await this.violationDaily.dailyTMinus1(); break;
        case 'delivery-history': await this.deliveryHistory.dailyRollup(); break;
        case 'assessment-violation-history': await this.assessmentViolationHistory.dailyBackfill(); break;
        case 'assessment-delivery-history': await this.assessmentDeliveryHistory.dailyBackfill(); break;
      }
    } catch (e) {
      return { ok: false, message: (e as Error).message, rows: null };
    }
    const st = this.dailyStatus.get(key);
    return {
      ok: st.last_status !== 'failed',
      message: st.last_message || '完成',
      rows: st.rows,
    };
  }

  /** 组织架构下配置的全部站点 id（去重），供逐站源级取数遍历。 */
  private visibleTeamIds(): string[] {
    const ids = new Set<string>();
    for (const list of Object.values(this.dataPerm.orgCities())) {
      for (const id of list || []) ids.add(String(id));
    }
    return [...ids];
  }

  /**
   * 运单明细：一次全站异步导出 → 唯一落点 PG delivery_realtime（当天），
   * 供运单明细 / 配送超时 / 服务质量 / 标准达成 / Python 计算共用；历史在 delivery_history。
   */
  private async syncOrders(): Promise<SourceSyncOutcome> {
    const date = todayYmd();
    const [startMs, endMs] = dayRangeMs(date);
    const buf = await this.orders.fetchOrders(startMs, endMs, 'trackingFinish');
    const rows = parseXlsxBytes(buf);
    const withTeam = rows.filter((r) => String(r['teamId'] ?? '').trim() !== '');
    const saved = await this.deliveryStore.replaceDay(date, withTeam);
    await this.deliveryStore.purgeOtherDays(date);
    await this.generation.bumpAll();
    return {
      ok: true,
      message: `运单 ${rows.length} 条，实时表入库 ${saved} 条`,
      rows: saved,
    };
  }

  /** 排班目标：逐站拉排班统计 → 展平落原始层（供标准达成 / 时段出勤计算）。 */
  private async syncSchedule(): Promise<SourceSyncOutcome> {
    const date = todayYmd();
    const teams = this.visibleTeamIds();
    if (!teams.length) return { ok: false, message: '无站点配置，跳过排班同步', rows: 0 };
    let ok = 0;
    let rows = 0;
    for (const team of teams) {
      const r = await this.refreshAll.fetchSchedule(team, date);
      if (r.ok) { ok += 1; rows += r.rows; }
    }
    if (ok) await this.generation.bumpAll();
    return {
      ok: ok === teams.length,
      message: `排班目标 ${ok}/${teams.length} 站，展平 ${rows} 行`,
      rows,
    };
  }

  /** 实时考勤：逐站拉当前时段考勤 → 写 attendance_realtime 表并失效缓存。 */
  private async syncAttendance(): Promise<SourceSyncOutcome> {
    const date = todayYmd();
    const teams = this.visibleTeamIds();
    if (!teams.length) return { ok: false, message: '无站点配置，跳过考勤同步', rows: 0 };
    let ok = 0;
    let riders = 0;
    for (const team of teams) {
      const r = await this.refreshAll.fetchAttendance(team, date);
      if (r.ok) { ok += 1; riders += r.rows; }
    }
    if (ok) await this.generation.bumpAll();
    return {
      ok: ok === teams.length,
      message: `实时考勤 ${ok}/${teams.length} 站，${riders} 人`,
      rows: riders,
    };
  }

  /** 违规处罚明细：当天全站 CSV → 落 PG violation_realtime（服务质量 / 违规处罚看板共用）。 */
  private async syncViolation(): Promise<SourceSyncOutcome> {
    const date = todayYmd();
    const r = await this.refresher.refreshViolation(date);
    if (r.ok) await this.generation.bumpAll();
    return { ok: r.ok, message: r.msg, rows: null };
  }

  /** IM 电联：T-1 所在月报表累计落库。 */
  private async syncImContact(): Promise<SourceSyncOutcome> {
    const { start, end } = tMinus1Month();
    const r = await this.imContact.fetchAndLand(start, end);
    if (r.ok) await this.generation.bumpAll();
    return {
      ok: r.ok,
      message: r.ok ? `${start} ~ ${end}：${r.msg || '同步完成'}` : (r.msg || '同步失败'),
      rows: null,
    };
  }

  /** 商家拜访记录。 */
  private async syncVisit(): Promise<SourceSyncOutcome> {
    const r = await this.visit.fetchAndLand(undefined, todayYmd());
    if (r.ok) await this.generation.bumpAll();
    return { ok: r.ok, message: r.msg, rows: r.total ?? null };
  }

  /** 风神站点目录（5 分钟缓存，落 runtime/teams.json）。 */
  private async syncTeams(): Promise<SourceSyncOutcome> {
    const r = await this.teams.fetchAll(true);
    const list = r.teams || [];
    return {
      ok: list.length > 0,
      message: `站点目录 ${list.length} 个${r.source ? `（${r.source}）` : ''}`,
      rows: list.length,
    };
  }
}
