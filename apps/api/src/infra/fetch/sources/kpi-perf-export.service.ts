import { Injectable, Logger } from '@nestjs/common';
import * as XLSX from 'xlsx';
import { AeolusCookieService } from '../creds/aeolus-cookie.service.js';
import { netError } from '../../../common/net-error.js';

/**
 * 绩效考核明细导出连接器（纯取数，覆盖三个 tab）。
 *
 * 对应页面「绩效考核明细 → UB商绩效 →」下的：
 *   · TRACK_UB           UB考核运单明细
 *   · DAY_DATA_UB        UB日指标达成
 *   · RIDER_DAY_DATA_UB  UB骑手日明细
 *
 * 页面原链路是 asyncExportDetail → 后台整理（queryDownloadRecords 的 INIT/SUCCESS/FAILED）
 * → getDownloadUrl 下载；整理耗时数分钟、失败率高。实测直调同步 exportDetail 更快更稳。
 *
 * 同步导出的安全切片（实测，code=303 / message「导出数据量大于同步导出最大限制」）：
 *   · TRACK_UB：1 天（2 天即超限；单日约 8300 行 / 2.5MB，6~7s）
 *   · DAY_DATA_UB：31 天（整月 33KB，1.4s）
 *   · RIDER_DAY_DATA_UB：7 天（10 天即超限；7 天 960KB，4.2s）
 * 切片间固定间隔 60s（10s 会撞 code=303「请求太频繁！」）；
 * 若某切片仍报数据量超限，自动减半切片重试，不吞错误。
 *
 * 本连接器只取数，**不做字段映射**：单文件直出上游字节，多切片按原表头拼接行。
 */
const EXPORT_URL =
  'https://httpizza.ele.me/xtop/xtop.performance.fs.opp.perfDetail.exportDetail/1.0';

const HEADERS_BASE: Record<string, string> = {
  accept: 'application/json, text/plain, */*',
  'content-type': 'application/json',
  origin: 'https://a.ele.me',
  referer: 'https://a.ele.me/app/fnjp-gfe/pikipek-apps/kpi/index.html?platform=fs',
};

export const KPI_EXPORT_TABS = {
  ORDER: 'TRACK_UB',
  DAY_DATA: 'DAY_DATA_UB',
  RIDER_DAY: 'RIDER_DAY_DATA_UB',
} as const;

const DEFAULT_PLAN_TYPE = 'UPLUS_AGENCY';
/** 相邻两次上游调用的间隔（ms）：实测 10s 会撞「请求太频繁」，60s 稳定。 */
const DAY_INTERVAL_MS = 60_000;
/** 上游 code=303「请求太频繁！」的退避重试间隔（ms）；实测 30s 仍可能被限。 */
const RATE_LIMIT_BACKOFF_MS = [60_000, 90_000];
/** 与上游 DateRangePicker 的 limitDays 对齐，单次最多 31 个自然日。 */
const MAX_DAYS = 31;
const REQUEST_TIMEOUT_MS = 120_000;
const DAY_MS = 86_400_000;
const SIZE_LIMIT_MSG = '导出数据量大于同步导出最大限制';

interface Chunk {
  startMs: number;
  endMs: number;
  dates: string[];
}

interface DayFile {
  dates: string[];
  buffer: Buffer;
  fileName: string;
  extension: string;
}

export interface KpiPerfExportOptions {
  /** 北京时间某天 YYYY-MM-DD，取该日全天；缺省用页面默认窗（本月1号到T-1）。 */
  date?: string;
  /** 任意毫秒时间窗，给了就覆盖 date / 默认窗。 */
  startMs?: number;
  endMs?: number;
  /** 方案类型，默认 UPLUS_AGENCY（UB商绩效）。 */
  planType?: string;
  /** 子 tab 编码，默认 TRACK_UB（UB考核运单明细）。 */
  tabCode?: string;
  /** 其余上游 queryParam（如 agency_id 等页面筛选项）；日期由本服务切片控制。 */
  queryParam?: Record<string, unknown>;
  /** 可选，缺省使用 AeolusCookieService 共享登录态。 */
  cookie?: string;
  /** 相邻两次调用的间隔（ms），默认 60_000；调试可覆写。 */
  dayIntervalMs?: number;
  /** 每片自然日数；缺省按 tabCode 取实测安全值。 */
  chunkDays?: number;
}

export interface KpiPerfExportResult {
  /** xlsx 原始字节（单片直出；多片按原表头拼接后的 xlsx）。 */
  buffer: Buffer;
  fileName: string;
  extension: string;
  /** 实际导出的自然日数量。 */
  dayCount: number;
  /** 每天的日期（YYYY-MM-DD，北京时间）。 */
  dates: string[];
}

/** 北京时间当天 00:00:00.000 对应的毫秒戳（UTC+8 固定偏移，不依赖宿主时区）。 */
function beijingDayStart(ms: number): number {
  return Math.floor((ms + 8 * 3600 * 1000) / DAY_MS) * DAY_MS - 8 * 3600 * 1000;
}

function ymdOfBeijingDay(dayStartMs: number): string {
  return new Date(dayStartMs + 8 * 3600 * 1000).toISOString().slice(0, 10);
}

function dayRangeMs(date: string): [number, number] {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) {
    throw new Error(`date 格式应为 YYYY-MM-DD：${date}`);
  }
  const s = Date.parse(`${date}T00:00:00.000+08:00`);
  return [s, s + DAY_MS - 1];
}

/** 页面默认窗：本月 1 号到 T-1；今天为 1 号时退化为上月 1 号到上月月末。 */
function defaultRangeMs(): [number, number] {
  const yesterday = Date.now() - DAY_MS;
  const y = new Date(yesterday + 8 * 3600 * 1000);
  const firstOfMonth = Date.UTC(y.getUTCFullYear(), y.getUTCMonth(), 1) - 8 * 3600 * 1000;
  return [firstOfMonth, beijingDayStart(yesterday) + DAY_MS - 1];
}

function splitChunks(startMs: number, endMs: number, chunkDays: number): Chunk[] {
  const out: Chunk[] = [];
  const first = beijingDayStart(startMs);
  for (let s = first; s <= endMs; s += chunkDays * DAY_MS) {
    const cs = Math.max(s, startMs);
    const ce = Math.min(s + chunkDays * DAY_MS - 1, endMs);
    if (cs > ce) continue;
    const dates: string[] = [];
    for (let d = s; d < s + chunkDays * DAY_MS && d <= endMs; d += DAY_MS) {
      dates.push(ymdOfBeijingDay(d));
    }
    out.push({ startMs: cs, endMs: ce, dates });
  }
  return out;
}

/** 只按原表头拼接各切片 xlsx 的行，不做字段映射/重命名。 */
function mergeXlsxBuffers(files: DayFile[]): Buffer {
  const header0: unknown[] = [];
  const rows: unknown[][] = [];
  for (const f of files) {
    const wb = XLSX.read(f.buffer, { type: 'buffer', raw: true });
    const ws = wb.Sheets[wb.SheetNames[0]];
    if (!ws) throw new Error(`考核明细 xlsx 无工作表：${f.dates.join(',')}`);
    const table = XLSX.utils.sheet_to_json(ws, { header: 1, defval: null, raw: true }) as unknown[][];
    if (!table.length) continue;
    const hdr = table[0];
    if (!header0.length) {
      header0.push(...hdr);
      rows.push(hdr);
    } else if (hdr.length !== header0.length || hdr.some((v, i) => String(v) !== String(header0[i]))) {
      throw new Error(`考核明细 ${f.dates.join(',')} 表头与首片不一致，拒绝拼接`);
    }
    for (let i = 1; i < table.length; i++) rows.push(table[i]);
  }
  if (!rows.length) throw new Error('考核明细导出所有切片均无数据');
  const out = XLSX.utils.aoa_to_sheet(rows);
  return XLSX.write(
    { SheetNames: ['Sheet1'], Sheets: { Sheet1: out } },
    { type: 'buffer', bookType: 'xlsx', compression: true },
  ) as Buffer;
}

@Injectable()
export class KpiPerfExportService {
  private readonly logger = new Logger(KpiPerfExportService.name);

  constructor(private readonly cookies: AeolusCookieService) {}

  /** 取回指定 tab 的 xlsx；按 tab 安全切片逐片取数，失败时直接抛上游真实错误。 */
  async exportTab(opts: KpiPerfExportOptions = {}): Promise<KpiPerfExportResult> {
    const explicitCookie = opts.cookie || undefined;
    let ck = explicitCookie || (await this.cookies.ensure());
    const [startMs, endMs] =
      opts.startMs != null && opts.endMs != null
        ? [Number(opts.startMs), Number(opts.endMs)]
        : opts.date
          ? dayRangeMs(opts.date)
          : defaultRangeMs();
    if (!Number.isFinite(startMs) || !Number.isFinite(endMs) || startMs > endMs) {
      throw new Error(`无效时间窗：start_ms=${startMs} end_ms=${endMs}`);
    }
    const allDays = splitChunks(startMs, endMs, 1).length;
    if (!allDays) throw new Error(`无效时间窗：start_ms=${startMs} end_ms=${endMs}`);
    if (allDays > MAX_DAYS) {
      throw new Error(`考核明细单次最多导出 ${MAX_DAYS} 天，当前 ${allDays} 天，请拆分时间窗`);
    }
    const tabCode = opts.tabCode || KPI_EXPORT_TABS.ORDER;
    const planType = opts.planType || DEFAULT_PLAN_TYPE;
    const interval = opts.dayIntervalMs ?? DAY_INTERVAL_MS;
    const baseParam: Record<string, unknown> = { ...(opts.queryParam || {}) };
    delete baseParam.ds;
    const chunkDays = Math.max(
      1,
      Math.min(MAX_DAYS, opts.chunkDays ?? this.defaultChunkDays(tabCode)),
    );
    const chunks = splitChunks(startMs, endMs, chunkDays);

    const files: DayFile[] = [];
    for (let i = 0; i < chunks.length; i++) {
      if (i > 0 && interval > 0) await new Promise((r) => setTimeout(r, interval));
      const chunk = chunks[i];
      const label = chunk.dates.length === 1 ? chunk.dates[0] : `${chunk.dates[0]}~${chunk.dates[chunk.dates.length - 1]}`;
      this.logger.log(
        `考核明细导出 ${tabCode} ${label}（${i + 1}/${chunks.length}，${chunk.dates.length} 天）`,
      );
      let file: { buffer: Buffer; fileName: string; extension: string };
      try {
        file = await this.fetchChunkWithFallback(
          { startMs: chunk.startMs, endMs: chunk.endMs, dates: chunk.dates },
          chunkDays,
          { planType, tabCode, baseParam },
          ck,
          interval,
        );
      } catch (e) {
        if (!explicitCookie && this.isAuthError(e)) {
          this.logger.warn('考核明细导出会话失效，重登后重试一次');
          ck = await this.cookies.relogin();
          file = await this.fetchChunkWithFallback(
            { startMs: chunk.startMs, endMs: chunk.endMs, dates: chunk.dates },
            chunkDays,
            { planType, tabCode, baseParam },
            ck,
            interval,
          );
        } else {
          throw e;
        }
      }
      files.push({ ...file, dates: chunk.dates });
    }
    const dates = files.flatMap((f) => f.dates);
    if (files.length === 1) {
      return { ...files[0], dayCount: dates.length, dates };
    }
    return {
      buffer: mergeXlsxBuffers(files),
      fileName: `考核明细_${tabCode}_${dates[0]}_${dates[dates.length - 1]}`,
      extension: 'xlsx',
      dayCount: dates.length,
      dates,
    };
  }

  private defaultChunkDays(tabCode: string): number {
    switch (tabCode) {
      case KPI_EXPORT_TABS.DAY_DATA:
        return 31;
      case KPI_EXPORT_TABS.RIDER_DAY:
        return 7;
      default:
        return 1;
    }
  }

  /** 切片报「数据量大于同步导出最大限制」时，自动减半切片重试（最少 1 天）。 */
  private async fetchChunkWithFallback(
    chunk: Chunk,
    chunkDays: number,
    cfg: { planType: string; tabCode: string; baseParam: Record<string, unknown> },
    cookie: string,
    interval: number,
  ): Promise<{ buffer: Buffer; fileName: string; extension: string }> {
    try {
      return await this.postWithRetry(this.buildBody(chunk, cfg), cookie, chunk.dates.join(','));
    } catch (e) {
      if (!this.isSizeLimit(e) || chunkDays <= 1) throw e;
      const nextDays = Math.floor(chunkDays / 2);
      this.logger.warn(`${chunk.dates.join(',')} 超过同步导出上限，切片缩至 ${nextDays} 天重试`);
      const sub = splitChunks(chunk.startMs, chunk.endMs, nextDays);
      const out: DayFile[] = [];
      for (let i = 0; i < sub.length; i++) {
        if (i > 0 && interval > 0) {
          // 调用方已在循环外层为首个 chunk 等待过间隔；此处子片间仍遵守限流冷却。
          await new Promise((r) => setTimeout(r, interval));
        }
        const f = await this.fetchChunkWithFallback(sub[i], nextDays, cfg, cookie, interval);
        out.push({ ...f, dates: sub[i].dates });
      }
      return {
        buffer: mergeXlsxBuffers(out),
        fileName: out[0].fileName,
        extension: out[0].extension,
      };
    }
  }

  private buildBody(
    chunk: Chunk,
    cfg: { planType: string; tabCode: string; baseParam: Record<string, unknown> },
  ): unknown {
    return {
      params: {
        request: {
          planType: cfg.planType,
          tabCode: cfg.tabCode,
          queryParam: { ds: [chunk.startMs, chunk.endMs], ...cfg.baseParam },
        },
      },
    };
  }

  private isAuthError(e: unknown): boolean {
    const msg = String((e as Error)?.message || '');
    return /UNAUTHORIZED|未登录|result is null/.test(msg);
  }

  private isRateLimit(e: unknown): boolean {
    return /请求太频繁/.test(String((e as Error)?.message || ''));
  }

  private isSizeLimit(e: unknown): boolean {
    return String((e as Error)?.message || '').includes(SIZE_LIMIT_MSG);
  }

  private async postWithRetry(
    body: unknown,
    cookie: string,
    label: string,
  ): Promise<{ buffer: Buffer; fileName: string; extension: string }> {
    let lastErr: unknown;
    for (let attempt = 0; attempt <= RATE_LIMIT_BACKOFF_MS.length; attempt++) {
      try {
        return await this.post(body, cookie);
      } catch (e) {
        lastErr = e;
        // 仅「请求太频繁」退避；「导出数据量大于同步导出最大限制」交由上层切片减半。
        if (!this.isRateLimit(e) || attempt === RATE_LIMIT_BACKOFF_MS.length) break;
        const waitMs = RATE_LIMIT_BACKOFF_MS[attempt];
        this.logger.warn(`${label} 上游限流（请求太频繁），${waitMs / 1000}s 后重试（第 ${attempt + 1} 次）`);
        await new Promise((r) => setTimeout(r, waitMs));
      }
    }
    throw lastErr;
  }

  private async post(
    body: unknown,
    cookie: string,
  ): Promise<{ buffer: Buffer; fileName: string; extension: string }> {
    const ctrl = new AbortController();
    const timer = setTimeout(() => ctrl.abort(), REQUEST_TIMEOUT_MS);
    let j: any;
    try {
      const res = await fetch(EXPORT_URL, {
        method: 'POST',
        headers: { ...HEADERS_BASE, cookie },
        body: JSON.stringify(body),
        signal: ctrl.signal,
      });
      j = await res.json();
    } catch (e) {
      throw netError(e);
    } finally {
      clearTimeout(timer);
    }
    const top = j && j.result;
    if (top == null) {
      throw new Error(
        `考核明细导出 result is null：${j?.error?.name || ''} ${j?.error?.message || ''}`.trim(),
      );
    }
    const code = String(top.code);
    if (code !== '200') {
      throw new Error(`考核明细导出失败 code=${code} msg=${top.message || ''}`.trim());
    }
    const data = top.data;
    const b64 = typeof data === 'string' ? data : data?.data;
    if (typeof b64 !== 'string' || !b64) {
      throw new Error(`考核明细导出未返回文件内容：${JSON.stringify(data).slice(0, 300)}`);
    }
    const buffer = Buffer.from(b64, 'base64');
    if (buffer.length < 4 || buffer[0] !== 0x50 || buffer[1] !== 0x4b) {
      throw new Error(`考核明细导出返回非 xlsx 内容（len=${buffer.length}）`);
    }
    return {
      buffer,
      fileName: typeof data === 'object' && data.fileName ? String(data.fileName) : '考核明细',
      extension: typeof data === 'object' && data.extension ? String(data.extension) : 'xlsx',
    };
  }
}
