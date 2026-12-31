import { Injectable, Logger } from '@nestjs/common';
import { AeolusCookieService } from '../creds/aeolus-cookie.service.js';
import { netError } from '../../../common/net-error.js';
import { SchedAuthError } from './schedule-fetch.service.js';

/**
 * 出勤统计取数（风神排班页「出勤统计」的两个上游接口）：
 *   查询：POST xtop.fs.special.examine.listExamineStatistics/1.0
 *         body = { params: { request: { teamId, startDate, endDate } } }
 *         → result.data = { knightStatisticList, updateTime }
 *   导出：POST xtop.fs.special.examine.exportStatistics/1.0
 *         body = { params: { request: { teamIds, startDate, endDate } } }
 *         → result.data.url（OSS 临时 xlsx 签名链接，免鉴权）
 *
 * 与 attendance-fetch.service.ts（实时考勤快照）互补：本文件只做按日期区间的
 * 出勤统计查询/导出取数，不落盘；连接器只取数，出口是上游原始 JSON / xlsx 字节。
 * 另一组「导出明细数据」接口（exportStatisticsDetail）供后续扩展。
 */
export const EXAMINE_STATISTICS_QUERY_API =
  'https://httpizza.ele.me/xtop/xtop.fs.special.examine.listExamineStatistics/1.0';
export const EXAMINE_STATISTICS_EXPORT_API =
  'https://httpizza.ele.me/xtop/xtop.fs.special.examine.exportStatistics/1.0';

/** 与出勤统计页一致（上游对来源头敏感）。 */
const HEADERS_BASE: Record<string, string> = {
  accept: 'application/json, text/plain, */*',
  'accept-language': 'zh-CN,zh;q=0.9,en;q=0.8,en-US;q=0.7',
  'content-type': 'application/json',
  origin: 'https://r.ele.me',
  referer: 'https://r.ele.me/pikipek/schedule.html?platform=fs&subtype=ub',
  'user-agent':
    'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/158.0.0.0 Safari/537.36',
};

const REQ_TIMEOUT_MS = 40_000;
const DOWNLOAD_TIMEOUT_MS = 120_000;
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

/** 共用 xtop 信封调用：会话失效立即抛 SchedAuthError，瞬态网络/限流退避重试。 */
export async function postXtop(
  endpoint: string,
  request: Record<string, unknown>,
  cookie: string,
  label: string,
  retries = 3,
): Promise<any> {
  const body = JSON.stringify({ params: { request } });
  let last = '';
  for (let attempt = 0; attempt < retries; attempt++) {
    const ctrl = new AbortController();
    const timer = setTimeout(() => ctrl.abort(), REQ_TIMEOUT_MS);
    let j: any;
    try {
      const res = await fetch(endpoint, {
        method: 'POST',
        headers: { ...HEADERS_BASE, cookie },
        body,
        signal: ctrl.signal,
      });
      j = await res.json();
    } catch (e) {
      last = netError(e).message;
      await sleep((2 + attempt * 2) * 1000);
      continue;
    } finally {
      clearTimeout(timer);
    }

    const result = j?.result;
    if (result == null) throw new SchedAuthError('result is null（会话被顶号）');
    const code = String(result.code);
    const msg = String(result.msg ?? '');
    if (code !== '200') {
      if (code === '401' || msg.includes('下线') || msg.includes('账户')) {
        throw new SchedAuthError(`${code} ${msg}`, code);
      }
      if (code.toUpperCase().includes('FREQUENT') || msg.includes('频繁')) {
        last = msg || code;
        await sleep((3 + attempt * 3) * 1000);
        continue;
      }
      throw new Error(`${label}失败 code=${code} msg=${msg}`);
    }
    return result;
  }
  throw new Error(`${label}重试 ${retries} 次仍失败: ${last}`);
}

/** 出勤统计查询：单站按日期区间取原始 JSON，不落盘。 */
@Injectable()
export class ExamineStatisticsQueryService {
  constructor(private readonly cookies: AeolusCookieService) {}

  async query(
    teamId: string | number,
    startDate: string,
    endDate: string,
    cookie?: string,
  ): Promise<Record<string, any>> {
    const ck = cookie || (await this.cookies.ensure());
    return postXtop(
      EXAMINE_STATISTICS_QUERY_API,
      { teamId: Number(teamId), startDate, endDate },
      ck,
      '出勤统计查询',
    );
  }
}

/** 出勤统计导出：触发导出→OSS 签名 xlsx 链接；按需下载原始 xlsx 字节。 */
@Injectable()
export class ExamineStatisticsExportService {
  private readonly logger = new Logger(ExamineStatisticsExportService.name);

  constructor(private readonly cookies: AeolusCookieService) {}

  /** 触发导出，返回 OSS 临时下载链接。 */
  async trigger(
    teamIds: Array<string | number>,
    startDate: string,
    endDate: string,
    cookie?: string,
  ): Promise<string> {
    const ck = cookie || (await this.cookies.ensure());
    const result = await postXtop(
      EXAMINE_STATISTICS_EXPORT_API,
      {
        teamIds: teamIds.map((id) => parseInt(String(id), 10)),
        startDate,
        endDate,
      },
      ck,
      '出勤统计导出',
    );
    const url = result?.data?.url;
    if (typeof url !== 'string' || !url.startsWith('http')) {
      throw new Error(`出勤统计导出未返回下载链接：${JSON.stringify(result?.data)}`);
    }
    this.logger.log(`出勤统计导出已生成：${teamIds.length} 站，${startDate}~${endDate}`);
    return url;
  }

  /** OSS 临时链接免鉴权；不把 cookie 带到第三方域。 */
  async download(url: string): Promise<Buffer> {
    const ctrl = new AbortController();
    const timer = setTimeout(() => ctrl.abort(), DOWNLOAD_TIMEOUT_MS);
    try {
      const res = await fetch(url, {
        headers: { 'user-agent': 'Mozilla/5.0' },
        signal: ctrl.signal,
      });
      if (!res.ok) throw new Error(`下载出勤统计 xlsx 失败 HTTP ${res.status}`);
      return Buffer.from(await res.arrayBuffer());
    } catch (e) {
      throw netError(e);
    } finally {
      clearTimeout(timer);
    }
  }
}
