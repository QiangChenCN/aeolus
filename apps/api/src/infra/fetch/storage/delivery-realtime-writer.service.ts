import { Injectable, Logger, OnModuleInit } from '@nestjs/common';
import { DELIVERY_STORE_ORDER_NO_KEYS, DELIVERY_STORE_TEAM_KEYS } from '@aeolus/shared';
import { PgService } from '../../../modules/pg/pg.service.js';
import { DDL_DELIVERY_REALTIME } from '../../../modules/pg/ddl.js';
import { beijingNowStr } from '../../../common/date.util.js';

/** 运单号与站点 id 取值键（唯一事实源 @aeolus/shared，与 Python order_rules 同口径）。 */
export const ORDER_NO_KEYS = DELIVERY_STORE_ORDER_NO_KEYS;
export const TEAM_KEYS = DELIVERY_STORE_TEAM_KEYS;

/** 按给定键序取第一个非空值（trim 后）；全空返回 ''。 */
export function pickCell(r: Record<string, unknown>, keys: readonly string[]): string {
  for (const k of keys) {
    const v = r?.[k];
    if (v !== undefined && v !== null && String(v).trim() !== '') return String(v).trim();
  }
  return '';
}

/**
 * `delivery_realtime` 的唯一写入器（运单明细收敛后的单一落点）。
 *
 * 放在取数基座最低层，供共享取数编排（RefreshAllService / 后台定时同步）与运单明细看板
 * （DeliveryStoreService）共用，避免看板模块 ↔ 取数模块形成循环依赖，也保证全项目写这张表
 * 的 SQL 与去重口径只有一份。
 */
@Injectable()
export class DeliveryRealtimeWriterService implements OnModuleInit {
  private readonly logger = new Logger(DeliveryRealtimeWriterService.name);

  constructor(private readonly pg: PgService) {}

  async onModuleInit(): Promise<void> {
    if (!this.pg.isEnabled) {
      this.logger.warn('DATABASE_URL 未配置，运单明细表不可用');
      return;
    }
    await this.pg.query(DDL_DELIVERY_REALTIME);
  }

  get ready(): boolean {
    return this.pg.isEnabled;
  }

  /**
   * 覆盖写某天运单原始行（事务内先删后插）。
   * 传 teamScope 时只覆盖指定站点，避免「站点子集刷新」误删其它站点的实时明细。
   */
  async replaceDay(
    date: string,
    rows: Record<string, unknown>[],
    teamScope?: string[],
  ): Promise<number> {
    if (!this.pg.isEnabled) throw new Error('PG 未启用：无法写入实时运单明细');
    const now = beijingNowStr();
    const cols = 5;
    return this.pg.tx(async (c) => {
      if (teamScope && teamScope.length) {
        await c.query('DELETE FROM delivery_realtime WHERE stat_date = $1 AND team_id = ANY($2::text[])', [date, teamScope]);
      } else {
        await c.query('DELETE FROM delivery_realtime WHERE stat_date = $1', [date]);
      }
      let n = 0;
      const chunk: Record<string, unknown>[] = [];
      const flush = async () => {
        if (!chunk.length) return;
        const vals: unknown[] = [];
        const ph: string[] = [];
        chunk.forEach((r, i) => {
          const base = i * cols;
          ph.push(`($${base + 1},$${base + 2},$${base + 3},$${base + 4},$${base + 5})`);
          vals.push(
            date,
            pickCell(r, TEAM_KEYS) || '_unknown',
            pickCell(r, ORDER_NO_KEYS) || `row_${n + i}`,
            JSON.stringify(r),
            now,
          );
        });
        const inserted = await c.query(
          'INSERT INTO delivery_realtime (stat_date, team_id, order_no, raw_json, created_at) ' +
            `VALUES ${ph.join(',')} ON CONFLICT (stat_date, order_no) DO NOTHING RETURNING 1`,
          vals,
        );
        n += inserted.rowCount ?? inserted.rows.length;
        chunk.length = 0;
      };
      for (const r of rows || []) {
        chunk.push(r);
        if (chunk.length >= 200) await flush();
      }
      await flush();
      return n;
    });
  }
}
