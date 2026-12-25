import { Injectable, Logger } from '@nestjs/common';
import { normalizeTeamIds } from './delivery-query.service.js';
import { AeolusCookieService } from '../creds/aeolus-cookie.service.js';
import { DeliveryExportService } from './delivery-export.service.js';

/**
 * 运单明细导出连接器（纯取数）：
 * cookie 探活 → 有效直接走三段式异步导出取数；无效先登录取 cookie 再探活 → 三段式取数。
 * 不做节奏、对账、去重、统计；失败或返回空时直接抛真实错误。
 *
 * **出口是上游 xlsx 的原始字节**（Buffer）：不解析、不做字段映射。
 * 需要「行」的调用方自行 `parseXlsxBytes(buf)`（`common/delivery-xlsx-parse.ts`）。
 */
@Injectable()
export class DeliveryFetchService {
  private readonly logger = new Logger(DeliveryFetchService.name);

  constructor(
    private readonly cookies: AeolusCookieService,
    private readonly exportSvc: DeliveryExportService,
  ) {}

  /** 取回指定时间窗 / 站点的运单明细 xlsx 原始字节。 */
  async fetchOrders(
    startMs: number,
    endMs: number,
    timeField?: string,
    rawTeamIds?: Array<string | number> | string,
  ): Promise<Buffer> {
    const cookie = await this.cookies.ensure();
    const teamIds = normalizeTeamIds(rawTeamIds);
    this.logger.log(
      `运单取数：三段式异步导出${teamIds.length ? `，站点 ${teamIds.join(',')}` : '，全站'}...`,
    );
    const buf = await this.exportSvc.exportOrders(startMs, endMs, timeField, cookie, teamIds);
    if (!buf.length) throw new Error('运单导出返回空');
    return buf;
  }
}
