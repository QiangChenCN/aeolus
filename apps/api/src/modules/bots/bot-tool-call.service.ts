import { Injectable, Logger, OnModuleInit } from '@nestjs/common';
import { PgService } from '../pg/pg.service.js';

const TABLE = 'bot_tool_call';

/**
 * 工具来源（对齐 LangBot 的 tool_source 取值：native / plugin / knowledge）。
 *
 * 本项目的真实工具调用点只有两处，都在上游同名来源里：
 *  - knowledge：知识库检索（RAG）
 *  - plugin：处理器（插件）执行
 */
export type BotToolSource = 'native' | 'plugin' | 'knowledge';

/** 一条工具调用记录（对齐 LangBot 的 MonitoringToolCall 字段）。 */
export interface BotToolCallRecord {
  id: string;
  /** ISO 时间串。 */
  timestamp: string;
  /** 工具名。 */
  tool_name: string;
  /** 工具来源。 */
  tool_source: string;
  /** 耗时（毫秒）。 */
  duration: number;
  /** success / error。 */
  status: string;
  bot_id: string;
  bot_name: string;
  pipeline_id: string;
  pipeline_name: string;
  session_id: string;
  message_id: string;
  /** 入参（JSON 文本）。 */
  arguments: string | null;
  /** 返回值（JSON 文本）。 */
  result: string | null;
  error_message: string | null;
}

/** 工具调用统计（对齐 LangBot 的 tool_stats）。 */
export interface BotToolCallStats {
  total_calls: number;
  success_calls: number;
  error_calls: number;
  total_duration_ms: number;
  average_duration_ms: number;
}

/**
 * 工具调用记录仓库（对齐 LangBot 的 monitoring_tool_calls 表）。
 *
 * 上游在 ToolManager 里逐次记录工具调用（toolmgr.py:512-633），
 * 会话监控页的「工具调用」卡片就是读这张表。本项目没有 LLM 的 function-calling，
 * 真实存在的工具调用点只有两处，同样在这里落库：
 *  - 知识库检索（LlmFallbackMiddleware 里的 RAG）
 *  - 处理器/插件执行（DispatchMiddleware 的分发）
 *
 * 双写：内存 Map（进程内快查）+ PG 表（重启后仍在）。
 * PG 未启用时退化为纯内存，不影响机器人消息处理。
 */
@Injectable()
export class BotToolCallService implements OnModuleInit {
  private readonly logger = new Logger(BotToolCallService.name);
  /** id → 记录。 */
  private readonly byId = new Map<string, BotToolCallRecord>();
  private readonly maxEntries = 5000;
  private seq = 0;

  constructor(private readonly pg: PgService) {}

  async onModuleInit(): Promise<void> {
    if (!this.pg.isEnabled) {
      this.logger.warn('PgService 未启用，bot_tool_call 不建表，工具调用仅存内存');
      return;
    }
    await this.pg.query(`
      CREATE TABLE IF NOT EXISTS ${TABLE} (
        id            TEXT PRIMARY KEY,
        ts            BIGINT NOT NULL,
        tool_name     TEXT NOT NULL,
        tool_source   TEXT NOT NULL,
        duration      INTEGER NOT NULL DEFAULT 0,
        status        TEXT NOT NULL DEFAULT 'success',
        bot_id        TEXT,
        bot_name      TEXT,
        pipeline_id   TEXT,
        pipeline_name TEXT,
        session_id    TEXT,
        message_id    TEXT,
        arguments     TEXT,
        result        TEXT,
        error_message TEXT
      )
    `);
    await this.pg.query(
      `CREATE INDEX IF NOT EXISTS idx_bot_tool_call_session ON ${TABLE} (session_id, ts)`,
    );
    await this.pg.query(
      `CREATE INDEX IF NOT EXISTS idx_bot_tool_call_bot ON ${TABLE} (bot_id, ts)`,
    );
  }

  /**
   * 记一次工具调用。
   *
   * 失败不抛出：工具调用记录是观测数据，写不进去不该影响消息处理主链路。
   */
  async record(params: {
    toolName: string;
    toolSource: BotToolSource | string;
    durationMs?: number;
    status?: string;
    botId?: string | null;
    botName?: string | null;
    pipelineId?: string | null;
    pipelineName?: string | null;
    sessionId?: string | null;
    messageId?: string | null;
    args?: unknown;
    result?: unknown;
    errorMessage?: string | null;
  }): Promise<string | null> {
    const toolName = String(params.toolName || '').trim();
    if (!toolName) return null;
    const ts = Date.now();
    const id = `tc-${ts.toString(36)}-${(this.seq++).toString(36)}`;
    const status = String(params.status || 'success');
    const record: BotToolCallRecord = {
      id,
      timestamp: new Date(ts).toISOString(),
      tool_name: toolName,
      tool_source: String(params.toolSource || 'native'),
      duration: Math.max(0, Math.round(Number(params.durationMs) || 0)),
      status,
      bot_id: String(params.botId || ''),
      bot_name: String(params.botName || ''),
      pipeline_id: String(params.pipelineId || ''),
      pipeline_name: String(params.pipelineName || ''),
      session_id: String(params.sessionId || ''),
      message_id: String(params.messageId || ''),
      arguments: serialize(params.args),
      result: serialize(params.result),
      error_message: params.errorMessage ? String(params.errorMessage) : null,
    };

    this.byId.set(id, record);
    if (this.byId.size > this.maxEntries) {
      const oldest = this.byId.keys().next().value;
      if (oldest) this.byId.delete(oldest);
    }

    if (this.pg.isEnabled) {
      try {
        await this.pg.query(
          `INSERT INTO ${TABLE}
             (id, ts, tool_name, tool_source, duration, status, bot_id, bot_name,
              pipeline_id, pipeline_name, session_id, message_id, arguments, result, error_message)
           VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15)`,
          [
            record.id, ts, record.tool_name, record.tool_source, record.duration,
            record.status, record.bot_id, record.bot_name, record.pipeline_id,
            record.pipeline_name, record.session_id, record.message_id,
            record.arguments, record.result, record.error_message,
          ],
        );
      } catch (e) {
        this.logger.warn(`写入 bot_tool_call 失败（内存已记）：${(e as Error).message}`);
      }
    }
    return id;
  }

  /** 工具调用列表（按机器人 / 会话过滤，时间倒序）。 */
  async list(opts: {
    botId?: string;
    sessionId?: string;
    pipelineId?: string;
    limit?: number;
    offset?: number;
  } = {}): Promise<{ records: BotToolCallRecord[]; total: number }> {
    let rows = await this.loadAll();
    if (opts.botId) rows = rows.filter((r) => r.bot_id === opts.botId);
    if (opts.sessionId) rows = rows.filter((r) => r.session_id === opts.sessionId);
    if (opts.pipelineId) rows = rows.filter((r) => r.pipeline_id === opts.pipelineId);
    rows.sort((a, b) => Date.parse(b.timestamp) - Date.parse(a.timestamp));
    const total = rows.length;
    const offset = Math.max(0, Number(opts.offset) || 0);
    const limit = Math.max(0, Math.min(500, Number(opts.limit ?? 50)));
    return { records: rows.slice(offset, offset + limit), total };
  }

  /** 某会话的工具调用（供会话分析返回）。 */
  async forSession(sessionId: string, limit = 200): Promise<BotToolCallRecord[]> {
    if (!sessionId) return [];
    const rows = (await this.loadAll()).filter((r) => r.session_id === sessionId);
    // 时间正序：监控页把工具调用混进消息时间线，越早的越靠前。
    rows.sort((a, b) => Date.parse(a.timestamp) - Date.parse(b.timestamp));
    return rows.slice(-Math.max(1, limit));
  }

  /** 工具调用统计（口径对齐 LangBot 的 tool_stats）。 */
  async stats(opts: { botId?: string; sessionId?: string; pipelineId?: string } = {}): Promise<BotToolCallStats> {
    let rows = await this.loadAll();
    if (opts.botId) rows = rows.filter((r) => r.bot_id === opts.botId);
    if (opts.sessionId) rows = rows.filter((r) => r.session_id === opts.sessionId);
    if (opts.pipelineId) rows = rows.filter((r) => r.pipeline_id === opts.pipelineId);
    const totalCalls = rows.length;
    const successCalls = rows.filter((r) => r.status === 'success').length;
    const errorCalls = rows.filter((r) => r.status === 'error').length;
    const totalDuration = rows.reduce((sum, r) => sum + (r.duration || 0), 0);
    return {
      total_calls: totalCalls,
      success_calls: successCalls,
      error_calls: errorCalls,
      total_duration_ms: totalDuration,
      average_duration_ms: totalCalls ? Math.round(totalDuration / totalCalls) : 0,
    };
  }

  /** 读全部记录：优先 PG（重启后仍在），并合并内存里 PG 还没写进去的记录。 */
  private async loadAll(): Promise<BotToolCallRecord[]> {
    const memory = [...this.byId.values()];
    if (this.pg.isEnabled) {
      try {
        const rows = await this.pg.query<Record<string, string | number | null>>(
          `SELECT id, ts, tool_name, tool_source, duration, status, bot_id, bot_name,
                  pipeline_id, pipeline_name, session_id, message_id,
                  arguments, result, error_message
           FROM ${TABLE} ORDER BY ts DESC`,
        );
        const fromPg = (rows || []).map((r) => ({
          id: String(r.id),
          timestamp: new Date(Number(r.ts)).toISOString(),
          tool_name: String(r.tool_name),
          tool_source: String(r.tool_source),
          duration: Number(r.duration) || 0,
          status: String(r.status),
          bot_id: r.bot_id ? String(r.bot_id) : '',
          bot_name: r.bot_name ? String(r.bot_name) : '',
          pipeline_id: r.pipeline_id ? String(r.pipeline_id) : '',
          pipeline_name: r.pipeline_name ? String(r.pipeline_name) : '',
          session_id: r.session_id ? String(r.session_id) : '',
          message_id: r.message_id ? String(r.message_id) : '',
          arguments: r.arguments ? String(r.arguments) : null,
          result: r.result ? String(r.result) : null,
          error_message: r.error_message ? String(r.error_message) : null,
        }));
        // PG 写失败的那条仍在内存里，补进来，避免观测数据凭空消失。
        const seen = new Set(fromPg.map((r) => r.id));
        return [...fromPg, ...memory.filter((r) => !seen.has(r.id))];
      } catch (e) {
        this.logger.warn(`读取 bot_tool_call 失败，回落内存：${(e as Error).message}`);
      }
    }
    return memory;
  }
}

/** 参数/返回值序列化：字符串原样保留，其余按 JSON 存；不可序列化的退回字符串摘要。 */
function serialize(value: unknown): string | null {
  if (value === null || value === undefined) return null;
  if (typeof value === 'string') return value;
  try {
    return JSON.stringify(value);
  } catch {
    return String(value);
  }
}
