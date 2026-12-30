import { Injectable, Logger, OnModuleInit } from '@nestjs/common';
import { DELIVERY_STORE_ORDER_NO_KEYS, DELIVERY_STORE_TEAM_KEYS } from '@aeolus/shared';
import { PgService } from '../pg/pg.service.js';
import { DeliveryRealtimeWriterService, pickCell } from '../../infra/fetch/storage/delivery-realtime-writer.service.js';
export { beijingNowStr } from '../../common/date.util.js';
export { pickCell } from '../../infra/fetch/storage/delivery-realtime-writer.service.js';

/**
 * 运单明细看板 —— 明细持久层（PostgreSQL only）。
 *
 * 表 `delivery_realtime`（实时运单明细，行 = 一条运单原始行，整日覆盖写）是全项目运单明细的
 * **唯一落点**：后台定时同步、配送超时、考核看板与本看板共用同一个写入器
 * `DeliveryRealtimeWriterService`，不再有 JSON 原始层副本或按看板分表的多份落盘。
 * 本服务是**运单明细看板侧的读写方**：与其它看板不共享看板代码
 * （见 `apps/api/scripts/check-arch.mjs` 的看板隔离约定），只共享表与底层写入器。
 *
 * 建表语句取自共享契约 `modules/pg/ddl.ts` 的 DDL_DELIVERY_REALTIME，幂等。
 */
/** 运单号取值键（与 Python order_rules 同口径），用于行去重键 `UNIQUE(stat_date, order_no)`。
 * 风神真名 platformTrackingId / trackingId；旧数据可能带 orderNo / merchantOrderSerial。
 * 唯一事实源 = @aeolus/shared（packages/shared/src/dicts/field-keys.json）。 */
export const ORDER_NO_KEYS = DELIVERY_STORE_ORDER_NO_KEYS;
/** 站点 id 取值键。 */
export const TEAM_KEYS = DELIVERY_STORE_TEAM_KEYS;

@Injectable()
export class DeliveryStoreService implements OnModuleInit {
  private readonly logger = new Logger(DeliveryStoreService.name);

  constructor(
    private readonly pg: PgService,
    private readonly writer: DeliveryRealtimeWriterService,
  ) {}

  async onModuleInit(): Promise<void> {
    if (!this.pg.isEnabled) {
      this.logger.warn('DATABASE_URL 未配置，运单明细表不可用（页面将提示 PG 未启用）');
      return;
    }
    // 建表由 DeliveryRealtimeWriterService.onModuleInit 统一完成（依赖先于本服务初始化）。
    this.logger.log('运单明细·实时运单明细 PG 表已就绪（delivery_realtime）');
  }

  get ready(): boolean {
    return this.pg.isEnabled;
  }

  /**
   * 读某天（可选某站点）的运单明细原始行。
   *
   * 整日读取而非下推过滤：本看板要在同一份数据上同时算「站点覆盖」与「状态枚举」，
   * 下推反而要多次往返；单日全站是千级行数，内存里过滤/排序/分页足够。
   */
  async getDay(date: string, team?: string[]): Promise<Record<string, unknown>[]> {
    const useTeam = team && team.length;
    const sql = useTeam
      ? 'SELECT raw_json FROM delivery_realtime WHERE stat_date = $1 AND team_id = ANY($2::text[]) ORDER BY id'
      : 'SELECT raw_json FROM delivery_realtime WHERE stat_date = $1 ORDER BY id';
    const rows = useTeam
      ? await this.pg.query<{ raw_json: string }>(sql, [date, team])
      : await this.pg.query<{ raw_json: string }>(sql, [date]);
    const out: Record<string, unknown>[] = [];
    for (const r of rows) {
      try {
        out.push(JSON.parse(r.raw_json));
      } catch {
        /* 单行损坏不应让整页 500：跳过即可 */
      }
    }
    return out;
  }

  /** 按站点分组读某天运单原始行（只含库里实际有数据的站点）。 */
  async getDayGrouped(date: string, team?: string[]): Promise<Map<string, Record<string, unknown>[]>> {
    const rows = await this.getDay(date, team);
    const out = new Map<string, Record<string, unknown>[]>();
    for (const r of rows) {
      const tid = pickCell(r, TEAM_KEYS) || '_unknown';
      const list = out.get(tid);
      if (list) list.push(r);
      else out.set(tid, [r]);
    }
    return out;
  }

  /**
   * 整日覆盖写（先删当天再插，事务内完成）。返回写入行数。
   * 传 teamScope 时只覆盖指定站点，避免「站点子集刷新」误删其它站点的实时明细。
   */
  async replaceDay(
    date: string,
    rows: Record<string, unknown>[],
    teamScope?: string[],
  ): Promise<number> {
    return this.writer.replaceDay(date, rows, teamScope);
  }

  /** 该天各站点的行数（用于「有数据站点」提示与站点下拉）。 */
  async countByTeam(date: string): Promise<{ team: string; rows: number }[]> {
    const rows = await this.pg.query<{ team_id: string; c: string }>(
      'SELECT team_id, COUNT(*)::bigint AS c FROM delivery_realtime ' +
        'WHERE stat_date = $1 GROUP BY team_id ORDER BY team_id',
      [date],
    );
    return rows.map((r) => ({ team: r.team_id, rows: Number(r.c ?? 0) }));
  }

  /** 该天的行数（全站）。 */
  async countDay(date: string): Promise<number> {
    const r = await this.pg.queryOne<{ c: string }>(
      'SELECT COUNT(*)::bigint AS c FROM delivery_realtime WHERE stat_date = $1',
      [date],
    );
    return Number(r?.c ?? 0);
  }

  /** 该（天 → 站点）最近一次入库时间（北京时间），无数据返回 ''。 */
  async lastFetchedAt(date: string, team?: string[]): Promise<string> {
    const useTeam = team && team.length;
    const sql = useTeam
      ? 'SELECT MAX(created_at) AS t FROM delivery_realtime WHERE stat_date = $1 AND team_id = ANY($2::text[])'
      : 'SELECT MAX(created_at) AS t FROM delivery_realtime WHERE stat_date = $1';
    const r = useTeam
      ? await this.pg.queryOne<{ t?: string }>(sql, [date, team])
      : await this.pg.queryOne<{ t?: string }>(sql, [date]);
    return r?.t || '';
  }

  /**
   * 清掉实时表中所有「非今天」的旧行。实时表只保留当天快照，
   * 历史（T-1~T-7）由每天 4 点的滚动任务维护在 `delivery_history`，二者不重复。
   * 每次刷新当天后调用，使实时表始终是单日、避免遗留往日行与历史表混淆。
   */
  async purgeOtherDays(today: string): Promise<number> {
    if (!this.pg.isEnabled) return 0;
    const r = await this.pg.query<{ n: string }>(
      'DELETE FROM delivery_realtime WHERE stat_date <> $1 RETURNING 1',
      [today],
    );
    return r.length;
  }

  /**
   * 读某日期段（含端点）的运单明细原始行，联合实时表（当天）与历史表（T-1~T-7）。
   * 两张表的 stat_date 不重叠（实时表仅今天、历史表不含今天），UNION ALL 不产生重复行。
   */
  async getRange(start: string, end: string, team?: string[]): Promise<Record<string, unknown>[]> {
    const useTeam = team && team.length;
    const sql = useTeam
      ? `SELECT raw_json FROM delivery_realtime WHERE stat_date BETWEEN $1 AND $2 AND team_id = ANY($3::text[])
         UNION ALL
         SELECT raw_json FROM delivery_history WHERE stat_date BETWEEN $1 AND $2 AND team_id = ANY($3::text[])`
      : `SELECT raw_json FROM delivery_realtime WHERE stat_date BETWEEN $1 AND $2
         UNION ALL
         SELECT raw_json FROM delivery_history WHERE stat_date BETWEEN $1 AND $2`;
    const rows = useTeam
      ? await this.pg.query<{ raw_json: string }>(sql, [start, end, team])
      : await this.pg.query<{ raw_json: string }>(sql, [start, end]);
    const out: Record<string, unknown>[] = [];
    for (const r of rows) {
      try {
        out.push(JSON.parse(r.raw_json));
      } catch {
        /* 单行损坏跳过 */
      }
    }
    return out;
  }

  /** 日期段内各站点行数（联合两表聚合）。 */
  async rangeCountByTeam(start: string, end: string): Promise<{ team: string; rows: number }[]> {
    const rows = await this.pg.query<{ team_id: string; c: string }>(
      `SELECT team_id, SUM(c)::bigint AS c FROM (
         SELECT team_id, COUNT(*) AS c FROM delivery_realtime WHERE stat_date BETWEEN $1 AND $2 GROUP BY team_id
         UNION ALL
         SELECT team_id, COUNT(*) AS c FROM delivery_history WHERE stat_date BETWEEN $1 AND $2 GROUP BY team_id
       ) s GROUP BY team_id ORDER BY SUM(c) DESC`,
      [start, end],
    );
    return rows.map((r) => ({ team: r.team_id, rows: Number(r.c ?? 0) }));
  }

  /** 日期段内最近一次写入时间（联合两表取最大）。 */
  async rangeLastFetchedAt(start: string, end: string, team?: string[]): Promise<string> {
    const useTeam = team && team.length;
    const sql = useTeam
      ? `SELECT MAX(t) AS t FROM (
           SELECT MAX(created_at) AS t FROM delivery_realtime WHERE stat_date BETWEEN $1 AND $2 AND team_id = ANY($3::text[])
           UNION ALL
           SELECT MAX(captured_at) AS t FROM delivery_history WHERE stat_date BETWEEN $1 AND $2 AND team_id = ANY($3::text[])
         ) s`
      : `SELECT MAX(t) AS t FROM (
           SELECT MAX(created_at) AS t FROM delivery_realtime WHERE stat_date BETWEEN $1 AND $2
           UNION ALL
           SELECT MAX(captured_at) AS t FROM delivery_history WHERE stat_date BETWEEN $1 AND $2
         ) s`;
    const r = useTeam
      ? await this.pg.queryOne<{ t: string }>(sql, [start, end, team])
      : await this.pg.queryOne<{ t: string }>(sql, [start, end]);
    return r?.t ?? '';
  }
}
