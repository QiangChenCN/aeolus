import { Injectable } from '@nestjs/common';
import { AeolusCookieService } from '../creds/aeolus-cookie.service.js';
import { STATIC_HEADERS, ViolationApiError } from './violation-fetch.service.js';

/**
 * 违规处罚明细列表取数（独立于 `violation-fetch.service.ts` 的 CSV 下载）。
 *
 * 上游：风神 `violationOrderAeolusCenterApi.queryList/1.0`（分页 JSON 列表）。
 * cookie 探活 / 失效重登由 AeolusCookieService 负责；会话失效、限流等错误直接抛真实错误，
 * 不做反爬节奏、退避重试与去重。
 *
 * **本服务只取数**：出口是上游列表项的**原始行**（不做字典归一）。
 * 需要「中文规范键」的调用方自行用 `@aeolus/shared` 的 `normalizeViolationRow` 归一。
 */
export const VIOLATION_LIST_URL =
  'https://httpizza.ele.me/xtop/xtop.lpd.quality.control.violation.violationOrderAeolusCenterApi.queryList/1.0';

/** 站点 / 骑手下推参数（与运单 queryTracking 同口径）。 */
export interface ViolationPushFilters {
  teamIds?: Array<string | number> | string;
  rider?: string;
}

/** 单日总量超过该阈值且无下推过滤时，按 4 时段切片翻页。 */
const SEG_SPLIT_THRESHOLD = 9000;
/** 当日秒偏移（北京时间）：[0,6h) / [6h,12h) / [12h,18h) / [18h,24h)。 */
const SEGMENTS_4: Array<[number, number]> = [
  [0, 21600],
  [21600, 43200],
  [43200, 64800],
  [64800, 86400],
];
const MAX_PAGES = 200;
const DAY_MS = 86400000;
const OFFSET_MS = 8 * 3600 * 1000;

type ViolationRow = Record<string, unknown>;

@Injectable()
export class ViolationListFetchService {
  constructor(private readonly cookies: AeolusCookieService) {}

  /** 单页查询（保留原有位置参数签名，供控制器与排查脚本调用）。 */
  async queryList(
    startMs: number,
    endMs: number,
    pageNo = 1,
    pageSize = 10,
    cookie?: string,
    filters?: ViolationPushFilters,
  ): Promise<any> {
    const ck = cookie || (await this.cookies.ensure());
    return this.doQuery(ck, startMs, endMs, pageNo, pageSize, filters);
  }

  /** 单次请求，成功返回上游 result。 */
  private async doQuery(
    ck: string,
    startMs: number,
    endMs: number,
    pageNo: number,
    pageSize: number,
    filters?: ViolationPushFilters,
  ): Promise<any> {
    const request: Record<string, unknown> = {
      violationStartTime: startMs,
      violationEndTime: endMs,
      pageNo,
      pageSize,
    };
    const teamIds = this.normalizeTeamIds(filters?.teamIds);
    if (teamIds.length) request.teamIds = teamIds;
    if (filters?.rider?.trim()) request.knightInfo = filters.rider.trim();

    const defaultBody = { params: { request } };
    const url = VIOLATION_LIST_URL;
    const body = defaultBody;
    const ctrl = new AbortController();
    const timer = setTimeout(() => ctrl.abort(), 30000);
    let res: Response;
    let j: any;
    try {
      res = await fetch(url, {
        method: 'POST',
        headers: { accept: 'application/json, text/plain, */*', ...STATIC_HEADERS, cookie: ck },
        body: JSON.stringify(body),
        signal: ctrl.signal,
      });
      if (res.status === 401) {
        throw new ViolationApiError('违规处罚明细列表接口 HTTP 401（未登录）', '401');
      }
      j = await res.json();
    } finally {
      clearTimeout(timer);
    }

    const result = j && typeof j === 'object' ? j.result : null;
    if (result === null || result === undefined) {
      const err = (j || {}).error || {};
      const code = String((j || {}).code || err.name || '');
      const msg = String(err.message || err.gracefulMsg || '');
      throw new ViolationApiError(`违规处罚明细列表接口返回空 result（code=${code} ${msg}）`, code);
    }
    const code = String(result.code || '');
    if (code && code !== '200') {
      throw new ViolationApiError(`违规处罚明细列表接口错误：code=${code} msg=${result.msg}`, code);
    }
    return result;
  }

  /**
   * 从上游 result 中递归找出「列表数组」与「总数」。
   * 不预设字段名：扫描整个响应体（深度≤3），取最大的对象数组作为列表、最大的 total 作为总数。
   */
  private extractList(r: any): { list: any[]; total: number | null } {
    const arrays: any[][] = [];
    const totals: number[] = [];
    const walk = (node: any, depth: number) => {
      if (node == null || typeof node !== 'object' || depth > 3) return;
      if (Array.isArray(node)) {
        arrays.push(node);
        return;
      }
      for (const k of Object.keys(node)) {
        const v = (node as any)[k];
        if (Array.isArray(v)) arrays.push(v);
        else if (typeof v === 'number' && /total/i.test(k)) totals.push(v);
        else if (v && typeof v === 'object') walk(v, depth + 1);
      }
    };
    walk(r, 0);
    let list: any[] = [];
    for (const a of arrays) {
      if (a.length && a.every((x) => x && typeof x === 'object')) {
        if (a.length > list.length) list = a;
      }
    }
    const total = totals.length ? Math.max(...totals) : null;
    return { list, total };
  }

  /**
   * 整段区间全量：先按北京时间自然日切窗口，单日总量超阈值且无下推时再按 4 时段切片；
   * 返回 `{total, rows}`，rows 为**上游原始行**（未做字典归一）。
   */
  async queryRange(
    startMs: number,
    endMs: number,
    pageSize = 200,
    cookie?: string,
    filters?: ViolationPushFilters,
  ): Promise<{ total: number; rows: ViolationRow[] }> {
    const all: ViolationRow[] = [];
    for (const [dayStart, dayEnd] of this.dayWindows(startMs, endMs)) {
      const probe = await this.queryList(dayStart, dayEnd, 1, 1, cookie, filters);
      const { total } = this.extractList(probe);
      const segmented = total != null && total > SEG_SPLIT_THRESHOLD && !this.hasFilters(filters);
      const windows: Array<[number, number]> = segmented
        ? SEGMENTS_4.map(([a, b]) => [dayStart + a * 1000, Math.min(dayStart + b * 1000 - 1, dayEnd)])
        : [[dayStart, dayEnd]];

      for (const [ws, we] of windows) {
        const rows = await this.fetchWindow(ws, we, pageSize, cookie, filters);
        all.push(...rows);
      }
    }
    return { total: all.length, rows: all };
  }

  /** 单个时间窗自动翻页（返回上游原始行）。 */
  private async fetchWindow(
    startMs: number,
    endMs: number,
    pageSize: number,
    cookie?: string,
    filters?: ViolationPushFilters,
  ): Promise<ViolationRow[]> {
    const out: ViolationRow[] = [];
    for (let page = 1; page <= MAX_PAGES; page += 1) {
      const r = await this.queryList(startMs, endMs, page, pageSize, cookie, filters);
      const { list, total } = this.extractList(r);
      out.push(...list);
      if (total != null && total > 0 && out.length >= total) break;
      if (list.length < pageSize) break;
    }
    return out;
  }

  /** 北京时间自然日切片；上游对单次跨度有限制，逐日最稳。 */
  private dayWindows(startMs: number, endMs: number): Array<[number, number]> {
    const first = Math.floor((startMs + OFFSET_MS) / DAY_MS) * DAY_MS - OFFSET_MS;
    const out: Array<[number, number]> = [];
    for (let s = first; s <= endMs; s += DAY_MS) {
      out.push([Math.max(s, startMs), Math.min(s + DAY_MS - 1, endMs)]);
    }
    return out;
  }

  private hasFilters(filters?: ViolationPushFilters): boolean {
    if (!filters) return false;
    const teams = filters.teamIds;
    const hasTeams = Array.isArray(teams) ? teams.length > 0 : !!teams;
    return hasTeams || !!filters.rider?.trim();
  }

  /** 站点 ID 归一化：数字/字符串/逗号分隔均可，过滤非法值并去重。 */
  private normalizeTeamIds(input?: Array<string | number> | string): number[] {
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
}
