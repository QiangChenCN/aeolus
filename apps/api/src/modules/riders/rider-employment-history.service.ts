import { Injectable, Logger } from '@nestjs/common';
import { PoolClient } from 'pg';
import { PgService } from '../pg/pg.service';
import { beijingNowStr, str } from '../../common/format.util';

/**
 * 骑手入离职生命周期事件流（事实源）。
 *
 * · rider_employment_event：只追加、不修改，双时态（业务生效时间 effective_* / 系统记录时间 recorded_at）。
 * · rider_roster 仍是当前态投影，knight_id 保持唯一主键；本服务负责事件落库与历史查询。
 * 骑手数据完全本地维护，不再有上游刷新观测快照。
 */
const DDL = `
CREATE TABLE IF NOT EXISTS rider_employment_event (
  id              BIGSERIAL PRIMARY KEY,
  knight_id       TEXT NOT NULL,
  event_type      TEXT NOT NULL,
  effective_from  DATE,
  effective_to    DATE,
  recorded_at     TEXT NOT NULL,
  payload         JSONB DEFAULT '{}'::jsonb,
  actor           TEXT DEFAULT '',
  source          TEXT DEFAULT '',
  supersedes_id   BIGINT,
  idempotency_key TEXT UNIQUE,
  note            TEXT DEFAULT ''
);
CREATE INDEX IF NOT EXISTS idx_ree_knight
  ON rider_employment_event(knight_id, effective_from DESC, id DESC);
COMMENT ON TABLE rider_employment_event IS '骑手入离职事件';
`;

export type EmploymentEventType =
  | 'entry' | 'leave_apply' | 'leave' | 'rehire' | 'transfer' | 'correction';

export interface EmploymentEventInput {
  knightId: string;
  eventType: EmploymentEventType;
  effectiveFrom?: string;
  effectiveTo?: string;
  payload?: Record<string, unknown>;
  actor?: string;
  source?: string;
  supersedesId?: number;
  idempotencyKey?: string;
  note?: string;
}

type BackfillRow = {
  knight_id: string;
  staff_name: string;
  entry_date: string | null;
  leave_date: string | null;
  apply_date: string | null;
  pre_leave_date: string | null;
  department_id: string;
  department_name: string;
  dimission_message: string;
};

@Injectable()
export class RiderEmploymentHistoryService {
  private readonly logger = new Logger(RiderEmploymentHistoryService.name);

  constructor(private readonly pg: PgService) {}

  /** 建表 + 一次性从当前态回填历史事件；由 rider_roster 初始化完成后调用。 */
  async ensureSchemaAndBackfill(): Promise<void> {
    await this.pg.query(DDL);
    const cnt = await this.pg.queryOne<{ cnt: string }>(
      'SELECT count(*)::text cnt FROM rider_employment_event',
    );
    if (Number(cnt?.cnt || 0) > 0) return;
    await this.pg.tx(async (client) => {
      const res = await client.query<BackfillRow>(
        `SELECT knight_id, staff_name, entry_date::text, leave_date::text,
                apply_date::text, pre_leave_date::text, department_id, department_name, dimission_message
         FROM rider_roster`,
      );
      for (const r of res.rows || []) {
        const kid = str(r.knight_id);
        if (!kid) continue;
        const base = {
          staffName: str(r.staff_name),
          departmentId: str(r.department_id),
          departmentName: str(r.department_name),
        };
        const entry = str(r.entry_date).slice(0, 10);
        const apply = str(r.apply_date || r.pre_leave_date).slice(0, 10);
        const leave = str(r.leave_date).slice(0, 10);
        if (entry) {
          await this.append(client, {
            knightId: kid, eventType: 'entry', effectiveFrom: entry,
            payload: base, source: 'backfill',
            idempotencyKey: `backfill:entry:${kid}:${entry}`,
          });
        }
        if (apply) {
          await this.append(client, {
            knightId: kid, eventType: 'leave_apply', effectiveFrom: apply,
            payload: { ...base, applyDate: str(r.apply_date).slice(0, 10), preLeaveDate: str(r.pre_leave_date).slice(0, 10) },
            source: 'backfill', idempotencyKey: `backfill:apply:${kid}:${apply}`,
          });
        }
        if (leave) {
          await this.append(client, {
            knightId: kid, eventType: 'leave', effectiveFrom: leave,
            payload: { ...base, dimissionMessage: str(r.dimission_message) },
            source: 'backfill', idempotencyKey: `backfill:leave:${kid}:${leave}`,
          });
        }
      }
      this.logger.log(`入离职事件回填完成：${(res.rows || []).length} 名骑手`);
    });
  }

  /** 追加一条不可变事件；幂等键冲突时静默跳过（上游重复刷新用）。 */
  async append(client: PoolClient, e: EmploymentEventInput): Promise<void> {
    await client.query(
      `INSERT INTO rider_employment_event
        (knight_id, event_type, effective_from, effective_to, recorded_at,
         payload, actor, source, supersedes_id, idempotency_key, note)
       VALUES ($1,$2,$3,$4,$5,$6::jsonb,$7,$8,$9,$10,$11)
       ON CONFLICT (idempotency_key) DO NOTHING`,
      [
        e.knightId, e.eventType, e.effectiveFrom || null, e.effectiveTo || null,
        beijingNowStr(), JSON.stringify(e.payload || {}), e.actor || '', e.source || '',
        e.supersedesId ?? null, e.idempotencyKey || null, e.note || '',
      ],
    );
  }

  /**
   * 依据事件流判定骑手在职状态：active=在职、left=离职、none=无历史。
   * 只认改变在职状态的事实事件（entry/rehire/leave）；leave_apply 仍算在职，
   * transfer/correction 不改变状态。按业务生效时间优先、其次记录时间/自增ID 取最后一条。
   */
  async currentStatus(knightId: string): Promise<'active' | 'left' | 'none'> {
    const kid = str(knightId);
    if (!kid) return 'none';
    const res = await this.pg.query<{ event_type: string }>(
      `SELECT event_type FROM rider_employment_event
       WHERE knight_id = $1 AND event_type IN ('entry', 'rehire', 'leave')
       ORDER BY effective_from DESC NULLS LAST, recorded_at DESC, id DESC
       LIMIT 1`,
      [kid],
    );
    const type = res[0]?.event_type;
    if (!type) return 'none';
    return type === 'leave' ? 'left' : 'active';
  }

  /** 骑手履历时间线：业务生效时间优先，其次系统记录时间。 */
  async list(opts: { knightId?: string; page?: number; pageSize?: number }) {
    const where: string[] = [];
    const params: unknown[] = [];
    const kid = str(opts.knightId);
    if (kid) {
      params.push(kid);
      where.push(`knight_id = $${params.length}`);
    }
    const whereSql = where.length ? `WHERE ${where.join(' AND ')}` : '';
    const page = Math.max(1, Number(opts.page) || 1);
    const pageSize = Math.min(100, Math.max(1, Number(opts.pageSize) || 20));
    params.push(pageSize, (page - 1) * pageSize);
    const [rows, cnt] = await Promise.all([
      this.pg.query<Record<string, unknown>>(
        `SELECT id, knight_id AS "knightId", event_type AS "eventType",
                effective_from::text AS "effectiveFrom", effective_to::text AS "effectiveTo",
                recorded_at AS "recordedAt", payload::text AS "payload",
                actor, source, supersedes_id AS "supersedesId", note
         FROM rider_employment_event ${whereSql}
         ORDER BY effective_from DESC NULLS LAST, recorded_at DESC, id DESC
         LIMIT $${params.length - 1} OFFSET $${params.length}`,
        params,
      ),
      this.pg.queryOne<{ cnt: string }>(
        `SELECT count(*)::text cnt FROM rider_employment_event ${whereSql}`,
        params.slice(0, params.length - 2),
      ),
    ]);
    return {
      ok: true as const,
      total: Number(cnt?.cnt || 0),
      page,
      pageSize,
      rows: (rows || []).map((r) => ({
        ...r,
        payload: r.payload ? JSON.parse(String(r.payload)) : {},
      })),
    };
  }
}
