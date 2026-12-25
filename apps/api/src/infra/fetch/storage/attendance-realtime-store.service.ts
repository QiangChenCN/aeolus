import { Injectable, Logger, OnModuleInit } from '@nestjs/common';
import { PgService } from '../../../modules/pg/pg.service.js';
import { DDL_ATTENDANCE_REALTIME } from '../../../modules/pg/ddl.js';

/**
 * 实时考勤专用表：每站点/日期只保留**最新一份快照**（`biz.attendance_realtime`）。
 *
 * 写入语义固定为「清空重写」：`replaceSnapshot()` 在同一事务内先 DELETE 同
 * (stat_date, team_id) 的旧行，再 INSERT 新行 —— 不做增量 merge、不保留历史版本，
 * 因此读侧永远不会看到「新旧骑手混在一起」的中间态。
 *
 * 读侧（Nest 播报 / Python 计算）统一取 `payload` JSONB，形状固定为
 * `{ tc, rows, fetched_at }`；不再有任何原始 JSON 通道。
 */
/** 手动回填端点识别的考勤 kind；它不是 JSON raw kind，只路由到本表。 */
export const ATTENDANCE_KIND = 'att';

export interface AttendanceSnapshot<T = Record<string, any>> {
  tc: number | null;
  rows: T[];
  fetched_at: string | null;
}

/**
 * 把风神接口原始 JSON 归一成快照 payload，供所有写入方共用，避免两处各自取
 * `result.data` / 拼时间导致口径漂移。
 */
export function buildAttendancePayload<T = Record<string, any>>(
  raw: Record<string, any>,
  tc: number | string,
  fetchedAt: string = new Date(Date.now() + 8 * 3600 * 1000).toISOString().slice(0, 19),
): AttendanceSnapshot<T> {
  const num = Number(tc);
  return {
    tc: Number.isFinite(num) ? num : null,
    rows: ((raw?.result?.data || []) as T[]),
    fetched_at: fetchedAt,
  };
}

@Injectable()
export class AttendanceRealtimeStoreService implements OnModuleInit {
  private readonly logger = new Logger(AttendanceRealtimeStoreService.name);

  constructor(private readonly pg: PgService) {}

  async onModuleInit(): Promise<void> {
    if (!this.pg.isEnabled) {
      this.logger.warn('DATABASE_URL 未配置，实时考勤专用表不可用');
      return;
    }
    await this.pg.query(DDL_ATTENDANCE_REALTIME);
  }

  get ready(): boolean {
    return this.pg.isEnabled;
  }

  /**
   * 清空重写一份快照：DELETE + INSERT 在同一事务内完成。
   * 空 payload（null / 空数组 / 空对象）按约定不写，避免把已有快照冲成空。
   */
  async replaceSnapshot(
    team: string,
    date: string,
    payload: unknown,
  ): Promise<boolean> {
    if (!this.pg.isEnabled) return false;
    if (!payload || typeof payload !== 'object' || Array.isArray(payload)) return false;
    if (!Object.keys(payload as object).length) return false;

    const raw = payload as Partial<AttendanceSnapshot>;
    const rows = Array.isArray(raw.rows) ? raw.rows : [];
    const tcNum = Number(raw.tc);
    const tc = Number.isFinite(tcNum) ? tcNum : null;
    const fetchedAt = raw.fetched_at == null ? null : String(raw.fetched_at);
    const teamId = String(team);
    const statDate = String(date);

    await this.pg.tx(async (client) => {
      await client.query(
        'DELETE FROM biz.attendance_realtime WHERE stat_date = $1 AND team_id = $2',
        [statDate, teamId],
      );
      await client.query(
        'INSERT INTO biz.attendance_realtime' +
          ' (stat_date, team_id, tc, fetched_at, rider_count, payload, created_at)' +
          ' VALUES ($1, $2, $3, $4, $5, $6::jsonb, $7)',
        [
          statDate,
          teamId,
          tc,
          fetchedAt,
          rows.length,
          JSON.stringify(payload),
          new Date(Date.now() + 8 * 3600 * 1000).toISOString().slice(0, 19),
        ],
      );
    });
    return true;
  }

  /** 读取站点/日期的最新快照；不存在返回 null（与旧 JSON 读取语义一致）。 */
  async loadSnapshot<T = Record<string, any>>(
    team: string,
    date: string,
  ): Promise<AttendanceSnapshot<T> | null> {
    if (!this.pg.isEnabled) return null;
    const row = await this.pg.queryOne<{ payload: AttendanceSnapshot<T> }>(
      'SELECT payload FROM biz.attendance_realtime WHERE stat_date = $1 AND team_id = $2',
      [String(date), String(team)],
    );
    return row?.payload ?? null;
  }

  /** 快照的取数时间（北京时间戳字符串），供看板展示缓存时间；无快照返回 null。 */
  async latestFetchedAt(team: string, date: string): Promise<string | null> {
    if (!this.pg.isEnabled) return null;
    const row = await this.pg.queryOne<{ fetched_at: string | null }>(
      'SELECT fetched_at FROM biz.attendance_realtime WHERE stat_date = $1 AND team_id = $2',
      [String(date), String(team)],
    );
    return row?.fetched_at ?? null;
  }

  /** 指定日期全站最近一次考勤取数时间（ISO 字符串可直接按字典序比较）。 */
  async latestFetchedAtAll(date: string): Promise<string | null> {
    if (!this.pg.isEnabled) return null;
    const row = await this.pg.queryOne<{ max: string | null }>(
      'SELECT MAX(fetched_at) AS max FROM biz.attendance_realtime WHERE stat_date = $1',
      [String(date)],
    );
    return row?.max ?? null;
  }
}
