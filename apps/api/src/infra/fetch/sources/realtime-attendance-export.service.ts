import { Injectable, Logger } from '@nestjs/common';
import { AeolusCookieService } from '../creds/aeolus-cookie.service.js';
import { netError } from '../../../common/net-error.js';
import { postXtop } from './attendance-statistic-fetch.service.js';

/**
 * 实时考勤导出取数（风神「实时考勤」页「导出考勤表」弹窗）：
 *   POST xtop.fs.special.realtimeattendance.exportAttendance/1.0
 *   body = { params: { request: { teamIds } } }
 *   → result.data.url（OSS 临时 xlsx 签名链接，免鉴权；文件名「实时考勤数据.xlsx」）
 *
 * 连接器只取数：默认返回签名链接，download=1 时下载上游 xlsx 原始字节，不解析表体。
 */
export const REALTIME_ATTENDANCE_EXPORT_API =
  'https://httpizza.ele.me/xtop/xtop.fs.special.realtimeattendance.exportAttendance/1.0';

const DOWNLOAD_TIMEOUT_MS = 120_000;

@Injectable()
export class RealtimeAttendanceExportService {
  private readonly logger = new Logger(RealtimeAttendanceExportService.name);

  constructor(private readonly cookies: AeolusCookieService) {}

  /** 触发导出，返回 OSS 临时下载链接。 */
  async trigger(
    teamIds: Array<string | number>,
    cookie?: string,
  ): Promise<string> {
    const ck = cookie || (await this.cookies.ensure());
    const result = await postXtop(
      REALTIME_ATTENDANCE_EXPORT_API,
      { teamIds: teamIds.map((id) => parseInt(String(id), 10)) },
      ck,
      '实时考勤导出',
    );
    const url = result?.data?.url;
    if (typeof url !== 'string' || !url.startsWith('http')) {
      throw new Error(`实时考勤导出未返回下载链接：${JSON.stringify(result?.data)}`);
    }
    this.logger.log(`实时考勤导出已生成：${teamIds.length} 站`);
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
      if (!res.ok) throw new Error(`下载实时考勤 xlsx 失败 HTTP ${res.status}`);
      return Buffer.from(await res.arrayBuffer());
    } catch (e) {
      throw netError(e);
    } finally {
      clearTimeout(timer);
    }
  }
}
