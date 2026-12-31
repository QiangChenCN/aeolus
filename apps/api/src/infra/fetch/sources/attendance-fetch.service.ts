import { Injectable } from '@nestjs/common';
import { AeolusCookieService } from '../creds/aeolus-cookie.service.js';

/**
 * 实时考勤取数（移植自 get_data/attendance.py，单一来源）。
 *
 * POST xtop.fs.special.realtimeattendance.listAttendance/1.0
 * body: params.request = { teamId, timeCode, shiftedOffline: 0 }
 * POST xtop.fs.special.realtimeattendance.queryAttendanceStatistics/1.0
 * body: params.request = { teamId }
 */
export const ATTENDANCE_API =
  'https://httpizza.ele.me/xtop/xtop.fs.special.realtimeattendance.listAttendance/1.0';
export const ATTENDANCE_STATISTICS_API =
  'https://httpizza.ele.me/xtop/xtop.fs.special.realtimeattendance.queryAttendanceStatistics/1.0';

const STATIC_HEADERS: Record<string, string> = {
  accept: 'application/json, text/plain, */*',
  'accept-language': 'zh-CN,zh;q=0.9,en;q=0.8,en-US;q=0.7',
  'content-type': 'application/json',
  origin: 'https://r.ele.me',
  referer: 'https://r.ele.me/pikipek/schedule.html?platform=fs&subType=ub',
  'sec-ch-ua': '"Not=A?Brand";v="99", "Microsoft Edge";v="151", "Chromium";v="151"',
  'sec-ch-ua-mobile': '?0',
  'sec-ch-ua-platform': '"Windows"',
  'sec-fetch-dest': 'empty',
  'sec-fetch-mode': 'cors',
  'sec-fetch-site': 'same-site',
  'user-agent':
    'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/151.0.0.0 Safari/537.36 Edg/151.0.0.0',
};

/** 网络/服务端故障退避间隔；业务错误（401、异常信封）不重试，交调用方处理。 */
const RETRY_DELAY_MS = [300, 600];

/** 仅对瞬态网络故障、5xx/429、响应体截断重试；其余（含 401/403）不重试。 */
function isRetryable(e: unknown): boolean {
  const err = e as { name?: string; message?: string; cause?: { code?: string } };
  const msg = err?.message || '';
  const httpStatus = /^考勤接口 HTTP (\d{3})$/.exec(msg);
  if (httpStatus) {
    const status = Number(httpStatus[1]);
    return status === 429 || status >= 500;
  }
  if (err?.name === 'AbortError' || err?.name === 'TimeoutError') return true;
  if (/fetch failed|network|socket|aborted|ECONN|EAI_AGAIN|ENOTFOUND|ETIMEDOUT|UND_ERR|Unexpected end of JSON input/i.test(msg)) {
    return true;
  }
  const code = err?.cause?.code;
  return typeof code === 'string' && /ECONN|EAI_AGAIN|ENOTFOUND|ETIMEDOUT|UND_ERR/.test(code);
}

@Injectable()
export class AttendanceFetchService {
  constructor(private readonly cookies: AeolusCookieService) {}

  private async requestOnce(
    url: string,
    body: unknown,
    ck: string,
  ): Promise<Record<string, any>> {
    const ctrl = new AbortController();
    const timer = setTimeout(() => ctrl.abort(), 30000);
    try {
      const res = await fetch(url, {
        method: 'POST',
        headers: { ...STATIC_HEADERS, cookie: ck },
        body: JSON.stringify(body),
        signal: ctrl.signal,
      });
      // 异常 HTTP 状态不能再当作正常 JSON 解析（风神有时 200 返回业务错误信封，有时直接 5xx）
      if (!res.ok) throw new Error(`考勤接口 HTTP ${res.status}`);
      return (await res.json()) as Record<string, any>;
    } finally {
      clearTimeout(timer);
    }
  }

  /** 瞬态故障退避重试 2 次；业务错误（401、异常信封）不重试。 */
  private async withRetry(
    url: string,
    body: unknown,
    ck: string,
  ): Promise<Record<string, any>> {
    let lastErr: unknown;
    for (let attempt = 0; attempt <= RETRY_DELAY_MS.length; attempt++) {
      try {
        return await this.requestOnce(url, body, ck);
      } catch (e) {
        lastErr = e;
        if (attempt === RETRY_DELAY_MS.length || !isRetryable(e)) break;
        await new Promise((resolve) => setTimeout(resolve, RETRY_DELAY_MS[attempt]));
      }
    }
    throw lastErr;
  }

  /** 单站点实时考勤 → 接口原始 JSON（含 result.data 骑手列表）。瞬态故障退避重试 2 次。 */
  async fetchTeam(
    teamId: number | string,
    timeCode: string | number,
    cookie?: string,
    shiftedOffline = 0,
  ): Promise<Record<string, any>> {
    const ck = cookie || (await this.cookies.ensure());
    return this.withRetry(
      ATTENDANCE_API,
      {
        params: {
          request: { teamId, timeCode: String(timeCode), shiftedOffline },
        },
      },
      ck,
    );
  }

  /** 单站点实时考勤汇总指标（在线率、站点人数、排出勤人数等）。 */
  async queryStatistics(
    teamId: number | string,
    cookie?: string,
  ): Promise<Record<string, any>> {
    const ck = cookie || (await this.cookies.ensure());
    return this.withRetry(
      ATTENDANCE_STATISTICS_API,
      { params: { request: { teamId } } },
      ck,
    );
  }
}
