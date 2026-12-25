import { Injectable, Logger, OnModuleInit } from '@nestjs/common';
import { PgService } from '../pg/pg.service.js';

const TABLE = 'bot_feedback';

/** 反馈类型（对齐 LangBot 的 feedback_type：1=赞 2=踩 3=取消）。 */
export const FEEDBACK_LIKE = 1;
export const FEEDBACK_DISLIKE = 2;
export const FEEDBACK_CANCEL = 3;

/** 一条反馈记录（对齐 LangBot 的 MonitoringFeedback 字段）。 */
export interface BotFeedbackRecord {
  id: string;
  /** ISO 时间串。 */
  timestamp: string;
  /** 平台侧唯一反馈 id（同一 id 重复上报按 upsert 处理）。 */
  feedback_id: string;
  /** 1=赞 2=踩。 */
  feedback_type: number;
  feedback_content?: string | null;
  inaccurate_reasons?: string[] | null;
  bot_id?: string | null;
  bot_name?: string | null;
  pipeline_id?: string | null;
  pipeline_name?: string | null;
  session_id?: string | null;
  message_id?: string | null;
  stream_id?: string | null;
  user_id?: string | null;
  platform?: string | null;
}

/** 反馈统计（对齐 LangBot 的 FeedbackStats）。 */
export interface BotFeedbackStats {
  totalFeedback: number;
  totalLikes: number;
  totalDislikes: number;
  /** 满意度（赞 / 总反馈），无反馈时为 0。 */
  satisfactionRate: number;
  byBot: Array<{ botId: string; botName: string; likes: number; dislikes: number }>;
}

/**
 * 会话反馈仓库（对齐 LangBot 的 monitoring_feedback 表 + record_feedback 服务）。
 *
 * 反馈的语义是「用户对某条机器人回复的评价」。上游是平台交互回调
 * （钉钉互动卡片的按钮回调），没有回调就没有数据——本服务只负责
 * 记录、统计与查询，绝不凭空生成反馈。
 *
 * 双写：内存 Map（进程内快查）+ PG 表（重启后仍在）。
 * PG 未启用时退化为纯内存，不影响其他机器人能力。
 */
@Injectable()
export class BotFeedbackService implements OnModuleInit {
  private readonly logger = new Logger(BotFeedbackService.name);
  /** feedback_id → 记录。 */
  private readonly byFeedbackId = new Map<string, BotFeedbackRecord>();
  private readonly maxEntries = 5000;

  constructor(private readonly pg: PgService) {}

  async onModuleInit(): Promise<void> {
    if (!this.pg.isEnabled) {
      this.logger.warn('PgService 未启用，bot_feedback 不建表，反馈仅存内存');
      return;
    }
    await this.pg.query(`
      CREATE TABLE IF NOT EXISTS ${TABLE} (
        id                TEXT PRIMARY KEY,
        ts                BIGINT NOT NULL,
        feedback_id       TEXT NOT NULL,
        feedback_type     INTEGER NOT NULL,
        feedback_content  TEXT,
        inaccurate_reasons TEXT,
        bot_id            TEXT,
        bot_name          TEXT,
        pipeline_id       TEXT,
        pipeline_name     TEXT,
        session_id        TEXT,
        message_id        TEXT,
        stream_id         TEXT,
        user_id           TEXT,
        platform          TEXT
      )
    `);
    await this.pg.query(
      `CREATE UNIQUE INDEX IF NOT EXISTS idx_bot_feedback_fid ON ${TABLE} (feedback_id)`,
    );
    await this.pg.query(
      `CREATE INDEX IF NOT EXISTS idx_bot_feedback_session ON ${TABLE} (session_id)`,
    );
  }

  /**
   * 记录一条反馈（对齐 LangBot 的 record_feedback）。
   *
   * feedback_type=3 表示「取消反馈」：删除已有记录并返回 null，
   * 与 LangBot 的取消语义一致。
   */
  async record(params: {
    feedbackId: string;
    feedbackType: number;
    feedbackContent?: string | null;
    inaccurateReasons?: string[] | null;
    botId?: string | null;
    botName?: string | null;
    pipelineId?: string | null;
    pipelineName?: string | null;
    sessionId?: string | null;
    messageId?: string | null;
    streamId?: string | null;
    userId?: string | null;
    platform?: string | null;
  }): Promise<string | null> {
    const feedbackId = String(params.feedbackId || '').trim();
    if (!feedbackId) return null;
    const type = Number(params.feedbackType);
    if (![FEEDBACK_LIKE, FEEDBACK_DISLIKE, FEEDBACK_CANCEL].includes(type)) return null;

    if (type === FEEDBACK_CANCEL) {
      this.byFeedbackId.delete(feedbackId);
      if (this.pg.isEnabled) {
        try {
          await this.pg.query(`DELETE FROM ${TABLE} WHERE feedback_id = $1`, [feedbackId]);
        } catch (e) {
          this.logger.warn(`删除 bot_feedback 失败：${(e as Error).message}`);
        }
      }
      return null;
    }

    const ts = Date.now();
    const record: BotFeedbackRecord = {
      id: `${feedbackId}`,
      timestamp: new Date(ts).toISOString(),
      feedback_id: feedbackId,
      feedback_type: type,
      feedback_content: params.feedbackContent ?? null,
      inaccurate_reasons: params.inaccurateReasons ?? null,
      bot_id: params.botId ?? null,
      bot_name: params.botName ?? null,
      pipeline_id: params.pipelineId ?? null,
      pipeline_name: params.pipelineName ?? null,
      session_id: params.sessionId ?? null,
      message_id: params.messageId ?? null,
      stream_id: params.streamId ?? null,
      user_id: params.userId ?? null,
      platform: params.platform ?? null,
    } as BotFeedbackRecord;

    // 已有记录时保留已有的归属信息（与 LangBot 的 coalesce(excluded, existing) 一致）：
    // 平台回调通常不带 bot 名称，不应把已知的归属覆盖成空。
    const prev = this.byFeedbackId.get(feedbackId);
    if (prev) {
      record.bot_id = prev.bot_id ?? record.bot_id;
      record.bot_name = prev.bot_name ?? record.bot_name;
      record.pipeline_id = prev.pipeline_id ?? record.pipeline_id;
      record.pipeline_name = prev.pipeline_name ?? record.pipeline_name;
      record.session_id = prev.session_id ?? record.session_id;
      record.message_id = prev.message_id ?? record.message_id;
      record.stream_id = prev.stream_id ?? record.stream_id;
      record.user_id = prev.user_id ?? record.user_id;
      record.platform = prev.platform ?? record.platform;
    }

    this.byFeedbackId.set(feedbackId, record);
    if (this.byFeedbackId.size > this.maxEntries) {
      const oldest = this.byFeedbackId.keys().next().value;
      if (oldest) this.byFeedbackId.delete(oldest);
    }

    if (this.pg.isEnabled) {
      try {
        await this.pg.query(
          `INSERT INTO ${TABLE}
             (id, ts, feedback_id, feedback_type, feedback_content, inaccurate_reasons,
              bot_id, bot_name, pipeline_id, pipeline_name, session_id, message_id,
              stream_id, user_id, platform)
           VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15)
           ON CONFLICT (feedback_id) DO UPDATE SET
             ts=EXCLUDED.ts,
             feedback_type=EXCLUDED.feedback_type,
             feedback_content=EXCLUDED.feedback_content,
             inaccurate_reasons=EXCLUDED.inaccurate_reasons,
             bot_id=COALESCE(EXCLUDED.bot_id, bot_feedback.bot_id),
             bot_name=COALESCE(EXCLUDED.bot_name, bot_feedback.bot_name),
             pipeline_id=COALESCE(EXCLUDED.pipeline_id, bot_feedback.pipeline_id),
             pipeline_name=COALESCE(EXCLUDED.pipeline_name, bot_feedback.pipeline_name),
             session_id=COALESCE(EXCLUDED.session_id, bot_feedback.session_id),
             message_id=COALESCE(EXCLUDED.message_id, bot_feedback.message_id),
             stream_id=COALESCE(EXCLUDED.stream_id, bot_feedback.stream_id),
             user_id=COALESCE(EXCLUDED.user_id, bot_feedback.user_id),
             platform=COALESCE(EXCLUDED.platform, bot_feedback.platform)`,
          [
            record.id, ts, record.feedback_id, record.feedback_type,
            record.feedback_content ?? null,
            record.inaccurate_reasons ? JSON.stringify(record.inaccurate_reasons) : null,
            record.bot_id ?? null, record.bot_name ?? null,
            record.pipeline_id ?? null, record.pipeline_name ?? null,
            record.session_id ?? null, record.message_id ?? null,
            record.stream_id ?? null, record.user_id ?? null, record.platform ?? null,
          ],
        );
      } catch (e) {
        this.logger.warn(`写入 bot_feedback 失败（内存已记）：${(e as Error).message}`);
      }
    }
    return record.id;
  }

  /** 反馈列表（对齐 LangBot GET /monitoring/feedback）。 */
  async list(opts: {
    botId?: string;
    sessionId?: string;
    limit?: number;
    offset?: number;
  } = {}): Promise<{ records: BotFeedbackRecord[]; total: number }> {
    let rows = await this.loadAll();
    if (opts.botId) rows = rows.filter((r) => r.bot_id === opts.botId);
    if (opts.sessionId) rows = rows.filter((r) => r.session_id === opts.sessionId);
    rows.sort((a, b) => Date.parse(b.timestamp) - Date.parse(a.timestamp));
    const total = rows.length;
    const offset = Math.max(0, Number(opts.offset) || 0);
    const limit = Math.max(0, Math.min(500, Number(opts.limit ?? 50)));
    return { records: rows.slice(offset, offset + limit), total };
  }

  /** 某会话的反馈（供会话分析返回）。 */
  async forSession(sessionId: string): Promise<BotFeedbackRecord[]> {
    if (!sessionId) return [];
    const rows = await this.loadAll();
    return rows
      .filter((r) => r.session_id === sessionId)
      .sort((a, b) => Date.parse(a.timestamp) - Date.parse(b.timestamp));
  }

  /** 反馈统计（对齐 LangBot GET /monitoring/feedback/stats）。 */
  async stats(opts: { botId?: string } = {}): Promise<BotFeedbackStats> {
    let rows = await this.loadAll();
    if (opts.botId) rows = rows.filter((r) => r.bot_id === opts.botId);
    const totalLikes = rows.filter((r) => r.feedback_type === FEEDBACK_LIKE).length;
    const totalDislikes = rows.filter((r) => r.feedback_type === FEEDBACK_DISLIKE).length;
    const totalFeedback = totalLikes + totalDislikes;
    const byBotMap = new Map<string, { botId: string; botName: string; likes: number; dislikes: number }>();
    for (const r of rows) {
      const key = r.bot_id || '';
      if (!key) continue;
      const cur = byBotMap.get(key) || { botId: key, botName: r.bot_name || '', likes: 0, dislikes: 0 };
      if (!cur.botName && r.bot_name) cur.botName = r.bot_name;
      if (r.feedback_type === FEEDBACK_LIKE) cur.likes += 1;
      else cur.dislikes += 1;
      byBotMap.set(key, cur);
    }
    return {
      totalFeedback,
      totalLikes,
      totalDislikes,
      satisfactionRate: totalFeedback ? totalLikes / totalFeedback : 0,
      byBot: [...byBotMap.values()],
    };
  }

  /** 读全部记录：优先 PG（重启后仍在），失败回落到内存。 */
  private async loadAll(): Promise<BotFeedbackRecord[]> {
    if (this.pg.isEnabled) {
      try {
        const rows = await this.pg.query<Record<string, string | number | null>>(
          `SELECT id, ts, feedback_id, feedback_type, feedback_content, inaccurate_reasons,
                  bot_id, bot_name, pipeline_id, pipeline_name, session_id, message_id,
                  stream_id, user_id, platform
           FROM ${TABLE} ORDER BY ts DESC`,
        );
        return (rows || []).map((r) => ({
          id: String(r.id),
          timestamp: new Date(Number(r.ts)).toISOString(),
          feedback_id: String(r.feedback_id),
          feedback_type: Number(r.feedback_type),
          feedback_content: r.feedback_content ? String(r.feedback_content) : null,
          inaccurate_reasons: r.inaccurate_reasons
            ? safeParseReasons(String(r.inaccurate_reasons))
            : null,
          bot_id: r.bot_id ? String(r.bot_id) : null,
          bot_name: r.bot_name ? String(r.bot_name) : null,
          pipeline_id: r.pipeline_id ? String(r.pipeline_id) : null,
          pipeline_name: r.pipeline_name ? String(r.pipeline_name) : null,
          session_id: r.session_id ? String(r.session_id) : null,
          message_id: r.message_id ? String(r.message_id) : null,
          stream_id: r.stream_id ? String(r.stream_id) : null,
          user_id: r.user_id ? String(r.user_id) : null,
          platform: r.platform ? String(r.platform) : null,
        }));
      } catch (e) {
        this.logger.warn(`读取 bot_feedback 失败，回落内存：${(e as Error).message}`);
      }
    }
    return [...this.byFeedbackId.values()];
  }
}

/** 解析 inaccurate_reasons（JSON 数组），坏数据按 null 处理，不影响整条记录。 */
function safeParseReasons(raw: string): string[] | null {
  try {
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed.map(String) : null;
  } catch {
    return null;
  }
}
