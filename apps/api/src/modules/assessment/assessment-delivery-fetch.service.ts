import { Injectable, Logger } from '@nestjs/common';
import { DeliveryFetchService } from '../../infra/fetch/sources/delivery-fetch.service.js';
import { parseXlsxBytes, OrderRow } from '../../common/delivery-xlsx-parse.js';
import { AssessmentDetailStoreService } from './assessment-detail-store.service.js';

/**
 * 考核看板 —— 运单明细「实时取数入库」（不再落盘 JSON，改写 PG）。
 *
 * 2026-12-12 起只写一张表：
 *   · `delivery_realtime` 实时运单明细（全站当天快照，覆盖写）—— 今日看板计算源，
 *     手动 / 自动刷新写入；
 *
 * 历史运单已于 2026-12-12 统一并入 `delivery_history`，由运单明细看板的
 * `DeliveryHistoryService`（每日 04:00 滚动 T-1~T-7，整日覆盖）单一写入；
 * 考核侧 `AssessmentDeliveryHistorySchedulerService` 只检查其水位并打回补标记，
 * 本服务不再有 historyOnly 分支、也不再写 `delivery` 表。
 *
 * 时间窗：北京当日 00:00:00 ~ 当前（截至此刻的今日运单）。
 * 触发：前端「考核看板」刷新（拉运单）→ `POST /api/assessment-fetch/delivery`。
 * 读侧：Python 经内部端点读 `delivery_realtime`；历史区间由 period.py 直读 `delivery_history`。
 */
@Injectable()
export class AssessmentDeliveryFetchService {
  private readonly logger = new Logger(AssessmentDeliveryFetchService.name);

  constructor(
    private readonly orders: DeliveryFetchService,
    private readonly detail: AssessmentDetailStoreService,
  ) {}

  /**
   * 拉取某日全站运单明细 → 写实时表 delivery_realtime（覆盖写）。date 缺省今天。
   * 今天时间窗 = 北京当日 00:00 ~ 当前；过去日 = 全天（兼容旧调用，但历史请走回补端点）。
   * 失败时不写表（保留上一版数据），仅记日志。
   */
  async fetchAndLand(date?: string): Promise<{ ok: boolean; msg: string }> {
    const d =
      date && /^\d{4}-\d{2}-\d{2}$/.test(date)
        ? date
        : new Date(Date.now() + 8 * 3600 * 1000).toISOString().slice(0, 10);
    const [y, mo, day] = d.split('-').map(Number);
    const startMs = Date.UTC(y, mo - 1, day, -8, 0, 0); // 北京当日 00:00:00
    const endOfDayMs = Date.UTC(y, mo - 1, day, 16, 0, 0) - 1; // 北京当日 23:59:59.999
    const endMs = Math.min(Date.now() + 8 * 3600 * 1000, endOfDayMs); // 今日=现在;过去日=当日结束

    let rows: OrderRow[];
    try {
      // 连接器只取数（xlsx 原始字节），解析由调用方做。
      rows = parseXlsxBytes(await this.orders.fetchOrders(startMs, endMs));
    } catch (e) {
      const err = `运单取数失败：${(e as Error).message}`;
      this.logger.warn(err);
      this.writeFailed(d, err);
      return { ok: false, msg: err };
    }

    await this.detail.replaceDeliveryDay(d, rows as unknown as Record<string, unknown>[]);
    const msg = `运单 ${rows.length} 条（已写实时表 delivery_realtime）`;
    this.logger.log(`考核看板运单取数 ${d}：${msg}`);
    return { ok: true, msg };
  }

  /** 取数失败：不写表（保留上一版数据），仅记日志；读侧当天无数据即判「需刷新」。 */
  private writeFailed(date: string, error: string): void {
    this.logger.warn(`考核运单取数失败 ${date}（保留上一版数据）：${String(error).slice(0, 300)}`);
  }
}
