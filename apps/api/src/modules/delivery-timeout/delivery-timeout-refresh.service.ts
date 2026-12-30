import { Injectable, Logger } from '@nestjs/common';
import { DeliveryFetchService } from '../../infra/fetch/sources/delivery-fetch.service.js';
import { parseXlsxBytes, OrderRow } from '../../common/delivery-xlsx-parse.js';
import { RawCacheService } from '../../infra/fetch/storage/raw-cache.service.js';
import { todayYmd } from '../../common/date.util.js';
import { DeliveryTimeoutOrdersStoreService } from './delivery-timeout-orders-store.service.js';

/**
 * 配送超时看板的**独立**刷新入口（不依赖标准达成的 `RefreshRunnerService` 编排）。
 *
 * 与标准达成共享的只剩**底层取数**：`DeliveryFetchService.fetchOrders`（风神运单，一次拉全站）
 * 与唯一落点 PG `delivery_realtime`（经 `DeliveryRealtimeWriterService` 写入）。
 * 原先的 `apps/api/runtime/raw/orders_*.json` 文件层已彻底删除，不再有 JSON 副本。
 * 日常上游取数由后台固定周期同步负责，本入口仅作手动诊断/回填使用。
 *
 * 时间维度固定 trackingFinish（运单终态时间），口径与本看板 Python 计算侧一致。
 */
function dayRangeMs(date: string): [number, number] {
  return [Date.parse(`${date}T00:00:00.000+08:00`), Date.parse(`${date}T23:59:59.999+08:00`)];
}

export interface DeliveryTimeoutRefreshResult {
  ok: boolean;
  date: string;
  /** 风神抓回的运单总行数（全站，未过滤前）。 */
  total: number;
  /** 实际写入 PG 表的行数。 */
  saved: number;
  /** 按站点分组的行数（等价于本次刷新的站点覆盖）。 */
  perTeam: { team: string; rows: number }[];
  /** 抓取实际返回的站点 id 集合（含无 teamId 的 _unknown），用于诊断「账号可见站」覆盖。 */
  distinctTeams: string[];
  /** 失败时（谁乏力）：not_ready = DATABASE_URL 未配置，PG 表不可用。 */
  error?: string | null;
}

@Injectable()
export class DeliveryTimeoutRefreshService {
  private readonly logger = new Logger(DeliveryTimeoutRefreshService.name);

  constructor(
    private readonly orders: DeliveryFetchService,
    private readonly raw: RawCacheService,
    private readonly store: DeliveryTimeoutOrdersStoreService,
  ) {}

  /**
   * 一次拉全站运单 → 整份写入本看板的实时运单明细表（全天快照覆盖）。
   *
   * 与标准达成 `RefreshAllService.refreshOrders` 的**关键区别**：
   * 那里只落「传入的标准达成参与站点」，这里落「抓回来的全部 teamId」——
   * 本看板展示的就是这些站点。
   */
  async refresh(date?: string): Promise<DeliveryTimeoutRefreshResult> {
    const d = (date || todayYmd()).trim();
    const [startMs, endMs] = dayRangeMs(d);
    if (!this.store.ready) {
      const why = 'DATABASE_URL 未配置，PG 未启用：无法写入实时运单明细';
      this.logger.error(why);
      return { ok: false, date: d, total: 0, saved: 0, perTeam: [], distinctTeams: [], error: why };
    }
    this.logger.log(`配送超时刷新：日期 ${d}，开始拉全站运单明细`);

    let rows: OrderRow[];
    try {
      // 连接器只取数（xlsx 原始字节），解析由调用方做。
      rows = parseXlsxBytes(
        await this.orders.fetchOrders(startMs, endMs, 'trackingFinish'),
      );
    } catch (e) {
      const why = `运单取数失败：${(e as Error).message}`;
      this.logger.error(why);
      return { ok: false, date: d, total: 0, saved: 0, perTeam: [], distinctTeams: [], error: why };
    }

    const withTeam = rows.filter((r) => String(r['teamId'] ?? '').trim() !== '');
    const skipped = rows.length - withTeam.length;
    if (skipped > 0) {
      this.logger.warn(`${skipped} 行缺少 teamId，不写入本看板明细表`);
    }

    const counter = new Map<string, number>();
    for (const r of withTeam) {
      const t = String(r['teamId']);
      counter.set(t, (counter.get(t) || 0) + 1);
    }
    const perTeam = [...counter.entries()].map(([team, n]) => ({ team, rows: n }));

    let saved = 0;
    try {
      saved = await this.store.replaceDay(d, withTeam);
    } catch (e) {
      const why = `写入实时运单明细失败：${(e as Error).message}`;
      this.logger.error(why);
      return {
        ok: false,
        date: d,
        total: rows.length,
        saved: 0,
        perTeam,
        distinctTeams: [...counter.keys()],
        error: why,
      };
    }

    // 递增本看板 team/date 的共享 generation（写库后显式调用，Python 下次命中缓存时会校验）。
    await this.raw.invalidateResults([...counter.keys()], d);
    this.logger.log(`配送超时刷新完成：全量 ${rows.length} 条，入库 ${saved} 条，覆盖 ${counter.size} 个站点`);
    return {
      ok: true,
      date: d,
      total: rows.length,
      saved,
      perTeam,
      distinctTeams: [...counter.keys()],
      error: null,
    };
  }
}
