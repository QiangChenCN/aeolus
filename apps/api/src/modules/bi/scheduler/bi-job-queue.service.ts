import { Injectable } from '@nestjs/common';
import { PgService } from '../../pg/pg.service.js';

export interface BiJob {
  id: number;
  kind: string;
  payload: Record<string, unknown>;
  status: string;
  run_at: Date;
  locked_at: Date | null;
  attempts: number;
  last_error: string | null;
  idempotency_key?: string | null;
  locked_by?: string | null;
}

const MAX_ATTEMPTS = 5;
const LOCK_TIMEOUT_MS = 5 * 60_000;

/** BI 专用 PG 任务队列：原子抢占、失败退避重试、崩溃回收。 */
@Injectable()
export class BiJobQueueService {
  constructor(private readonly pg: PgService) {}

  async enqueue(
    kind: string, payload: Record<string, unknown>, runAt: Date = new Date(), idempotencyKey?: string,
  ): Promise<number> {
    const key = idempotencyKey ? String(idempotencyKey).slice(0, 200) : '';
    if (key) {
      const existing = await this.pg.queryOne<{ id: number }>(
        `SELECT id FROM bi_job WHERE idempotency_key=$1 AND status IN ('pending','running') LIMIT 1`,
        [key],
      );
      if (existing) return Number(existing.id);
    }
    try {
      const row = await this.pg.queryOne<{ id: number }>(
        `INSERT INTO bi_job (kind, payload, run_at, idempotency_key)
         VALUES ($1,$2::jsonb,$3,$4) RETURNING id`,
        [kind, JSON.stringify(payload ?? {}), runAt, key || null],
      );
      return Number(row?.id || 0);
    } catch (e) {
      if (key && String((e as Error).message).includes('idx_bi_job_idem')) {
        const existing = await this.pg.queryOne<{ id: number }>(
          'SELECT id FROM bi_job WHERE idempotency_key=$1', [key],
        );
        return Number(existing?.id || 0);
      }
      throw e;
    }
  }

  /** 原子抢占：同一行只会被一个 worker 拿到；locked_by 记录抢占者便于 HA 排查。 */
  async claim(limit = 10, workerId = 'unknown'): Promise<BiJob[]> {
    return this.pg.query<BiJob>(
      `UPDATE bi_job SET status='running', locked_at=now(), locked_by=$3, attempts=attempts+1
        WHERE id IN (
          SELECT id FROM bi_job
           WHERE status='pending' AND run_at <= now() AND attempts < $1
             AND (locked_at IS NULL OR locked_at < now() - interval '5 minutes')
           ORDER BY run_at, id LIMIT $2
           FOR UPDATE SKIP LOCKED
        ) RETURNING id, kind, payload, status, run_at, locked_at, attempts, last_error, idempotency_key, locked_by`,
      [MAX_ATTEMPTS, Math.min(Math.max(Number(limit) || 1, 1), 50), String(workerId).slice(0, 120)],
    );
  }

  async complete(id: number): Promise<void> {
    await this.pg.query('DELETE FROM bi_job WHERE id = $1', [id]);
  }

  async fail(id: number, error: string): Promise<void> {
    const job = await this.pg.queryOne<{ attempts: number }>('SELECT attempts FROM bi_job WHERE id = $1', [id]);
    if (!job) return;
    if (Number(job.attempts) >= MAX_ATTEMPTS) {
      await this.pg.query(
        `UPDATE bi_job SET status='failed', locked_at=NULL, locked_by=NULL, last_error=$2 WHERE id=$1`,
        [id, error.slice(0, 2000)],
      );
      return;
    }
    const delaySec = Math.min(300, 15 * Number(job.attempts) ** 2);
    await this.pg.query(
      `UPDATE bi_job SET status='pending', locked_at=NULL, locked_by=NULL, last_error=$2,
         run_at=now() + ($3::int || ' seconds')::interval
       WHERE id=$1`,
      [id, error.slice(0, 2000), delaySec],
    );
  }

  /** 进程崩溃后把超时锁住的任务退回队列。 */
  async recoverStale(): Promise<number> {
    const rows = await this.pg.query<{ id: number }>(
      `UPDATE bi_job SET status='pending', locked_at=NULL, locked_by=NULL
        WHERE status='running' AND locked_at < now() - ($1::int || ' milliseconds')::interval
        RETURNING id`,
      [LOCK_TIMEOUT_MS],
    );
    return rows.length;
  }

  async pendingCount(): Promise<number> {
    const row = await this.pg.queryOne<{ count: number }>(
      `SELECT count(*)::int AS count FROM bi_job WHERE status IN ('pending','running')`,
    );
    return Number(row?.count || 0);
  }

  /** API 侧读取 worker 心跳与积压，供管理页与 manage.sh 健康检查使用。 */
  async status(): Promise<Record<string, unknown>> {
    const row = await this.pg.queryOne<{ worker_id: string; beat_at: string }>(
      `SELECT worker_id, beat_at::text FROM bi_worker_heartbeat WHERE id = 'bi-worker'`,
    );
    const ageMs = row ? Date.now() - new Date(row.beat_at).getTime() : Number.POSITIVE_INFINITY;
    return {
      alive: ageMs <= 30_000,
      workerId: row?.worker_id || null,
      lastBeatAt: row?.beat_at || null,
      ageMs: Number.isFinite(ageMs) ? ageMs : null,
      pendingJobs: await this.pendingCount(),
      lockedBy: (await this.pg.query<{ locked_by: string; count: number }>(
        `SELECT locked_by, count(*)::int AS count FROM bi_job
          WHERE status='running' AND locked_by IS NOT NULL GROUP BY locked_by`,
      )).map((r) => ({ workerId: r.locked_by, jobs: Number(r.count) })),
    };
  }
}
