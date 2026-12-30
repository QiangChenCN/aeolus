/**
 * 定时取数作业清单（上游数据源固定周期同步 + 内置历史日补，统一调度、统一周期与开始时间配置）。
 *
 * 每个作业只负责把一个上游源取回并落一份本地原始层，随后统一失效缓存；
 * 所有看板与 Python 计算只读这份本地数据，不再各自触发上游取数。
 *
 * startTime 为北京时间「HH:MM」的起始锚点，与 intervalSec 共同决定触发时刻：
 * 以每天 startTime 为基准，每隔 intervalSec 触发一次；默认 1 天周期即每日该时刻执行。
 * 所有作业共享风神/Quark 上游，由 UpstreamFetchGateService 串行执行，避免抢会话。
 */
export type BackgroundSyncJobKey =
  | 'orders'
  | 'schedule'
  | 'attendance'
  | 'violation'
  | 'im-contact'
  | 'visit'
  | 'teams'
  | 'violation-daily'
  | 'delivery-history'
  | 'assessment-violation-history'
  | 'assessment-delivery-history';

/** 可配置周期范围（秒）：1 分钟 ~ 24 小时，防止误配成秒级打爆上游。 */
export const MIN_SYNC_INTERVAL_SEC = 60;
export const MAX_SYNC_INTERVAL_SEC = 86400;

export interface BackgroundSyncJobDef {
  key: BackgroundSyncJobKey;
  name: string;
  /** 固定周期（秒）。 */
  intervalSec: number;
  /** 北京时间起始锚点 HH:MM（与周期共同决定触发时刻）。 */
  startTime: string;
  description: string;
  target: string;
}

export const BACKGROUND_SYNC_JOBS: readonly BackgroundSyncJobDef[] = [
  {
    key: 'orders',
    name: '运单明细（风神导出）',
    intervalSec: 60,
    startTime: '08:00',
    description: '全站当日运单一次导出，仅落实时表，供运单明细/配送超时/服务质量/标准达成共用',
    target: 'PG delivery_realtime',
  },
  {
    key: 'schedule',
    name: '排班目标（风神）',
    intervalSec: 60,
    startTime: '08:00',
    description: '逐站拉取当日排班目标并展平落原始层，供标准达成/时段出勤计算',
    target: 'runtime/raw/sched',
  },
  {
    key: 'attendance',
    name: '实时考勤（风神）',
    intervalSec: 60,
    startTime: '08:00',
    description: '逐站拉取当前时段考勤快照，清空重写实时表并失效计算缓存',
    target: 'PG attendance_realtime',
  },
  {
    key: 'violation',
    name: '违规处罚明细（风神）',
    intervalSec: 180,
    startTime: '08:00',
    description: '当天全站违规明细 CSV 落实时表，供服务质量与违规处罚看板共用',
    target: 'PG violation_realtime',
  },
  {
    key: 'im-contact',
    name: 'IM 电联报表（Quark）',
    intervalSec: 1800,
    startTime: '08:05',
    description: '拉取 T-1 所在月电联与 IM 回复透视表并累计落库',
    target: 'PG im_contact_records',
  },
  {
    key: 'visit',
    name: '商家拜访记录（风神）',
    intervalSec: 3600,
    startTime: '08:10',
    description: '拉取当日商家拜访/回访明细落历史库',
    target: 'PG visit_history',
  },
  {
    key: 'teams',
    name: '站点目录（风神）',
    intervalSec: 300,
    startTime: '08:01',
    description: '强制刷新全量风神站点目录并落盘，供各看板站点选择器使用',
    target: 'runtime/teams.json',
  },
  {
    key: 'violation-daily',
    name: '违规明细当月回补',
    intervalSec: 86400,
    startTime: '03:00',
    description: '回补当月 1 号至 T-1 的全站违规处罚明细（默认每日 03:00）',
    target: 'PG violation',
  },
  {
    key: 'delivery-history',
    name: '历史运单滚动',
    intervalSec: 86400,
    startTime: '04:00',
    description: '滚动更新 T-1 ~ T-7 的运单明细并写运行状态（默认每日 04:00）',
    target: 'PG delivery_history',
  },
  {
    key: 'assessment-violation-history',
    name: '考核历史违规回补',
    intervalSec: 86400,
    startTime: '04:00',
    description: '逐日回补 T-1 ~ T-7 的全天违规明细（historyOnly，默认每日 04:00）',
    target: 'PG violation',
  },
  {
    key: 'assessment-delivery-history',
    name: '考核历史运单水位检查',
    intervalSec: 86400,
    startTime: '04:00',
    description: '检查 delivery_history 完整日期并打考核回补水位（默认每日 04:00）',
    target: 'PG assessment_backfill_state',
  },
];

/** 北京时间 HH:MM 校验（00:00 ~ 23:59）。 */
export function isValidStartTime(value: unknown): value is string {
  if (typeof value !== 'string') return false;
  const m = /^(\d{2}):(\d{2})$/.exec(value);
  if (!m) return false;
  const hh = Number(m[1]);
  const mm = Number(m[2]);
  return hh >= 0 && hh <= 23 && mm >= 0 && mm <= 59;
}

export interface BackgroundSyncJobState {
  last_run_at: string | null;
  last_run_at_ms: number | null;
  next_run_at_ms: number | null;
  last_status: 'success' | 'failed' | 'running' | 'skipped' | null;
  last_message: string;
  duration_ms: number | null;
  rows: number | null;
}

export interface BackgroundSyncRunRecord {
  job_key: BackgroundSyncJobKey;
  trigger: 'schedule' | 'manual';
  started_at: string;
  finished_at: string;
  status: 'success' | 'failed' | 'skipped';
  duration_ms: number;
  message: string;
  rows: number | null;
}
