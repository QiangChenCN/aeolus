import { Injectable, Logger } from '@nestjs/common';
import { netError } from '../../../common/net-error.js';
import { AeolusCookieService } from '../creds/aeolus-cookie.service.js';

/**
 * 运单明细实时查询连接器（按 日期/站点/骑手 打 queryTracking，返回**上游原始行**，不落盘）。
 * cookie 探活 / 失效重登由 AeolusCookieService 负责；会话失效、限流等错误直接抛真实错误，
 * 不做反爬节奏、对账、去重与统计。站点/骑手下推上游，全站且无骑手的大单量日按 4 时段切片。
 *
 * **本服务只取数**：出口是上游 queryTracking 的原始行（不做展示列投影 / 时间格式化 /
 * 枚举翻译）。需要「展示行」的调用方自行用 `modules/delivery/delivery-normalize` 的
 * `normalizeOrderRow` 投影。
 */

/**
 * 运单明细实时查询连接器（按 日期/站点/骑手 打 queryTracking，返回归一化明细行，不落盘）。
 * cookie 探活 / 失效重登由 AeolusCookieService 负责；会话失效、限流等错误直接抛真实错误，
 * 不做反爬节奏、对账、去重与统计。站点/骑手下推上游，全站且无骑手的大单量日按 4 时段切片。
 */

export class AuthError extends Error {
  constructor(msg: string) {
    super(msg);
    this.name = 'AuthError';
  }
}

export const API = 'https://httpizza.ele.me/xtop/xtop.agencyTrackingFs.queryTracking/2.0';
export const PAGE_SIZE = 50;
export const TIME_FIELD = 'trackingFinish';
export const TIME_FIELDS = ['trackingCreated', 'platformBooked', 'trackingFinish'];
export const REQ_TIMEOUT_MS = 40000;

/** 大单量日切片阈值：全站且无骑手时 total 超过该值按 4 时段切，绕开 current*pageSize<10000 上限。 */
const SEG_SPLIT_THRESHOLD = 9000;
const SEGMENTS_4 = ['0-21600', '21600-43200', '43200-64800', '64800-86400'];
const FULL_DAY = '0-86400';
/** 安全上限：单段最多翻多少页，防止接口异常返回超大 total 把服务拖死。 */
const PAGE_INDEX_CAP = 190;

const HEADERS_BASE: Record<string, string> = {
  accept: 'application/json, text/plain, */*',
  'content-type': 'application/json',
  origin: 'https://aeolus.ele.me',
  referer: 'https://aeolus.ele.me/',
};

export interface QueryResult {
  rows: Record<string, unknown>[];
  total: number;
}

/** 实时查询返回结构。 */
export interface OrdersQueryResult {
  ok: true;
  date: string;
  time_field: string;
  team_ids: number[];
  rider?: string;
  total: number;
  /** 上游原始行（未投影：调用方自行做展示列映射）。 */
  rows: Record<string, unknown>[];
  elapsed_sec: number;
  truncated: boolean;
}

/** 北京时间（UTC+8）某天的 [00:00:00.000, 23:59:59.999] 毫秒区间。 */
function dayRangeMs(date: string): [number, number] {
  return [Date.parse(`${date}T00:00:00.000+08:00`), Date.parse(`${date}T23:59:59.999+08:00`)];
}

function checkTimeField(f?: string): string {
  const t = f || TIME_FIELD;
  if (!TIME_FIELDS.includes(t)) {
    throw new Error(`未知 time_field: ${t}（可用 ${TIME_FIELDS.join('/')}）`);
  }
  return t;
}

/**
 * 站点 ID 归一化：接受数字数组、字符串数组或逗号分隔字符串（GET 查询参数）。
 * 风神接口要数字 ID，这里统一过滤非法值并去重；空数组表示不按站点过滤（全站）。
 */
export function normalizeTeamIds(input?: Array<string | number> | string): number[] {
  if (input == null) return [];
  const arr = Array.isArray(input) ? input : String(input).split(',');
  const out: number[] = [];
  for (const v of arr) {
    const s = String(v).trim();
    if (!s) continue;
    const n = Number(s);
    if (!Number.isFinite(n) || !Number.isInteger(n) || n <= 0) continue;
    if (!out.includes(n)) out.push(n);
  }
  return out;
}

/** 组装单次分页请求体（与 Python build_body 逐字段一致）。teamIds/rider 为可下推过滤。 */
export function buildBody(
  startMs: number,
  endMs: number,
  current: number,
  pageSize: number,
  period = '0-86400',
  timeField?: string,
  teamIds: number[] = [],
  rider?: string,
) {
  const f = checkTimeField(timeField);
  return {
    params: {
      request: {
        [`${f}Start`]: startMs,
        [`${f}End`]: endMs,
        ...(teamIds.length ? { teamIds } : {}),
        ...(rider ? { knightInfo: rider } : {}),
        merchantConsumerDistanceStart: '0',
        merchantConsumerDistanceEnd: '999999',
        payAmountStart: '0',
        payAmountEnd: '999999',
        weightStart: '0',
        weightEnd: '999999',
        current,
        pageSize,
        trackingStateKey: 'all',
        trackingLabelKey: 'all',
        [`${f}TimePeriodList`]: [period],
      },
    },
  };
}

@Injectable()
export class DeliveryQueryService {
  private readonly logger = new Logger(DeliveryQueryService.name);

  constructor(private readonly cookies: AeolusCookieService) {}

  /** 单次分页请求：发一次 + 判别错误类型，不含重试循环。 */
  async query(opts: {
    startMs: number;
    endMs: number;
    current: number;
    pageSize?: number;
    period?: string;
    cookie: string;
    timeField?: string;
  }): Promise<QueryResult> {
    return this.requestOnce({
      startMs: opts.startMs, endMs: opts.endMs, current: opts.current,
      pageSize: opts.pageSize || PAGE_SIZE, period: opts.period || FULL_DAY,
      cookie: opts.cookie, timeField: opts.timeField || TIME_FIELD,
    });
  }

  /** 发一次请求 + 错误分类。 */
  private async requestOnce(opts: {
    startMs: number;
    endMs: number;
    current: number;
    pageSize: number;
    period: string;
    cookie: string;
    timeField: string;
    teamIds?: number[];
    rider?: string;
  }): Promise<QueryResult> {
    // 参数写死在代码常量中，不做运行时配置覆盖。
    const url = API;
    const body: unknown = buildBody(
      opts.startMs, opts.endMs, opts.current, opts.pageSize,
      opts.period, opts.timeField, opts.teamIds || [], opts.rider,
    );
    const ctrl = new AbortController();
    const timer = setTimeout(() => ctrl.abort(), REQ_TIMEOUT_MS);
    let j: any;
    try {
      const res = await fetch(url, {
        method: 'POST',
        headers: { ...HEADERS_BASE, cookie: opts.cookie },
        body: JSON.stringify(body),
        signal: ctrl.signal,
      });
      j = await res.json();
    } catch (e) {
      // 展开 cause：只留 `net fetch failed` 无法判断是 DNS / 超时 / 连接重置，
      // 远端排查只能靠猜（详见 common/net-error.ts）。
      throw netError(e);
    } finally {
      clearTimeout(timer);
    }
    const result = j && j.result;
    if (result == null) throw new AuthError('result is null（会话被顶号）');
    const code = String(result.code);
    const msg = String(result.msg ?? '');
    if (code !== '200') {
      if (code.toUpperCase().includes('FREQUENT') || msg.includes('频繁')) throw new Error(msg || 'FREQUENT');
      if (code === '401' || msg.includes('下线') || msg.includes('账户')) throw new AuthError(`${code} ${msg}`);
      throw new Error(`code=${code} msg=${msg}`);
    }
    const d = result.data || {};
    return { rows: d.data || [], total: Number(d.total || 0) };
  }

  /** 拉某一个时段（period）的全部分页。 */
  private async fetchSegment(base: {
    startMs: number;
    endMs: number;
    timeField: string;
    teamIds: number[];
    rider?: string;
    cookie: string;
  }, period: string): Promise<{ rows: Record<string, unknown>[]; total: number; truncated: boolean }> {
    const p1 = await this.requestOnce({ ...base, current: 1, pageSize: PAGE_SIZE, period });
    const total = p1.total;
    const pages = Math.ceil(total / PAGE_SIZE);
    const rows: Record<string, unknown>[] = [...p1.rows];
    for (let cur = 2; cur <= Math.min(pages, PAGE_INDEX_CAP); cur++) {
      const page = await this.requestOnce({ ...base, current: cur, pageSize: PAGE_SIZE, period });
      rows.push(...page.rows);
      if (!page.rows.length) break;
    }
    return { rows, total, truncated: pages > PAGE_INDEX_CAP };
  }

  /**
   * 按 日期/站点/骑手 实时查询运单明细。
   * 站点 → teamIds、骑手 → knightInfo 下推上游，通常只命中少量页；
   * 全站且无骑手且单日 >9000 单才按 4 时段切片。
   */
  async queryOrders(opts: {
    date?: string;
    timeField?: string;
    teamIds?: Array<string | number> | string;
    rider?: string;
  }): Promise<OrdersQueryResult> {
    const date = opts.date || new Date(Date.now() + 8 * 3600 * 1000).toISOString().slice(0, 10);
    const timeField = TIME_FIELDS.includes(opts.timeField || '') ? opts.timeField! : TIME_FIELD;
    const teamIds = normalizeTeamIds(opts.teamIds);
    const rider = (opts.rider || '').trim() || undefined;

    if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) throw new Error(`日期格式非法：${date}（应为 YYYY-MM-DD）`);
    const [startMs, endMs] = dayRangeMs(date);
    const t0 = Date.now();
    const cookie = await this.cookies.ensure();

    this.logger.log(
      `运单实时查询：date=${date} teamIds=[${teamIds.join(',') || '全站'}] rider=${rider || '—'} timeField=${timeField}`,
    );

    // 先打 1 行拿 total 决定是否切片
    const probe = await this.requestOnce({
      startMs, endMs, current: 1, pageSize: 1, period: FULL_DAY, timeField, teamIds, rider, cookie,
    });
    const total = probe.total;

    let rows: Record<string, unknown>[] = [];
    let truncated = false;
    if (total > SEG_SPLIT_THRESHOLD && !teamIds.length && !rider) {
      for (const seg of SEGMENTS_4) {
        const part = await this.fetchSegment({ startMs, endMs, timeField, teamIds, rider, cookie }, seg);
        rows.push(...part.rows);
        truncated = truncated || part.truncated;
      }
    } else if (total > 0) {
      const part = await this.fetchSegment({ startMs, endMs, timeField, teamIds, rider, cookie }, FULL_DAY);
      rows = part.rows;
      truncated = part.truncated;
    }

    return {
      ok: true,
      date,
      time_field: timeField,
      team_ids: teamIds,
      rider,
      total,
      rows,
      elapsed_sec: Math.round((Date.now() - t0) / 100) / 10,
      truncated,
    };
  }
}
