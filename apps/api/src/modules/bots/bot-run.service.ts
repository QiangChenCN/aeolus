import { Injectable, Logger, OnModuleInit } from '@nestjs/common';
import { PgService } from '../pg/pg.service.js';

const TABLE = 'bot_run';

/** 执行状态（对齐 LangBot 的 AgentRun.status 取值集合）。 */
export type BotRunStatus =
  | 'created'
  | 'queued'
  | 'claimed'
  | 'running'
  | 'succeeded'
  | 'failed'
  | 'cancelled';

/** 在途状态：这几类表示「这个会话上还有任务没结束」。 */
export const ACTIVE_RUN_STATUSES: BotRunStatus[] = ['created', 'queued', 'claimed', 'running'];

/** 一条执行台账（对齐 LangBot 的 AgentRun）。 */
export interface BotRunRecord {
  run_id: string;
  bot_id: string;
  /** 会话 id（与会话监控同一口径：person_x / group_y / groupmember_…）。 */
  session_id: string;
  conversation_id: string;
  status: BotRunStatus;
  status_reason: string;
  started_at: number;
  finished_at: number | null;
  /** 进程内自增序号：同一毫秒内开始的多次执行靠它稳定排序。 */
  seq?: number;
}

/**
 * 机器人执行台账（对齐 LangBot 的 AgentRun 表）。
 *
 * 存在的唯一理由是回答「这个会话上还有没有任务在跑」——busy 检查要靠它，
 * 否则同一会话的并发请求会互相踩踏（上下文错乱、重复回复）。
 *
 * 双写：内存 Map（进程内快查）+ PG 表（重启后仍在，能识别重启前遗留的在途任务）。
 */
@Injectable()
export class BotRunService implements OnModuleInit {
  private readonly logger = new Logger(BotRunService.name);
  /** run_id → 记录。 */
  private readonly runs = new Map<string, BotRunRecord>();
  private readonly maxEntries = 5000;
  /** 自增序号（同毫秒内开始的执行靠它定序）。 */
  private seq = 0;

  constructor(private readonly pg: PgService) {}

  async onModuleInit(): Promise<void> {
    if (!this.pg.isEnabled) {
      this.logger.warn('PgService 未启用，bot_run 不建表，在途检查退回内存');
      return;
    }
    await this.pg.query(`
      CREATE TABLE IF NOT EXISTS ${TABLE} (
        run_id          TEXT PRIMARY KEY,
        bot_id          TEXT NOT NULL DEFAULT '',
        session_id      TEXT NOT NULL,
        conversation_id TEXT NOT NULL DEFAULT '',
        status          TEXT NOT NULL,
        status_reason   TEXT NOT NULL DEFAULT '',
        started_at      BIGINT NOT NULL,
        finished_at     BIGINT
      )
    `);
    await this.pg.query(
      `CREATE INDEX IF NOT EXISTS idx_bot_run_session ON ${TABLE} (session_id, status)`,
    );
    // 进程重启前遗留的 running 记录不可能再继续（执行体已消失），统一收敛为 cancelled，
    // 否则会话会被永久判定为「忙」。
    await this.pg.query(
      `UPDATE ${TABLE} SET status='cancelled', status_reason='进程重启，任务已丢弃', finished_at=$1
       WHERE status IN ('created','queued','claimed','running')`,
      [Date.now()],
    );
  }

  /** 开始一次执行：登记在途台账。 */
  async begin(params: {
    runId: string;
    botId?: string;
    sessionId: string;
    conversationId?: string;
  }): Promise<BotRunRecord | null> {
    if (!params.runId || !params.sessionId) return null;
    const record: BotRunRecord = {
      run_id: params.runId,
      bot_id: params.botId || '',
      session_id: params.sessionId,
      conversation_id: params.conversationId || '',
      status: 'running',
      status_reason: '',
      started_at: Date.now(),
      finished_at: null,
      seq: ++this.seq,
    };
    this.runs.set(record.run_id, record);
    if (this.runs.size > this.maxEntries) {
      const oldest = this.runs.keys().next().value;
      if (oldest) this.runs.delete(oldest);
    }
    if (this.pg.isEnabled) {
      try {
        await this.pg.query(
          `INSERT INTO ${TABLE}
             (run_id, bot_id, session_id, conversation_id, status, status_reason, started_at, finished_at)
           VALUES ($1,$2,$3,$4,$5,$6,$7,$8)
           ON CONFLICT (run_id) DO UPDATE SET
             status=EXCLUDED.status, status_reason=EXCLUDED.status_reason,
             started_at=EXCLUDED.started_at, finished_at=EXCLUDED.finished_at`,
          [
            record.run_id, record.bot_id, record.session_id, record.conversation_id,
            record.status, record.status_reason, record.started_at, record.finished_at,
          ],
        );
      } catch (e) {
        this.logger.warn(`写入 bot_run 失败（内存已记）：${(e as Error).message}`);
      }
    }
    return record;
  }

  /** 结束一次执行。botId 用于补记「这条执行最终由哪个处理器承接」。 */
  async finish(
    runId: string,
    status: BotRunStatus = 'succeeded',
    reason = '',
    botId = '',
  ): Promise<void> {
    const record = this.runs.get(runId);
    if (record) {
      record.status = status;
      record.status_reason = reason;
      record.finished_at = Date.now();
      if (botId && !record.bot_id) record.bot_id = botId;
    }
    if (!this.pg.isEnabled) return;
    try {
      await this.pg.query(
        `UPDATE ${TABLE} SET status=$1, status_reason=$2, finished_at=$3,
           bot_id = CASE WHEN $4 <> '' THEN $4 ELSE bot_id END
         WHERE run_id=$5`,
        [status, reason, Date.now(), botId, runId],
      );
    } catch (e) {
      this.logger.warn(`更新 bot_run 失败：${(e as Error).message}`);
    }
  }

  /** 某会话上的在途执行（对齐 LangBot 的 busy 判定第一查）。 */
  async activeRuns(sessionId: string): Promise<BotRunRecord[]> {
    if (!sessionId) return [];
    const mem = [...this.runs.values()].filter(
      (r) => r.session_id === sessionId && ACTIVE_RUN_STATUSES.includes(r.status),
    );
    if (!this.pg.isEnabled) return mem;
    try {
      const rows = await this.pg.query<Record<string, string | number | null>>(
        `SELECT run_id, bot_id, session_id, conversation_id, status, status_reason, started_at, finished_at
         FROM ${TABLE}
         WHERE session_id = $1 AND status = ANY($2)
         ORDER BY started_at DESC`,
        [sessionId, ACTIVE_RUN_STATUSES],
      );
      const out = (rows || []).map((r) => ({
        run_id: String(r.run_id),
        bot_id: String(r.bot_id || ''),
        session_id: String(r.session_id),
        conversation_id: String(r.conversation_id || ''),
        status: String(r.status) as BotRunStatus,
        status_reason: String(r.status_reason || ''),
        started_at: Number(r.started_at),
        finished_at: r.finished_at === null ? null : Number(r.finished_at),
      }));
      // 内存与 PG 合并（PG 是权威，内存里可能有刚写还没落库的）
      const seen = new Set(out.map((r) => r.run_id));
      for (const r of mem) if (!seen.has(r.run_id)) out.push(r);
      return out;
    } catch (e) {
      this.logger.warn(`读取 bot_run 失败，回落内存：${(e as Error).message}`);
      return mem;
    }
  }

  /** 会话是否忙（对齐 LangBot 的 busy 判定）。 */
  async isBusy(sessionId: string): Promise<boolean> {
    const runs = await this.activeRuns(sessionId);
    return runs.length > 0;
  }

  /** 某会话最近一次执行（供会话分析展示）。 */
  async latestFor(sessionId: string): Promise<BotRunRecord | null> {
    const all = await this.loadAll();
    const rows = all.filter((r) => r.session_id === sessionId);
    if (!rows.length) return null;
    // 同毫秒开始的执行按插入序号定序（后开始的在前）。
    rows.sort((a, b) => (b.started_at - a.started_at) || ((b.seq ?? 0) - (a.seq ?? 0)));
    return rows[0];
  }

  private async loadAll(): Promise<BotRunRecord[]> {
    if (this.pg.isEnabled) {
      try {
        const rows = await this.pg.query<Record<string, string | number | null>>(
          `SELECT run_id, bot_id, session_id, conversation_id, status, status_reason, started_at, finished_at
           FROM ${TABLE} ORDER BY started_at DESC LIMIT 500`,
        );
        return (rows || []).map((r) => ({
          run_id: String(r.run_id),
          bot_id: String(r.bot_id || ''),
          session_id: String(r.session_id),
          conversation_id: String(r.conversation_id || ''),
          status: String(r.status) as BotRunStatus,
          status_reason: String(r.status_reason || ''),
          started_at: Number(r.started_at),
          finished_at: r.finished_at === null ? null : Number(r.finished_at),
        }));
      } catch {
        /* 回落内存 */
      }
    }
    return [...this.runs.values()];
  }
}
