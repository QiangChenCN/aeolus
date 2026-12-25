import { Injectable, Logger, OnModuleInit } from '@nestjs/common';
import { PgService } from '../pg/pg.service.js';

const SESSION_TABLE = 'bot_session';
const MESSAGE_TABLE = 'bot_message';
const LLM_CALL_TABLE = 'bot_llm_call';
const ERROR_TABLE = 'bot_error';

/** 会话 5 分钟内有消息即视为活跃（与内存口径一致）。 */
export const SESSION_ACTIVE_WINDOW_MS = 5 * 60_000;

/** 一条会话记录（对齐 LangBot 的 MonitoringSession 字段）。 */
export interface BotSessionRecord {
  bot_id: string;
  session_id: string;
  bot_name: string;
  pipeline_id: string;
  pipeline_name: string;
  /** 监控消息条数。 */
  message_count: number;
  /** ISO 时间串。 */
  start_time: string;
  /** ISO 时间串。 */
  last_activity: string;
  is_active: boolean;
  platform: string;
  user_id: string;
  user_name: string;
  metadata_timestamp: string | null;
  metadata_role: string | null;
  /** 毫秒时间戳，供排序与过滤用。 */
  ts_start: number;
  ts_last: number;
}

/** 一条监控消息（对齐 LangBot 的 MonitoringMessage 字段）。 */
export interface BotMessageRecord {
  id: string;
  /** ISO 时间串。 */
  timestamp: string;
  bot_id: string;
  bot_name: string;
  pipeline_id: string;
  pipeline_name: string;
  /** 消息正文；富渲染消息存组件链 JSON 串。 */
  message_content: string;
  session_id: string;
  status: string;
  level: string;
  platform: string;
  user_id: string;
  user_name: string;
  runner_name: string | null;
  variables: string | null;
  role: string;
  /** 毫秒时间戳。 */
  ts: number;
}

/** 一次模型调用（对齐 LangBot 的 MonitoringLLMCall 字段）。 */
export interface BotLlmCallRecord {
  id: string;
  /** ISO 时间串。 */
  timestamp: string;
  model_name: string;
  input_tokens: number;
  output_tokens: number;
  total_tokens: number;
  /** 耗时（毫秒）。 */
  duration: number;
  /** 成本；本项目没有单价表，恒为 null，不伪造。 */
  cost: number | null;
  status: string;
  bot_id: string;
  bot_name: string;
  pipeline_id: string;
  pipeline_name: string;
  session_id: string;
  error_message: string | null;
  message_id: string;
  /** 附加信息（JSON 文本）。 */
  details: string | null;
  /** 毫秒时间戳。 */
  ts: number;
}

/** 一次错误（对齐 LangBot 的 MonitoringError 字段）。 */
export interface BotErrorRecord {
  id: string;
  /** ISO 时间串。 */
  timestamp: string;
  error_type: string;
  error_message: string;
  bot_id: string;
  bot_name: string;
  pipeline_id: string;
  pipeline_name: string;
  session_id: string;
  stack_trace: string | null;
  message_id: string;
  /** 毫秒时间戳。 */
  ts: number;
}

/**
 * 会话监控持久化仓库（对齐 LangBot 的 monitoring_* 六张表里本项目缺的四张）。
 *
 * 上游 LangBot 的监控数据全部落库：
 *  - monitoring_sessions    → bot_session
 *  - monitoring_messages    → bot_message
 *  - monitoring_llm_calls   → bot_llm_call
 *  - monitoring_tool_calls  → bot_tool_call（已在 BotToolCallService）
 *  - monitoring_errors      → bot_error
 *  - monitoring_feedback    → bot_feedback（已在 BotFeedbackService）
 *
 * 上游另有 monitoring_embedding_calls（嵌入调用）与 monitoring_session_receipts
 * （入站去重收据）：本项目没有嵌入模型调用路径，收据是上游内部的去重机制、
 * 不属于对外可观测面，因此不补（见报告）。
 *
 * 双写：内存 Map（进程内快查）+ PG 表（重启后仍在）。
 * PG 未启用时退化为纯内存，不影响机器人消息处理；
 * PG 写失败时内存仍是最新，读的时候两者合并，观测数据不凭空消失。
 */
@Injectable()
export class BotMonitoringStoreService implements OnModuleInit {
  private readonly logger = new Logger(BotMonitoringStoreService.name);

  /** (bot_id, session_id) → 会话记录。 */
  private readonly sessions = new Map<string, BotSessionRecord>();
  /** message id → 消息记录。 */
  private readonly messages = new Map<string, BotMessageRecord>();
  /** id → 模型调用记录。 */
  private readonly llmCalls = new Map<string, BotLlmCallRecord>();
  /** id → 错误记录。 */
  private readonly errors = new Map<string, BotErrorRecord>();

  private readonly maxSessions = 2000;
  private readonly maxMessages = 5000;
  private readonly maxLlmCalls = 5000;
  private readonly maxErrors = 5000;
  private seq = 0;

  constructor(private readonly pg: PgService) {}

  async onModuleInit(): Promise<void> {
    if (!this.pg.isEnabled) {
      this.logger.warn('PgService 未启用，会话监控只存内存（重启清空）');
      return;
    }
    await this.pg.query(`
      CREATE TABLE IF NOT EXISTS ${SESSION_TABLE} (
        bot_id             TEXT NOT NULL,
        session_id         TEXT NOT NULL,
        bot_name           TEXT,
        pipeline_id        TEXT,
        pipeline_name      TEXT,
        message_count      INTEGER NOT NULL DEFAULT 0,
        start_time         BIGINT NOT NULL,
        last_activity      BIGINT NOT NULL,
        is_active          BOOLEAN NOT NULL DEFAULT TRUE,
        platform           TEXT,
        user_id            TEXT,
        user_name          TEXT,
        metadata_timestamp BIGINT,
        metadata_role      TEXT,
        PRIMARY KEY (bot_id, session_id)
      )
    `);
    await this.pg.query(
      `CREATE INDEX IF NOT EXISTS idx_bot_session_activity ON ${SESSION_TABLE} (bot_id, last_activity)`,
    );

    await this.pg.query(`
      CREATE TABLE IF NOT EXISTS ${MESSAGE_TABLE} (
        id                TEXT PRIMARY KEY,
        ts                BIGINT NOT NULL,
        bot_id            TEXT,
        bot_name          TEXT,
        pipeline_id       TEXT,
        pipeline_name     TEXT,
        message_content   TEXT NOT NULL DEFAULT '',
        session_id        TEXT NOT NULL,
        status            TEXT NOT NULL DEFAULT 'success',
        level             TEXT NOT NULL DEFAULT 'info',
        platform          TEXT,
        user_id           TEXT,
        user_name         TEXT,
        runner_name       TEXT,
        variables         TEXT,
        role              TEXT
      )
    `);
    await this.pg.query(
      `CREATE INDEX IF NOT EXISTS idx_bot_message_session ON ${MESSAGE_TABLE} (session_id, ts)`,
    );
    await this.pg.query(
      `CREATE INDEX IF NOT EXISTS idx_bot_message_bot ON ${MESSAGE_TABLE} (bot_id, ts)`,
    );

    await this.pg.query(`
      CREATE TABLE IF NOT EXISTS ${LLM_CALL_TABLE} (
        id                TEXT PRIMARY KEY,
        ts                BIGINT NOT NULL,
        model_name        TEXT NOT NULL,
        input_tokens      INTEGER NOT NULL DEFAULT 0,
        output_tokens     INTEGER NOT NULL DEFAULT 0,
        total_tokens      INTEGER NOT NULL DEFAULT 0,
        duration          INTEGER NOT NULL DEFAULT 0,
        cost              DOUBLE PRECISION,
        status            TEXT NOT NULL DEFAULT 'success',
        bot_id            TEXT,
        bot_name          TEXT,
        pipeline_id       TEXT,
        pipeline_name     TEXT,
        session_id        TEXT,
        error_message     TEXT,
        message_id        TEXT,
        details           TEXT
      )
    `);
    await this.pg.query(
      `CREATE INDEX IF NOT EXISTS idx_bot_llm_call_session ON ${LLM_CALL_TABLE} (session_id, ts)`,
    );

    await this.pg.query(`
      CREATE TABLE IF NOT EXISTS ${ERROR_TABLE} (
        id                TEXT PRIMARY KEY,
        ts                BIGINT NOT NULL,
        error_type        TEXT NOT NULL,
        error_message     TEXT NOT NULL DEFAULT '',
        bot_id            TEXT,
        bot_name          TEXT,
        pipeline_id       TEXT,
        pipeline_name     TEXT,
        session_id        TEXT,
        stack_trace       TEXT,
        message_id        TEXT
      )
    `);
    await this.pg.query(
      `CREATE INDEX IF NOT EXISTS idx_bot_error_session ON ${ERROR_TABLE} (session_id, ts)`,
    );
  }

  /* ── 写入 ─────────────────────────────────────────────── */

  /**
   * 写一条会话记录（按 bot_id + session_id 覆盖）。
   *
   * 失败不抛出：会话监控是观测数据，写不进去不该影响消息处理主链路。
   */
  async upsertSession(record: {
    botId?: string | null;
    sessionId: string;
    botName?: string | null;
    pipelineId?: string | null;
    pipelineName?: string | null;
    messageCount?: number;
    startTime?: number;
    lastActivity?: number;
    platform?: string | null;
    userId?: string | null;
    userName?: string | null;
    metadataTimestamp?: number | null;
    metadataRole?: string | null;
  }): Promise<void> {
    const sessionId = String(record.sessionId || '').trim();
    if (!sessionId) return;
    const now = Date.now();
    const tsStart = record.startTime ?? now;
    const tsLast = record.lastActivity ?? now;
    const botId = String(record.botId || '');
    const key = `${botId}::${sessionId}`;
    const row: BotSessionRecord = {
      bot_id: botId,
      session_id: sessionId,
      bot_name: String(record.botName || ''),
      pipeline_id: String(record.pipelineId || ''),
      pipeline_name: String(record.pipelineName || ''),
      message_count: Math.max(0, Math.floor(Number(record.messageCount) || 0)),
      start_time: new Date(tsStart).toISOString(),
      last_activity: new Date(tsLast).toISOString(),
      is_active: now - tsLast < SESSION_ACTIVE_WINDOW_MS,
      platform: String(record.platform || ''),
      user_id: String(record.userId || ''),
      user_name: String(record.userName || ''),
      metadata_timestamp: record.metadataTimestamp ? new Date(record.metadataTimestamp).toISOString() : null,
      metadata_role: record.metadataRole ? String(record.metadataRole) : null,
      ts_start: tsStart,
      ts_last: tsLast,
    };
    const prev = this.sessions.get(key);
    if (prev && prev.ts_start < row.ts_start) row.ts_start = prev.ts_start;
    this.sessions.set(key, row);
    if (this.sessions.size > this.maxSessions) {
      const oldest = this.sessions.keys().next().value;
      if (oldest) this.sessions.delete(oldest);
    }

    if (!this.pg.isEnabled) return;
    try {
      await this.pg.query(
        `INSERT INTO ${SESSION_TABLE}
           (bot_id, session_id, bot_name, pipeline_id, pipeline_name, message_count,
            start_time, last_activity, is_active, platform, user_id, user_name,
            metadata_timestamp, metadata_role)
         VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14)
         ON CONFLICT (bot_id, session_id) DO UPDATE SET
           bot_name=EXCLUDED.bot_name, pipeline_id=EXCLUDED.pipeline_id,
           pipeline_name=EXCLUDED.pipeline_name, message_count=EXCLUDED.message_count,
           start_time=LEAST(${SESSION_TABLE}.start_time, EXCLUDED.start_time),
           last_activity=GREATEST(${SESSION_TABLE}.last_activity, EXCLUDED.last_activity),
           is_active=EXCLUDED.is_active, platform=EXCLUDED.platform,
           user_id=EXCLUDED.user_id, user_name=EXCLUDED.user_name,
           metadata_timestamp=EXCLUDED.metadata_timestamp, metadata_role=EXCLUDED.metadata_role`,
        [
          row.bot_id, row.session_id, row.bot_name, row.pipeline_id, row.pipeline_name,
          row.message_count, row.ts_start, row.ts_last, row.is_active, row.platform,
          row.user_id, row.user_name,
          row.metadata_timestamp ? Date.parse(row.metadata_timestamp) : null,
          row.metadata_role,
        ],
      );
    } catch (e) {
      this.logger.warn(`写入 ${SESSION_TABLE} 失败（内存已记）：${(e as Error).message}`);
    }
  }

  /** 写一条监控消息。 */
  async insertMessage(record: {
    id: string;
    timestamp?: number;
    botId?: string | null;
    botName?: string | null;
    pipelineId?: string | null;
    pipelineName?: string | null;
    messageContent: string;
    sessionId: string;
    status?: string;
    level?: string;
    platform?: string | null;
    userId?: string | null;
    userName?: string | null;
    runnerName?: string | null;
    variables?: string | null;
    role?: string;
  }): Promise<void> {
    const id = String(record.id || '').trim();
    const sessionId = String(record.sessionId || '').trim();
    if (!id || !sessionId) return;
    const ts = record.timestamp ?? Date.now();
    const row: BotMessageRecord = {
      id,
      timestamp: new Date(ts).toISOString(),
      bot_id: String(record.botId || ''),
      bot_name: String(record.botName || ''),
      pipeline_id: String(record.pipelineId || ''),
      pipeline_name: String(record.pipelineName || ''),
      message_content: String(record.messageContent ?? ''),
      session_id: sessionId,
      status: String(record.status || 'success'),
      level: String(record.level || 'info'),
      platform: String(record.platform || ''),
      user_id: String(record.userId || ''),
      user_name: String(record.userName || ''),
      runner_name: record.runnerName ? String(record.runnerName) : null,
      variables: record.variables ? String(record.variables) : null,
      role: String(record.role || 'user'),
      ts,
    };
    this.messages.set(id, row);
    if (this.messages.size > this.maxMessages) {
      const oldest = this.messages.keys().next().value;
      if (oldest) this.messages.delete(oldest);
    }

    if (!this.pg.isEnabled) return;
    try {
      await this.pg.query(
        `INSERT INTO ${MESSAGE_TABLE}
           (id, ts, bot_id, bot_name, pipeline_id, pipeline_name, message_content,
            session_id, status, level, platform, user_id, user_name, runner_name, variables, role)
         VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16)
         ON CONFLICT (id) DO UPDATE SET
           ts=EXCLUDED.ts, bot_id=EXCLUDED.bot_id, bot_name=EXCLUDED.bot_name,
           pipeline_id=EXCLUDED.pipeline_id, pipeline_name=EXCLUDED.pipeline_name,
           message_content=EXCLUDED.message_content, session_id=EXCLUDED.session_id,
           status=EXCLUDED.status, level=EXCLUDED.level, platform=EXCLUDED.platform,
           user_id=EXCLUDED.user_id, user_name=EXCLUDED.user_name,
           runner_name=EXCLUDED.runner_name, variables=EXCLUDED.variables, role=EXCLUDED.role`,
        [
          row.id, row.ts, row.bot_id, row.bot_name, row.pipeline_id, row.pipeline_name,
          row.message_content, row.session_id, row.status, row.level, row.platform,
          row.user_id, row.user_name, row.runner_name, row.variables, row.role,
        ],
      );
    } catch (e) {
      this.logger.warn(`写入 ${MESSAGE_TABLE} 失败（内存已记）：${(e as Error).message}`);
    }
  }

  /** 写一次模型调用记录。 */
  async insertLlmCall(record: {
    modelName: string;
    timestamp?: number;
    inputTokens?: number;
    outputTokens?: number;
    totalTokens?: number;
    durationMs?: number;
    cost?: number | null;
    status?: string;
    botId?: string | null;
    botName?: string | null;
    pipelineId?: string | null;
    pipelineName?: string | null;
    sessionId?: string | null;
    errorMessage?: string | null;
    messageId?: string | null;
    details?: unknown;
  }): Promise<string | null> {
    const modelName = String(record.modelName || '').trim();
    if (!modelName) return null;
    const ts = record.timestamp ?? Date.now();
    const id = `lc-${ts.toString(36)}-${(this.seq++).toString(36)}`;
    const input = Math.max(0, Math.floor(Number(record.inputTokens) || 0));
    const output = Math.max(0, Math.floor(Number(record.outputTokens) || 0));
    const total = Math.max(0, Math.floor(Number(record.totalTokens) || 0))
      || input + output;
    const row: BotLlmCallRecord = {
      id,
      timestamp: new Date(ts).toISOString(),
      model_name: modelName,
      input_tokens: input,
      output_tokens: output,
      total_tokens: total,
      duration: Math.max(0, Math.round(Number(record.durationMs) || 0)),
      cost: record.cost === undefined || record.cost === null ? null : Number(record.cost),
      status: String(record.status || 'success'),
      bot_id: String(record.botId || ''),
      bot_name: String(record.botName || ''),
      pipeline_id: String(record.pipelineId || ''),
      pipeline_name: String(record.pipelineName || ''),
      session_id: String(record.sessionId || ''),
      error_message: record.errorMessage ? String(record.errorMessage) : null,
      message_id: String(record.messageId || ''),
      details: serialize(record.details),
      ts,
    };
    this.llmCalls.set(id, row);
    if (this.llmCalls.size > this.maxLlmCalls) {
      const oldest = this.llmCalls.keys().next().value;
      if (oldest) this.llmCalls.delete(oldest);
    }

    if (!this.pg.isEnabled) return id;
    try {
      await this.pg.query(
        `INSERT INTO ${LLM_CALL_TABLE}
           (id, ts, model_name, input_tokens, output_tokens, total_tokens, duration, cost,
            status, bot_id, bot_name, pipeline_id, pipeline_name, session_id,
            error_message, message_id, details)
         VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,$17)
         ON CONFLICT (id) DO UPDATE SET
           ts=EXCLUDED.ts, model_name=EXCLUDED.model_name,
           input_tokens=EXCLUDED.input_tokens, output_tokens=EXCLUDED.output_tokens,
           total_tokens=EXCLUDED.total_tokens, duration=EXCLUDED.duration, cost=EXCLUDED.cost,
           status=EXCLUDED.status, bot_id=EXCLUDED.bot_id, bot_name=EXCLUDED.bot_name,
           pipeline_id=EXCLUDED.pipeline_id, pipeline_name=EXCLUDED.pipeline_name,
           session_id=EXCLUDED.session_id, error_message=EXCLUDED.error_message,
           message_id=EXCLUDED.message_id, details=EXCLUDED.details`,
        [
          row.id, row.ts, row.model_name, row.input_tokens, row.output_tokens,
          row.total_tokens, row.duration, row.cost, row.status, row.bot_id, row.bot_name,
          row.pipeline_id, row.pipeline_name, row.session_id, row.error_message,
          row.message_id, row.details,
        ],
      );
    } catch (e) {
      this.logger.warn(`写入 ${LLM_CALL_TABLE} 失败（内存已记）：${(e as Error).message}`);
    }
    return id;
  }

  /** 写一条错误记录。 */
  async insertError(record: {
    errorType: string;
    errorMessage: string;
    timestamp?: number;
    botId?: string | null;
    botName?: string | null;
    pipelineId?: string | null;
    pipelineName?: string | null;
    sessionId?: string | null;
    stackTrace?: string | null;
    messageId?: string | null;
  }): Promise<string | null> {
    const errorType = String(record.errorType || '').trim();
    if (!errorType) return null;
    const ts = record.timestamp ?? Date.now();
    const id = `er-${ts.toString(36)}-${(this.seq++).toString(36)}`;
    const row: BotErrorRecord = {
      id,
      timestamp: new Date(ts).toISOString(),
      error_type: errorType,
      error_message: String(record.errorMessage ?? ''),
      bot_id: String(record.botId || ''),
      bot_name: String(record.botName || ''),
      pipeline_id: String(record.pipelineId || ''),
      pipeline_name: String(record.pipelineName || ''),
      session_id: String(record.sessionId || ''),
      stack_trace: record.stackTrace ? String(record.stackTrace) : null,
      message_id: String(record.messageId || ''),
      ts,
    };
    this.errors.set(id, row);
    if (this.errors.size > this.maxErrors) {
      const oldest = this.errors.keys().next().value;
      if (oldest) this.errors.delete(oldest);
    }

    if (!this.pg.isEnabled) return id;
    try {
      await this.pg.query(
        `INSERT INTO ${ERROR_TABLE}
           (id, ts, error_type, error_message, bot_id, bot_name, pipeline_id, pipeline_name,
            session_id, stack_trace, message_id)
         VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11)
         ON CONFLICT (id) DO UPDATE SET
           ts=EXCLUDED.ts, error_type=EXCLUDED.error_type, error_message=EXCLUDED.error_message,
           bot_id=EXCLUDED.bot_id, bot_name=EXCLUDED.bot_name,
           pipeline_id=EXCLUDED.pipeline_id, pipeline_name=EXCLUDED.pipeline_name,
           session_id=EXCLUDED.session_id, stack_trace=EXCLUDED.stack_trace,
           message_id=EXCLUDED.message_id`,
        [
          row.id, row.ts, row.error_type, row.error_message, row.bot_id, row.bot_name,
          row.pipeline_id, row.pipeline_name, row.session_id, row.stack_trace, row.message_id,
        ],
      );
    } catch (e) {
      this.logger.warn(`写入 ${ERROR_TABLE} 失败（内存已记）：${(e as Error).message}`);
    }
    return id;
  }

  /* ── 读取 ─────────────────────────────────────────────── */

  /**
   * 会话清单（PG 优先，合并内存里 PG 还没写进去的会话）。
   *
   * 合并规则：同一 session_id 取 last_activity 更新的那条；
   * 若两条时间相同而内存那条有轮次信息，保留内存的轮次字段（模型上下文只在内存里有）。
   */
  async listSessions(opts: {
    botId?: string;
    sessionId?: string;
    startTime?: string;
    endTime?: string;
    userQuery?: string;
    launcherId?: string;
    isActive?: boolean;
    now?: number;
  } = {}): Promise<BotSessionRecord[]> {
    const now = opts.now ?? Date.now();
    const startMs = opts.startTime ? Date.parse(opts.startTime) : NaN;
    const endMs = opts.endTime ? Date.parse(opts.endTime) : NaN;
    const q = String(opts.userQuery || '').trim().toLowerCase();

    const keep = (r: BotSessionRecord): boolean => {
      if (opts.sessionId && r.session_id !== opts.sessionId) return false;
      if (opts.botId && r.bot_id !== opts.botId) return false;
      if (Number.isFinite(startMs) && r.ts_last < startMs) return false;
      if (Number.isFinite(endMs) && r.ts_last > endMs) return false;
      if (q && !`${r.user_id} ${r.user_name} ${r.session_id}`.toLowerCase().includes(q)) return false;
      if (opts.launcherId && !r.session_id.includes(opts.launcherId)) return false;
      const active = now - r.ts_last < SESSION_ACTIVE_WINDOW_MS;
      if (typeof opts.isActive === 'boolean' && active !== opts.isActive) return false;
      return true;
    };

    const merged = new Map<string, BotSessionRecord>();
    for (const r of await this.loadSessions()) {
      if (!keep(r)) continue;
      merged.set(r.session_id, r);
    }
    for (const r of this.sessions.values()) {
      if (!keep(r)) continue;
      const prev = merged.get(r.session_id);
      if (!prev || r.ts_last > prev.ts_last) merged.set(r.session_id, r);
    }
    return [...merged.values()].sort((a, b) => b.ts_last - a.ts_last);
  }

  /** 某会话的消息（PG 优先，合并内存里 PG 还没写进去的消息），按时间正序。 */
  async listMessages(opts: {
    sessionId?: string;
    botId?: string;
    pipelineId?: string;
  }): Promise<BotMessageRecord[]> {
    const sessionId = String(opts.sessionId || '');
    if (!sessionId && !opts.botId && !opts.pipelineId) return [];
    const merged = new Map<string, BotMessageRecord>();
    for (const r of await this.loadMessages()) {
      if (sessionId && r.session_id !== sessionId) continue;
      if (opts.botId && r.bot_id && r.bot_id !== opts.botId) continue;
      if (opts.pipelineId && r.pipeline_id !== opts.pipelineId) continue;
      merged.set(r.id, r);
    }
    for (const r of this.messages.values()) {
      if (sessionId && r.session_id !== sessionId) continue;
      if (opts.botId && r.bot_id && r.bot_id !== opts.botId) continue;
      if (opts.pipelineId && r.pipeline_id !== opts.pipelineId) continue;
      const prev = merged.get(r.id);
      if (!prev || r.ts >= prev.ts) merged.set(r.id, r);
    }
    return [...merged.values()].sort((a, b) => a.ts - b.ts);
  }

  /** 某会话的模型调用（按时间正序）。 */
  async listLlmCalls(opts: { sessionId?: string; botId?: string; pipelineId?: string } = {}): Promise<BotLlmCallRecord[]> {
    const merged = new Map<string, BotLlmCallRecord>();
    for (const r of await this.loadLlmCalls()) {
      if (opts.sessionId && r.session_id !== opts.sessionId) continue;
      if (opts.botId && r.bot_id && r.bot_id !== opts.botId) continue;
      if (opts.pipelineId && r.pipeline_id !== opts.pipelineId) continue;
      merged.set(r.id, r);
    }
    for (const r of this.llmCalls.values()) {
      if (opts.sessionId && r.session_id !== opts.sessionId) continue;
      if (opts.botId && r.bot_id && r.bot_id !== opts.botId) continue;
      if (opts.pipelineId && r.pipeline_id !== opts.pipelineId) continue;
      const prev = merged.get(r.id);
      if (!prev || r.ts >= prev.ts) merged.set(r.id, r);
    }
    return [...merged.values()].sort((a, b) => a.ts - b.ts);
  }

  /** 某会话的错误（按时间正序）。 */
  async listErrors(opts: { sessionId?: string; botId?: string; pipelineId?: string } = {}): Promise<BotErrorRecord[]> {
    const merged = new Map<string, BotErrorRecord>();
    for (const r of await this.loadErrors()) {
      if (opts.sessionId && r.session_id !== opts.sessionId) continue;
      if (opts.botId && r.bot_id && r.bot_id !== opts.botId) continue;
      if (opts.pipelineId && r.pipeline_id !== opts.pipelineId) continue;
      merged.set(r.id, r);
    }
    for (const r of this.errors.values()) {
      if (opts.sessionId && r.session_id !== opts.sessionId) continue;
      if (opts.botId && r.bot_id && r.bot_id !== opts.botId) continue;
      if (opts.pipelineId && r.pipeline_id !== opts.pipelineId) continue;
      const prev = merged.get(r.id);
      if (!prev || r.ts >= prev.ts) merged.set(r.id, r);
    }
    return [...merged.values()].sort((a, b) => a.ts - b.ts);
  }

  /* ── 内部：PG 读取 ───────────────────────────────────── */

  private async loadSessions(): Promise<BotSessionRecord[]> {
    if (!this.pg.isEnabled) return [];
    try {
      const rows = await this.pg.query<Record<string, string | number | boolean | null>>(
        `SELECT bot_id, session_id, bot_name, pipeline_id, pipeline_name, message_count,
                start_time, last_activity, is_active, platform, user_id, user_name,
                metadata_timestamp, metadata_role
           FROM ${SESSION_TABLE}`,
      );
      return (rows || []).map((r) => {
        const tsStart = Number(r.start_time) || 0;
        const tsLast = Number(r.last_activity) || 0;
        return {
          bot_id: String(r.bot_id),
          session_id: String(r.session_id),
          bot_name: r.bot_name ? String(r.bot_name) : '',
          pipeline_id: r.pipeline_id ? String(r.pipeline_id) : '',
          pipeline_name: r.pipeline_name ? String(r.pipeline_name) : '',
          message_count: Number(r.message_count) || 0,
          start_time: new Date(tsStart).toISOString(),
          last_activity: new Date(tsLast).toISOString(),
          is_active: !!r.is_active,
          platform: r.platform ? String(r.platform) : '',
          user_id: r.user_id ? String(r.user_id) : '',
          user_name: r.user_name ? String(r.user_name) : '',
          metadata_timestamp: r.metadata_timestamp ? new Date(Number(r.metadata_timestamp)).toISOString() : null,
          metadata_role: r.metadata_role ? String(r.metadata_role) : null,
          ts_start: tsStart,
          ts_last: tsLast,
        };
      });
    } catch (e) {
      this.logger.warn(`读取 ${SESSION_TABLE} 失败，回落内存：${(e as Error).message}`);
      return [];
    }
  }

  private async loadMessages(): Promise<BotMessageRecord[]> {
    if (!this.pg.isEnabled) return [];
    try {
      const rows = await this.pg.query<Record<string, string | number | null>>(
        `SELECT id, ts, bot_id, bot_name, pipeline_id, pipeline_name, message_content,
                session_id, status, level, platform, user_id, user_name, runner_name, variables, role
           FROM ${MESSAGE_TABLE}`,
      );
      return (rows || []).map((r) => {
        const ts = Number(r.ts) || 0;
        return {
          id: String(r.id),
          timestamp: new Date(ts).toISOString(),
          bot_id: r.bot_id ? String(r.bot_id) : '',
          bot_name: r.bot_name ? String(r.bot_name) : '',
          pipeline_id: r.pipeline_id ? String(r.pipeline_id) : '',
          pipeline_name: r.pipeline_name ? String(r.pipeline_name) : '',
          message_content: r.message_content ? String(r.message_content) : '',
          session_id: String(r.session_id),
          status: r.status ? String(r.status) : 'success',
          level: r.level ? String(r.level) : 'info',
          platform: r.platform ? String(r.platform) : '',
          user_id: r.user_id ? String(r.user_id) : '',
          user_name: r.user_name ? String(r.user_name) : '',
          runner_name: r.runner_name ? String(r.runner_name) : null,
          variables: r.variables ? String(r.variables) : null,
          role: r.role ? String(r.role) : 'user',
          ts,
        };
      });
    } catch (e) {
      this.logger.warn(`读取 ${MESSAGE_TABLE} 失败，回落内存：${(e as Error).message}`);
      return [];
    }
  }

  private async loadLlmCalls(): Promise<BotLlmCallRecord[]> {
    if (!this.pg.isEnabled) return [];
    try {
      const rows = await this.pg.query<Record<string, string | number | null>>(
        `SELECT id, ts, model_name, input_tokens, output_tokens, total_tokens, duration, cost,
                status, bot_id, bot_name, pipeline_id, pipeline_name, session_id,
                error_message, message_id, details
           FROM ${LLM_CALL_TABLE}`,
      );
      return (rows || []).map((r) => {
        const ts = Number(r.ts) || 0;
        return {
          id: String(r.id),
          timestamp: new Date(ts).toISOString(),
          model_name: String(r.model_name),
          input_tokens: Number(r.input_tokens) || 0,
          output_tokens: Number(r.output_tokens) || 0,
          total_tokens: Number(r.total_tokens) || 0,
          duration: Number(r.duration) || 0,
          cost: r.cost === null || r.cost === undefined ? null : Number(r.cost),
          status: String(r.status || 'success'),
          bot_id: r.bot_id ? String(r.bot_id) : '',
          bot_name: r.bot_name ? String(r.bot_name) : '',
          pipeline_id: r.pipeline_id ? String(r.pipeline_id) : '',
          pipeline_name: r.pipeline_name ? String(r.pipeline_name) : '',
          session_id: r.session_id ? String(r.session_id) : '',
          error_message: r.error_message ? String(r.error_message) : null,
          message_id: r.message_id ? String(r.message_id) : '',
          details: r.details ? String(r.details) : null,
          ts,
        };
      });
    } catch (e) {
      this.logger.warn(`读取 ${LLM_CALL_TABLE} 失败，回落内存：${(e as Error).message}`);
      return [];
    }
  }

  private async loadErrors(): Promise<BotErrorRecord[]> {
    if (!this.pg.isEnabled) return [];
    try {
      const rows = await this.pg.query<Record<string, string | number | null>>(
        `SELECT id, ts, error_type, error_message, bot_id, bot_name, pipeline_id, pipeline_name,
                session_id, stack_trace, message_id
           FROM ${ERROR_TABLE}`,
      );
      return (rows || []).map((r) => {
        const ts = Number(r.ts) || 0;
        return {
          id: String(r.id),
          timestamp: new Date(ts).toISOString(),
          error_type: String(r.error_type),
          error_message: r.error_message ? String(r.error_message) : '',
          bot_id: r.bot_id ? String(r.bot_id) : '',
          bot_name: r.bot_name ? String(r.bot_name) : '',
          pipeline_id: r.pipeline_id ? String(r.pipeline_id) : '',
          pipeline_name: r.pipeline_name ? String(r.pipeline_name) : '',
          session_id: r.session_id ? String(r.session_id) : '',
          stack_trace: r.stack_trace ? String(r.stack_trace) : null,
          message_id: r.message_id ? String(r.message_id) : '',
          ts,
        };
      });
    } catch (e) {
      this.logger.warn(`读取 ${ERROR_TABLE} 失败，回落内存：${(e as Error).message}`);
      return [];
    }
  }
}

/** 参数序列化：字符串原样保留，其余按 JSON 存；不可序列化的退回字符串摘要。 */
function serialize(value: unknown): string | null {
  if (value === null || value === undefined) return null;
  if (typeof value === 'string') return value;
  try {
    return JSON.stringify(value);
  } catch {
    return String(value);
  }
}
