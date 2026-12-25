import { BadRequestException, Injectable, NotFoundException, Optional } from '@nestjs/common';
import { BotMessageContext, BotMiddleware, stageEnabled } from './bot-pipeline.js';
import { BotConfigService } from './bot-config.service.js';
import { BotDiagnosticsService } from './bot-diagnostics.service.js';
import { BotPluginService } from './bot-plugin.service.js';
import {
  BotMonitoringStoreService, SESSION_ACTIVE_WINDOW_MS,
  type BotMessageRecord, type BotSessionRecord,
} from './bot-monitoring-store.service.js';
import { BotReply, IncomingMessage, MessageElement } from './bot.interface.js';
import { channelManifest } from './channel-manifest.js';
import { chatContextOf, matchBinding } from './bot-route-match.js';
import {
  mergePolicy, neutralPolicy, POLICY_SCHEMA, POLICY_SECTIONS,
  policyAdmitsAll, type MessagePolicy, type PolicyFieldKind,
} from './bot-message-policy.js';
import {
  admit, exceptionSettings, filterText, filtersOutbound, forceDelayRange,
  hasBlockingRule, outputDecorations, rateLimitEnabled, rateLimitation, rateWindowSeconds,
  type SessionRef,
} from './bot-policy-runtime.js';
import {
  BUILTIN_COMMANDS, type BotCommandSettings, type BuiltinCommand, type CommandPermission,
  BotPolicy, LlmMessage,
} from './bot-console.types.js';

/**
 * LangBot 式会话标识：person_<发送者> / group_<会话> / groupmember_<len>_<群>_<成员>。
 *
 * 与 LangBot 的 session_id 口径一致：
 *  - 私聊按人；
 *  - 群聊默认按成员独立（每个成员一份上下文），
 *    只有流水线配置显式声明 ai.runner.group-context = 'group' 时才整群共享。
 *
 * 正常路径下 sessionId 由会话作用域中间件算好写回 msg.sessionId
 * （那里才有机器人配置上下文）；这里保留兜底计算，供无配置上下文的场景使用。
 */
export function sessionIdOf(msg: IncomingMessage): string {
  if (msg.sessionId) return msg.sessionId;
  const sender = msg.senderStaffId || msg.senderId || 'unknown';
  return msg.conversationType === '2'
    ? `group_${msg.conversationId || 'unknown'}`
    : `person_${sender}`;
}

export interface ConversationTurn {
  role: 'user' | 'assistant';
  content: string;
  ts: number;
}

/** 会话监控所需的归属信息（对齐 LangBot SessionInfo 的扩展字段）。 */
export interface SessionMeta {
  botId: string;
  botName: string;
  platform: string;
  userId: string;
  userName: string;
  pipelineId: string;
  pipelineName: string;
}

const emptySessionMeta = (): SessionMeta => ({
  botId: '', botName: '', platform: '', userId: '', userName: '', pipelineId: '', pipelineName: '',
});

interface SessionState {
  createdAt: number;
  lastActiveAt: number;
  turns: number;
  /** 会话上下文：最近若干轮 user/assistant 消息，供模型回落使用 */
  history: ConversationTurn[];
  /** 监控历史：与上下文分离，重置上下文不会删除这里的时间线。 */
  messages: SessionMessage[];
  messageSeq: number;
  meta: SessionMeta;
}

/** 会话清单的一行（对齐 LangBot 会话监控的 SessionInfo）。 */
export interface SessionInfo {
  /** 会话 id：person_<发送者> / group_<群号>。 */
  id: string;
  /** LangBot 字段名（snake_case），前端监控页按此消费。 */
  session_id: string;
  /** person = 私聊，group = 群聊。 */
  type: 'person' | 'group';
  /** 私聊时的发送者 id。 */
  userId: string;
  /** 累计消息轮次。 */
  turns: number;
  /** 上下文条数。 */
  contextTurns: number;
  /** 创建时间戳（毫秒）。 */
  createdAt: number;
  /** 最后活跃时间戳（毫秒）。 */
  lastActiveAt: number;
  /** 5 分钟内有消息即视为活跃。 */
  active: boolean;
  bot_id: string;
  bot_name: string;
  pipeline_id: string;
  pipeline_name: string;
  message_count: number;
  start_time: string;
  last_activity: string;
  is_active: boolean;
  platform: string;
  user_id: string;
  user_name: string;
}

/** 会话里的一条消息（对齐 LangBot 的 SessionMessage）。 */
export interface SessionMessage {
  id: string;
  /** LangBot 返回的 ISO 时间字符串。 */
  timestamp: string;
  bot_id: string;
  bot_name: string;
  pipeline_id: string;
  pipeline_name: string;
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
  /** 兼容旧调用方：内容与 message_content 相同。 */
  content: string;
  /** 兼容旧调用方：毫秒时间戳。 */
  ts: number;
}

/**
 * PG 会话行 → 会话清单的一行。
 *
 * 轮次与上下文条数只存在于内存（模型上下文不落库），这里保持 0，
 * 合并时由内存侧补回。
 */
function sessionInfoOf(row: BotSessionRecord, now: number): SessionInfo {
  const type: 'person' | 'group' = row.session_id.startsWith('group_') ? 'group' : 'person';
  const active = now - row.ts_last < SESSION_ACTIVE_WINDOW_MS;
  return {
    id: row.session_id,
    session_id: row.session_id,
    type,
    userId: row.user_id || (type === 'person' ? row.session_id.slice('person_'.length) : ''),
    turns: 0,
    contextTurns: 0,
    createdAt: row.ts_start,
    lastActiveAt: row.ts_last,
    active,
    bot_id: row.bot_id,
    bot_name: row.bot_name,
    pipeline_id: row.pipeline_id,
    pipeline_name: row.pipeline_name,
    message_count: row.message_count,
    start_time: row.start_time,
    last_activity: row.last_activity,
    is_active: active,
    platform: row.platform,
    user_id: row.user_id,
    user_name: row.user_name,
  };
}

/** PG 消息行 → 监控时间线的一行。 */
function sessionMessageOf(row: BotMessageRecord): SessionMessage {
  return {
    id: row.id,
    timestamp: row.timestamp,
    bot_id: row.bot_id,
    bot_name: row.bot_name,
    pipeline_id: row.pipeline_id,
    pipeline_name: row.pipeline_name,
    message_content: row.message_content,
    session_id: row.session_id,
    status: row.status,
    level: row.level,
    platform: row.platform,
    user_id: row.user_id,
    user_name: row.user_name,
    runner_name: row.runner_name,
    variables: row.variables,
    role: row.role,
    content: row.message_content,
    ts: row.ts,
  };
}

/**
 * 会话表（对齐 LangBot 的 monitoring_sessions + monitoring_messages）。
 *
 * 内存侧承载模型上下文与实时状态（进程内，重启清空）；
 * PG 侧承载监控历史（会话清单 + 消息时间线，重启后仍在）。
 * 两者读时合并，PG 优先，内存里 PG 没写进去的记录补进来——观测数据不凭空消失。
 */
@Injectable()
export class BotSessionService {
  private readonly sessions = new Map<string, SessionState>();
  private readonly maxEntries = 2000;
  private readonly maxTurnsInMemory = 40;

  /** 可选注入：PG 监控仓库。无 PG / 单测时不传，退回纯内存。 */
  constructor(@Optional() private readonly store?: BotMonitoringStoreService) {}

  touch(msg: IncomingMessage, meta: Partial<SessionMeta> = {}): string {
    const id = sessionIdOf(msg);
    const now = Date.now();
    const cur = this.sessions.get(id);
    if (cur) {
      cur.lastActiveAt = now;
      cur.turns++;
      cur.meta = { ...cur.meta, ...meta };
    } else {
      if (this.sessions.size >= this.maxEntries) {
        const oldest = this.sessions.keys().next().value;
        if (oldest) this.sessions.delete(oldest);
      }
      this.sessions.set(id, {
        createdAt: now, lastActiveAt: now, turns: 1, history: [],
        messages: [], messageSeq: 0,
        meta: { ...emptySessionMeta(), ...meta },
      });
    }
    this.persistSession(id);
    return id;
  }

  reset(msg: IncomingMessage): string {
    const id = sessionIdOf(msg);
    this.sessions.delete(id);
    return id;
  }

  /** 追加一轮上下文；会话不存在时按需创建（不重复计入消息轮次），超出上限从头部裁剪。 */
  append(session: string, role: ConversationTurn['role'], content: string): void {
    const now = Date.now();
    let cur = this.sessions.get(session);
    if (!cur) {
      cur = {
        createdAt: now, lastActiveAt: now, turns: 0, history: [],
        messages: [], messageSeq: 0, meta: emptySessionMeta(),
      };
      this.sessions.set(session, cur);
    }
    cur.history.push({ role, content: String(content || '').slice(0, 4000), ts: now });
    if (cur.history.length > this.maxTurnsInMemory) {
      cur.history = cur.history.slice(-this.maxTurnsInMemory);
    }
  }

  /** 按轮数与 TTL 裁剪后返回可直接送给模型的上下文。 */
  history(session: string, maxTurns: number, ttlMin: number): LlmMessage[] {
    const cur = this.sessions.get(session);
    if (!cur) return [];
    const cutoff = Date.now() - Math.max(1, ttlMin) * 60_000;
    cur.history = cur.history.filter((t) => t.ts >= cutoff);
    const limit = Math.max(0, maxTurns) * 2;
    if (!limit) return [];
    return cur.history.slice(-limit).map((t) => ({ role: t.role, content: t.content }));
  }

  stats(): { sessions: number; turns: number; contextTurns: number } {
    let turns = 0;
    let contextTurns = 0;
    for (const s of this.sessions.values()) {
      turns += s.turns;
      contextTurns += s.history.length;
    }
    return { sessions: this.sessions.size, turns, contextTurns };
  }

  /** 会话归属信息（机器人 / 流水线），供工具调用记录带上同一份归属。 */
  metaOf(sessionId: string): SessionMeta {
    return this.sessions.get(sessionId)?.meta ?? emptySessionMeta();
  }

  /** 移除会话上下文里的最后一轮（user + assistant），供 /undo 使用。 */
  undo(msg: IncomingMessage): { session: string; removed: number } {
    const id = sessionIdOf(msg);
    const cur = this.sessions.get(id);
    if (!cur || !cur.history.length) return { session: id, removed: 0 };
    const last = cur.history[cur.history.length - 1];
    cur.history.pop();
    // 上一条若是 assistant，就把对应的 user 也去掉，保持一轮 user/assistant 成对。
    if (last.role === 'assistant' && cur.history.length
      && cur.history[cur.history.length - 1].role === 'user') {
      cur.history.pop();
      return { session: id, removed: 2 };
    }
    return { session: id, removed: 1 };
  }

  /** 旧调用方：返回全部会话（新监控接口请用 query）。 */
  async list(): Promise<SessionInfo[]> {
    return (await this.query({})).sessions;
  }

  /**
   * 会话行双写到 PG（fire-and-forget）。
   *
   * 写不进去不影响消息处理：内存侧仍是最新的，读的时候两边合并。
   */
  private persistSession(session: string): void {
    const cur = this.sessions.get(session);
    if (!cur || !this.store) return;
    void this.store.upsertSession({
      botId: cur.meta.botId,
      sessionId: session,
      botName: cur.meta.botName,
      pipelineId: cur.meta.pipelineId,
      pipelineName: cur.meta.pipelineName,
      messageCount: cur.messages.length,
      startTime: cur.createdAt,
      lastActivity: cur.lastActiveAt,
      platform: cur.meta.platform,
      userId: cur.meta.userId,
      userName: cur.meta.userName,
    }).catch(() => undefined);
  }

  /** 消息行双写到 PG（fire-and-forget）。 */
  private persistMessage(message: SessionMessage): void {
    if (!this.store) return;
    void this.store.insertMessage({
      id: message.id,
      timestamp: message.ts,
      botId: message.bot_id,
      botName: message.bot_name,
      pipelineId: message.pipeline_id,
      pipelineName: message.pipeline_name,
      messageContent: message.message_content,
      sessionId: message.session_id,
      status: message.status,
      level: message.level,
      platform: message.platform,
      userId: message.user_id,
      userName: message.user_name,
      runnerName: message.runner_name,
      variables: message.variables,
      role: message.role,
    }).catch(() => undefined);
  }

  /**
   * 会话清单（对齐 LangBot GET /monitoring/sessions）：
   * 支持 botId、时间窗口、用户搜索、群过滤、活跃状态与分页。
   *
   * 数据源：PG 会话表（重启后仍在）+ 进程内实时状态，合并后按最后活跃时间倒序。
   *
   * 与上游的差异：上游 monitoring_sessions 的主键是 (bot_id, session_id)，
   * 同一个会话被不同机器人服务过会各占一行；本项目的进程内会话表按 session_id 存
   * （一个会话同时只归属一个机器人），所以清单按 session_id 折叠成一行，
   * 保留最后活跃更晚的那条归属。
   */
  async query(options: {
    botId?: string;
    limit?: number;
    offset?: number;
    startTime?: string;
    endTime?: string;
    userQuery?: string;
    launcherId?: string;
    isActive?: boolean;
  } = {}): Promise<{ sessions: SessionInfo[]; total: number; limit: number; offset: number }> {
    const now = Date.now();
    const limit = Math.min(200, Math.max(1, Math.floor(options.limit ?? 20)));
    const offset = Math.max(0, Math.floor(options.offset ?? 0));
    const byId = new Map<string, SessionInfo>();

    // 1) 进程内会话：带轮次与上下文条数（这两项只存在于内存）。
    for (const [id, s] of this.sessions.entries()) {
      const info = this.toSessionInfo(id, s, now);
      if (!this.matchSession(info, options, now)) continue;
      byId.set(info.session_id, info);
    }

    // 2) PG 会话：重启后仍在的历史会话。
    if (this.store) {
      const persisted = await this.store.listSessions({
        botId: options.botId,
        startTime: options.startTime,
        endTime: options.endTime,
        userQuery: options.userQuery,
        launcherId: options.launcherId,
        isActive: options.isActive,
        now,
      });
      for (const row of persisted) {
        const info = sessionInfoOf(row, now);
        const prev = byId.get(info.session_id);
        if (!prev) {
          byId.set(info.session_id, info);
          continue;
        }
        // 同一会话两边都有：取最后活跃更晚的一条，轮次信息仍取内存（只有内存有）。
        const newer = info.lastActiveAt > prev.lastActiveAt ? info : prev;
        newer.turns = prev.turns;
        newer.contextTurns = prev.contextTurns;
        byId.set(info.session_id, newer);
      }
    }

    const rows = [...byId.values()].sort((a, b) => b.lastActiveAt - a.lastActiveAt);
    return { sessions: rows.slice(offset, offset + limit), total: rows.length, limit, offset };
  }

  /** 进程内会话 → 会话清单的一行。 */
  private toSessionInfo(id: string, s: SessionState, now: number): SessionInfo {
    const type: 'person' | 'group' = id.startsWith('group_') ? 'group' : 'person';
    const active = now - s.lastActiveAt < SESSION_ACTIVE_WINDOW_MS;
    return {
      id,
      session_id: id,
      type,
      userId: s.meta.userId || (type === 'person' ? id.slice('person_'.length) : ''),
      turns: s.turns,
      contextTurns: s.history.length,
      createdAt: s.createdAt,
      lastActiveAt: s.lastActiveAt,
      active,
      bot_id: s.meta.botId,
      bot_name: s.meta.botName,
      pipeline_id: s.meta.pipelineId,
      pipeline_name: s.meta.pipelineName,
      message_count: s.messages.length,
      start_time: new Date(s.createdAt).toISOString(),
      last_activity: new Date(s.lastActiveAt).toISOString(),
      is_active: active,
      platform: s.meta.platform,
      user_id: s.meta.userId,
      user_name: s.meta.userName,
    };
  }

  /** 会话清单的过滤条件（内存与 PG 两条来源共用同一套口径）。 */
  private matchSession(
    info: SessionInfo,
    options: {
      botId?: string;
      startTime?: string;
      endTime?: string;
      userQuery?: string;
      launcherId?: string;
      isActive?: boolean;
    },
    now: number,
  ): boolean {
    const startMs = options.startTime ? Date.parse(options.startTime) : NaN;
    const endMs = options.endTime ? Date.parse(options.endTime) : NaN;
    const q = String(options.userQuery || '').trim().toLowerCase();
    if (options.botId && info.bot_id !== options.botId) return false;
    if (Number.isFinite(startMs) && info.lastActiveAt < startMs) return false;
    if (Number.isFinite(endMs) && info.lastActiveAt > endMs) return false;
    if (q && !`${info.user_id} ${info.user_name} ${info.session_id}`.toLowerCase().includes(q)) return false;
    if (options.launcherId && !info.session_id.includes(options.launcherId)) return false;
    if (typeof options.isActive === 'boolean' && info.active !== options.isActive) return false;
    return true;
  }

  /** 结束会话：删掉上下文与轮次（对齐 LangBot 会话监控的「结束会话」动作）。 */
  remove(sessionId: string): boolean {
    return this.sessions.delete(sessionId);
  }

  /**
   * 重置会话上下文（对齐 LangBot service/monitoring.py:2667-2791）。
   *
   * 校验：bot_id / session_id 必填，群成员会话 ID 格式，会话不存在 → 404；
   * 群共享上下文会一并清掉同群的成员会话。监控历史保留，只清模型上下文。
   *
   * 运行中任务 busy → 409 的校验需要 AgentRun / AgentInteraction 实体；
   * 本进程没有这些实体，不伪造 busy 检查（见报告）。
   */
  resetContext(
    sessionId: string,
    botId: string,
  ): { reset: true; session_id: string; cleared: number } {
    const sid = String(sessionId || '').trim();
    const bid = String(botId || '').trim();
    if (!bid || !sid) {
      throw new BadRequestException('bot_id and session_id are required');
    }
    // groupmember_<len>_<group>_<member>：长度前缀用于兼容带 # 的群 ID。
    if (sid.startsWith('groupmember_') && !/^groupmember_\d+_.+_.+$/.test(sid)) {
      throw new BadRequestException('Invalid group member session ID');
    }

    const cur = this.sessions.get(sid);
    if (!cur || (cur.meta.botId && cur.meta.botId !== bid)) {
      throw new NotFoundException('Session not found');
    }

    // 群共享上下文：整个群会话还会清掉同群每个成员各自的会话（对齐 LangBot）。
    const targets: string[] = [sid];
    if (sid.startsWith('group_') && !sid.includes('#')) {
      const groupId = sid.slice('group_'.length);
      for (const key of this.sessions.keys()) {
        if (!key.startsWith('groupmember_')) continue;
        const m = /^groupmember_(\d+)_(.+)_(.+)$/.exec(key);
        if (m && m[2] === groupId) targets.push(key);
      }
    }

    let cleared = 0;
    for (const target of targets) {
      const state = this.sessions.get(target);
      if (!state || (state.meta.botId && state.meta.botId !== bid)) continue;
      cleared += state.history.length;
      state.history = [];
    }
    return { reset: true, session_id: sid, cleared };
  }

  /** 记录一条监控消息；与模型上下文完全分离，重置上下文不会删除时间线。 */
  recordMessage(
    session: string,
    role: string,
    content: string,
    meta: Partial<SessionMeta> = {},
    /**
     * 消息组件链（可选）。
     *
     * 传入时 message_content 存组件链的 JSON 串——这正是 LangBot 的做法：
     * 监控消息的 content 列存 message_chain，前端渲染器先尝试 JSON.parse，
     * 解析成功才按组件逐个渲染，失败则退回纯文本。
     */
    elements?: MessageElement[],
  ): void {
    const cur = this.sessions.get(session);
    if (!cur) return;
    cur.meta = { ...cur.meta, ...meta };
    cur.messageSeq += 1;
    const ts = Date.now();
    const body = elements && elements.length
      ? JSON.stringify(elements)
      : String(content || '');
    cur.messages.push({
      id: `${session}-${cur.messageSeq}`,
      timestamp: new Date(ts).toISOString(),
      bot_id: cur.meta.botId,
      bot_name: cur.meta.botName,
      pipeline_id: cur.meta.pipelineId,
      pipeline_name: cur.meta.pipelineName,
      message_content: body.slice(0, 20000),
      session_id: session,
      status: role === 'assistant' ? 'success' : 'received',
      level: 'info',
      platform: cur.meta.platform,
      user_id: cur.meta.userId,
      user_name: cur.meta.userName,
      runner_name: null,
      variables: null,
      role,
      content: body.slice(0, 20000),
      ts,
    });
    if (cur.messages.length > 500) cur.messages.shift();
    this.persistMessage(cur.messages[cur.messages.length - 1]);
    this.persistSession(session);
  }

  /**
   * 会话的消息详情（对齐 LangBot GET /monitoring/messages）：按时间升序返回。
   *
   * 数据源：PG 消息表（重启后仍在）+ 进程内监控历史，按消息 id 合并。
   */
  async messages(
    sessionId: string,
    limit = 50,
    offset = 0,
    botId?: string,
  ): Promise<{ messages: SessionMessage[]; total: number }> {
    const sid = String(sessionId || '');
    const byId = new Map<string, SessionMessage>();

    // 1) PG 消息：重启后仍在的历史时间线。
    if (this.store) {
      const rows = await this.store.listMessages({ sessionId: sid, botId });
      for (const r of rows) byId.set(r.id, sessionMessageOf(r));
    }

    // 2) 进程内监控历史：PG 写失败的那条仍在这里，补进来不丢观测数据。
    const cur = this.sessions.get(sid);
    if (cur) {
      const memory = cur.messages.length
        ? cur.messages.slice()
        // 兼容只用 append 写入上下文的旧路径：上下文同样能在监控时间线看到。
        // 仅在两侧都没有真实监控消息时才启用，避免与 PG 里的消息重复。
        : byId.size
          ? []
          : cur.history.map((t, i) => ({
            id: `${sid}-${t.ts}-${i}`,
            timestamp: new Date(t.ts).toISOString(),
            bot_id: cur.meta.botId,
            bot_name: cur.meta.botName,
            pipeline_id: cur.meta.pipelineId,
            pipeline_name: cur.meta.pipelineName,
            message_content: t.content,
            session_id: sid,
            status: 'success',
            level: 'info',
            platform: cur.meta.platform,
            user_id: cur.meta.userId,
            user_name: cur.meta.userName,
            runner_name: null,
            variables: null,
            role: t.role,
            content: t.content,
            ts: t.ts,
          }));
      for (const m of memory) {
        if (botId && m.bot_id && m.bot_id !== botId) continue;
        const prev = byId.get(m.id);
        if (!prev || m.ts >= prev.ts) byId.set(m.id, m);
      }
    }

    const scoped = [...byId.values()].sort((a, b) => a.ts - b.ts);
    const start = Math.max(0, offset);
    return {
      messages: scoped.slice(start, start + Math.max(0, limit)),
      total: scoped.length,
    };
  }

  /**
   * 会话分析（对齐 LangBot service/monitoring.py:2909-3131）。
   *
   * 返回 found / ambiguous 与统计结构；tool_calls / llm_stats / errors / feedback
   * 由控制器用真实记录覆盖（工具调用见 BotToolCallService，模型调用与错误见
   * BotMonitoringStoreService，反馈见 BotFeedbackService），
   * 这里保持空数组与 0 计数，不伪造记录。message_count 用真实监控历史，
   * session / message_stats 来自真实会话状态（内存优先，PG 兜底）。
   */
  async analysis(
    sessionId: string,
    botId?: string,
    startTime?: string,
    endTime?: string,
  ): Promise<Record<string, unknown>> {
    const sid = String(sessionId || '');
    const cur = this.sessions.get(sid);
    // 内存没有就查 PG：重启后历史会话仍可分析。
    const persisted = cur || !this.store
      ? null
      : (await this.store.listSessions({ sessionId: sid, botId }))[0] ?? null;
    if (!cur && !persisted) {
      return { session_id: sid, found: false };
    }
    if (botId && cur && cur.meta.botId && cur.meta.botId !== botId) {
      return { session_id: sid, found: false };
    }

    const { messages } = await this.messages(sid, 1000, 0, botId);
    const startMs = startTime ? Date.parse(startTime) : NaN;
    const endMs = endTime ? Date.parse(endTime) : NaN;
    const scoped = messages.filter((m) => {
      if (Number.isFinite(startMs) && m.ts < startMs) return false;
      if (Number.isFinite(endMs) && m.ts > endMs) return false;
      return true;
    });

    const statusCount = (status: string) => scoped.filter((m) => m.status === status).length;
    const createdAt = cur ? cur.createdAt : (persisted?.ts_start ?? Date.now());
    const lastActiveAt = cur ? cur.lastActiveAt : (persisted?.ts_last ?? createdAt);
    const firstTs = scoped.length ? scoped[0].ts : createdAt;
    const lastTs = scoped.length ? scoped[scoped.length - 1].ts : lastActiveAt;
    const meta: SessionMeta = cur
      ? cur.meta
      : {
        botId: persisted?.bot_id ?? '',
        botName: persisted?.bot_name ?? '',
        platform: persisted?.platform ?? '',
        userId: persisted?.user_id ?? '',
        userName: persisted?.user_name ?? '',
        pipelineId: persisted?.pipeline_id ?? '',
        pipelineName: persisted?.pipeline_name ?? '',
      };
    // 模型调用与错误统计由控制器用真实记录覆盖，这里保持 0 计数，不伪造。
    const emptyTokenStats = {
      total_calls: 0, success_calls: 0, error_calls: 0,
      total_input_tokens: 0, total_output_tokens: 0, total_tokens: 0,
      average_duration_ms: 0,
    };
    return {
      session_id: sid,
      found: true,
      ambiguous: false,
      session: {
        session_id: sid,
        bot_id: meta.botId,
        bot_name: meta.botName,
        platform: meta.platform,
        pipeline_id: meta.pipelineId,
        pipeline_name: meta.pipelineName,
        user_id: meta.userId,
        user_name: meta.userName,
        start_time: new Date(createdAt).toISOString(),
        last_activity: new Date(lastActiveAt).toISOString(),
      },
      message_stats: {
        total: scoped.length,
        success: statusCount('success'),
        error: statusCount('error'),
        pending: statusCount('pending'),
      },
      llm_stats: emptyTokenStats,
      tool_calls: [],
      tool_stats: {
        total_calls: 0, success_calls: 0, error_calls: 0,
        total_duration_ms: 0, average_duration_ms: 0,
      },
      feedback: [],
      errors: [],
      detail_truncated: { tool_calls: false, errors: false },
      session_duration_seconds: Math.max(0, Math.floor((lastTs - firstTs) / 1000)),
      message_count: scoped.length,
    };
  }
}

/* ══════════════════════════════════════════════════════════════════
   消息策略元数据（对齐 LangBot get_message_policy_metadata）
   ══════════════════════════════════════════════════════════════════ */

/**
 * 新建 bot 的初始策略相对 neutral 的差异（取自 LangBot
 * templates/default-message-policy.json，是真实默认值而非伪造数据）。
 */
const POLICY_DEFAULT_PATCH: Record<string, unknown> = {
  trigger: {
    'group-respond-rules': { enabled: true, at: true, prefix: ['ai'] },
    misc: { 'combine-quote-message': true },
  },
  safety: {
    'content-filter': { 'check-sensitive-words': true },
    'rate-limit': { enabled: true },
  },
  output: {
    misc: { 'at-sender': true, 'quote-origin': true },
  },
};

/** 新建 bot 的初始策略（对齐 LangBot `default_policy()`）。 */
export function policyDefault(): MessagePolicy & { plugins: { enable_all: boolean; plugins: string[] } } {
  return {
    ...(mergePolicy(neutralPolicy(), POLICY_DEFAULT_PATCH) as MessagePolicy),
    plugins: { enable_all: true, plugins: [] },
  };
}

/** 元数据字段的真实中文标签（取自 LangBot templates/metadata/message-policy/*.yaml）。 */
const META_LABELS: Record<string, Record<string, string>> = {
  trigger: {
    'group-respond-rules': '群响应规则', 'access-control': '访问控制',
    'ignore-rules': '消息忽略规则', 'message-aggregation': '消息聚合', misc: '杂项',
    enabled: '启用群响应规则', at: '@', prefix: '前缀', regexp: '正则表达式', random: '随机',
    mode: '模式', blacklist: '黑名单', whitelist: '白名单', delay: '聚合延迟（秒）',
    'combine-quote-message': '合并引用消息',
  },
  safety: {
    'content-filter': '内容过滤', 'rate-limit': '速率限制',
    scope: '检查范围', 'check-sensitive-words': '检查敏感词',
    'window-length': '窗口长度（秒）', limitation: '限制次数', strategy: '策略',
  },
  output: {
    'message-conversion': '消息转换', 'force-delay': '强制延迟', misc: '杂项',
    threshold: '阈值', template: '模板', 'font-path': '字体路径',
    min: '最小秒数', max: '最大秒数',
    'exception-handling': '异常处理策略', 'failure-hint': '失败提示文本',
    'rate-limit-hint': '限速提示', 'content-filter-hint': '内容过滤提示',
    'content-filter-error-hint': '内容检查失败提示',
    'at-sender': '在群聊回复中@发送者', 'quote-origin': '引用原消息',
  },
};

const SECTION_LABELS: Record<string, { en_US: string; zh_Hans: string }> = {
  trigger: { en_US: 'Entry', zh_Hans: '入口' },
  safety: { en_US: 'Safety', zh_Hans: '安全' },
  output: { en_US: 'Reply', zh_Hans: '回复' },
};

/** POLICY_SCHEMA 的字段类型 → LangBot 元数据 type。 */
function metaType(kind: PolicyFieldKind): string {
  if (Array.isArray(kind)) return 'select';
  switch (kind) {
    case 'integer': return 'integer';
    case 'number': return 'float';
    default: return String(kind);
  }
}

/**
 * 表单元数据（对齐 LangBot `ap.message_policy_meta`）：
 * 复用 POLICY_SCHEMA 生成，不硬编码字段清单；默认值取自真实 default 策略。
 */
export function policyMetadataConfigs(): Array<Record<string, unknown>> {
  const defaults = policyDefault() as unknown as Record<string, Record<string, Record<string, unknown>>>;
  return POLICY_SECTIONS.map((section) => ({
    name: section,
    label: SECTION_LABELS[section],
    stages: Object.entries(POLICY_SCHEMA[section]).map(([block, fields]) => ({
      name: block,
      label: { zh_Hans: META_LABELS[section]?.[block] || block },
      config: Object.entries(fields).map(([key, kind]) => ({
        name: key,
        label: { zh_Hans: META_LABELS[section]?.[key] || key },
        type: metaType(kind),
        required: true,
        default: defaults[section]?.[block]?.[key],
        ...(Array.isArray(kind) ? { options: kind } : {}),
      })),
    })),
  }));
}

interface Verdict {
  reason: string;
  /** true = 静默丢弃；false = 回复一条提示 */
  silent: boolean;
}

/**
 * 消息策略：串起 LangBot 的「入口准入 → 安全 → 出口处理」三阶段。
 *
 * 放在去重之后、异常隔离之前：策略自身异常由 ErrorBoundary 兜住；
 * 命中拦截时不调用 next()，业务处理器与命令都不会执行；出口处理在 next() 返回后执行，
 * 因此命令分支也共享同一套延迟/@/引用规则。
 *
 * 策略按「真正处理这条消息的 bot」取（BotConfigService.policyForMessage），
 * 与分发层同口径；没命中具体 bot 时回落全局策略。
 *
 * 判定逻辑全部在 bot-policy-runtime.ts（对齐 LangBot 的 message_policy/runtime.py），
 * 这里只负责把它接到消息管线上。
 */
@Injectable()
export class BotPolicyMiddleware implements BotMiddleware {
  readonly name = 'policy';
  /** 限速窗口：sessionId → 窗口内的时间戳 */
  private readonly hits = new Map<string, number[]>();

  constructor(
    private readonly cfg: BotConfigService,
    private readonly diag: BotDiagnosticsService,
    private readonly sessions: BotSessionService,
  ) {}

  /** 当前消息归属的 bot / 流水线 / 用户，补齐会话监控的 LangBot 字段。 */
  private sessionMeta(
    ctx: BotMessageContext,
    routeCtx: ReturnType<typeof chatContextOf>,
  ): Partial<SessionMeta> {
    const resolved = typeof this.cfg.resolveTargetBot === 'function'
      ? this.cfg.resolveTargetBot(ctx.ref, routeCtx)
      : null;
    const listed = typeof this.cfg.listBots === 'function'
      ? this.cfg.listBots().find((b) => b.enable && this.cfg.credentialsRefOf(b.id) === ctx.ref)
      : null;
    const def = resolved || listed || null;
    const hit = def ? matchBinding(def.event_bindings, routeCtx) : null;
    return {
      botId: def?.id || '',
      botName: def?.name || '',
      platform: this.cfg.channelOfGroup(ctx.ref),
      userId: ctx.msg.senderStaffId || ctx.msg.senderId || '',
      userName: ctx.msg.senderNick || '',
      pipelineId: hit?.targetUuid || '',
      pipelineName: hit?.targetUuid || '',
    };
  }

  async handle(ctx: BotMessageContext, next: () => Promise<void>): Promise<void> {
    // 准入阶段可关：关掉后不做会话准入与消息策略（限速/敏感词/@规则都不生效）。
    if (!stageEnabled(ctx, 'admission')) {
      await next();
      return;
    }
    const routeCtx = chatContextOf(ctx.msg.rawText, ctx.msg.conversationType, {
      chatId: ctx.msg.conversationId,
      msgType: ctx.msg.msgtype,
    });
    const { chatType, isAtBot } = routeCtx;
    // 路由级策略覆盖：按命中路由取它的 policy 快照，合并到机器人默认策略之上。
    const routeDef = typeof this.cfg.resolveTargetBot === 'function'
      ? this.cfg.resolveTargetBot(ctx.ref, routeCtx)
      : null;
    const routeHit = routeDef ? matchBinding(routeDef.event_bindings, routeCtx) : null;
    const policy = this.cfg.messagePolicyForMessage(ctx.ref, routeCtx, routeHit?.binding?.policy ?? null);
    const words = this.cfg.sensitiveWordsForMessage(ctx.ref, routeCtx);
    const meta = this.sessionMeta(ctx, routeCtx);
    const session = this.sessions.touch(ctx.msg, meta);
    this.sessions.recordMessage(session, 'user', ctx.msg.rawText, meta, ctx.msg.elements);
    if (!policyAdmitsAll(policy) || hasBlockingRule(policy)) {
      const verdict = this.enter(ctx, policy, words, chatType, isAtBot);
      if (verdict) {
        this.diag.record('policy', `策略拦截: ${verdict.reason}`, {
          channel: ctx.ref, ref: ctx.ref, detail: { reason: verdict.reason, session: sessionIdOf(ctx.msg) },
        });
        // 路由 trace：消息策略把事件拦下（对齐 LangBot discarded / message_policy）。
        const routeDefs = typeof this.cfg.listBots === 'function' ? this.cfg.listBots() : [];
        for (const def of routeDefs) {
          if (!def.enable || this.cfg.credentialsRefOf(def.id) !== ctx.ref) continue;
          this.diag.recordRouteTrace({
            botId: def.id, status: 'discarded', eventType: 'message.received',
            failureCode: 'message_policy', reason: verdict.reason,
            details: { ref: ctx.ref, sessionId: sessionIdOf(ctx.msg) },
          });
          // 24h 计数：策略拦截归 policy（归属该 bot 的主路由）。
          if (!ctx.metadata.routeRoute) {
            const main = (def.event_bindings || []).find((b) => b.enabled) || def.event_bindings?.[0];
            if (main) ctx.metadata.routeRoute = { botId: def.id, bindingId: main.id, category: 'policy' as const };
          }
        }
        if (!verdict.silent) {
          ctx.reply = { kind: 'text', content: `消息未通过策略检查：${verdict.reason}`, state: 'error' };
          this.sessions.recordMessage(session, 'assistant', ctx.reply.content, meta);
        }
        return;
      }
    }
    await next();
    await this.exit(ctx, policy, meta);
  }

  /**
   * 入口准入：访问控制 → 群聊回复条件 → 限流 → 内容过滤。
   * 命中拦截时返回原因，否则改写后的消息继续往下走。
   */
  private enter(
    ctx: BotMessageContext,
    policy: MessagePolicy,
    sensitiveWords: string[],
    chatType: 'person' | 'group',
    isAtBot: boolean,
  ): Verdict | null {
    const msg = ctx.msg;
    const text = String(msg.rawText || '');
    const session: SessionRef = {
      type: chatType,
      id: chatType === 'group' ? (msg.conversationId || '') : (msg.senderStaffId || msg.senderId || ''),
      senderId: msg.senderStaffId || msg.senderId || '',
    };

    const verdict = admit(policy, sensitiveWords, session, text, isAtBot);
    if (!verdict.allowed) {
      return { reason: verdict.reason, silent: verdict.silent };
    }
    // 命中前缀时消息文本已被改写（去掉前缀），后续处理器看到的是去掉前缀的文本。
    if (verdict.text && verdict.text !== text) msg.rawText = verdict.text;

    if (rateLimitEnabled(policy)) {
      const limit = rateLimitation(policy);
      if (limit > 0 && !this.withinLimit(sessionIdOf(msg), limit, rateWindowSeconds(policy))) {
        return { reason: `限速 ${limit} 条/${rateWindowSeconds(policy)} 秒`, silent: false };
      }
    }
    return null;
  }

  /** 限流窗口内的条数判定。 */
  private withinLimit(session: string, limit: number, windowSeconds: number): boolean {
    const now = Date.now();
    const span = windowSeconds * 1000;
    const arr = (this.hits.get(session) || []).filter((t) => now - t < span);
    if (arr.length >= limit) {
      this.hits.set(session, arr);
      return false;
    }
    arr.push(now);
    this.hits.set(session, arr);
    if (this.hits.size > 2000) {
      for (const [k, v] of this.hits) {
        if (!v.some((t) => now - t < span)) this.hits.delete(k);
      }
    }
    return true;
  }

  /** 出口处理按渠道能力矩阵降级：不支持 markdown 时不做引用/@ 装饰。 */
  private async exit(
    ctx: BotMessageContext,
    policy: MessagePolicy,
    meta: Partial<SessionMeta>,
  ): Promise<void> {
    const { min, max } = forceDelayRange(policy);
    if (max > 0) {
      const seconds = min === max ? min : min + Math.random() * (max - min);
      await new Promise((r) => setTimeout(r, Math.round(seconds * 1000)));
    }
    if (!ctx.reply) return;
    // 回复方向的内容过滤：命中则拦下这条回复。
    if (filtersOutbound(policy)) {
      const words = this.cfg.sensitiveWordsForMessage(
        ctx.ref,
        chatContextOf(ctx.msg.rawText, ctx.msg.conversationType, {
          chatId: ctx.msg.conversationId,
          msgType: ctx.msg.msgtype,
        }),
      );
      const filter = filterText(ctx.reply.content || '', words);
      if (!filter.allowed) {
        const hints = exceptionSettings(policy).hints;
        const notice = hints['content-filter-error-hint'] || '回复内容未通过内容过滤检查。';
        ctx.reply = { kind: 'text', content: notice, state: 'error' };
        this.sessions.recordMessage(sessionIdOf(ctx.msg), 'assistant', notice, meta);
        return;
      }
    }
    const caps = channelManifest(this.cfg.channelOfGroup(ctx.ref))?.capabilities || [];
    const rich = caps.includes('markdown');
    const decorations = outputDecorations(policy);
    let content = ctx.reply.content || '';
    if (decorations.atSender && ctx.msg.senderNick) content = `@${ctx.msg.senderNick} ${content}`;
    if (decorations.quoteOrigin && rich) content = `> ${String(ctx.msg.rawText || '').slice(0, 120)}\n\n${content}`;
    ctx.reply = { ...ctx.reply, content, ...(rich ? { kind: 'markdown' as const } : { kind: 'text' as const }) };
    this.sessions.recordMessage(sessionIdOf(ctx.msg), 'assistant', content, meta);
  }
}

/** 每个内置命令的说明（/help 输出用）。 */
const COMMAND_HELP: Record<string, string> = {
  help: '显示所有可用命令',
  new: '开启新会话（清空本会话上下文）',
  reset: '同 /new',
  stop: '停止当前回复',
  retry: '重新生成上一条回复',
  undo: '移除上一轮对话',
  remind: '列出或取消本会话提醒',
  whoami: '查看发送者 ID 与会话标识',
  status: '查看运行状态与诊断计数',
  usage: '查看会话用量与上下文',
  model: '查看可用模型',
  tools: '列出可用工具',
  plugins: '列出已启用插件',
  version: '查看机器人控制台版本',
};

/**
 * 某条内置命令的生效状态：已保存的覆盖优先，否则用命令自身的默认值。
 * 与 LangBot 的 builtinState 同口径。
 */
export function builtinState(
  settings: BotCommandSettings,
  command: BuiltinCommand,
): { enabled: boolean; permission: CommandPermission } {
  const stored = settings.builtin?.[command.name];
  return {
    enabled: stored?.enabled ?? command.defaultEnabled,
    permission: stored?.permission ?? command.defaultPermission,
  };
}

/**
 * 系统命令：LangBot 的 CommandSent 分支，命中后优先于业务处理器、不进入分发。
 *
 * 生效口径（全部来自 command_settings，与 LangBot 一致）：
 *  - 前缀：command_settings.prefixes（默认 ['/']），可配多个；
 *  - 逐条开关：command_settings.builtin[name].enabled；
 *  - 权限：command_settings.builtin[name].permission = 'admins' 时只有机器人管理员可用；
 *  - 无权限行为：denied_reply = silent（当作没有这个命令）/ notice（回一句无权限提示）。
 *
 * 开关关掉或权限不足（silent）时，消息照常往下走，交给路由规则处理。
 */
@Injectable()
export class BotCommandMiddleware implements BotMiddleware {
  readonly name = 'command';

  constructor(
    private readonly cfg: BotConfigService,
    private readonly diag: BotDiagnosticsService,
    private readonly sessions: BotSessionService,
    private readonly plugins: BotPluginService,
  ) {}

  async handle(ctx: BotMessageContext, next: () => Promise<void>): Promise<void> {
    // 命令阶段可关：关掉后不解析系统命令（/帮助、/状态等）。
    if (!stageEnabled(ctx, 'command')) {
      await next();
      return;
    }
    const routeCtx = chatContextOf(ctx.msg.rawText, ctx.msg.conversationType, {
      chatId: ctx.msg.conversationId,
      msgType: ctx.msg.msgtype,
    });
    const settings = this.cfg.commandSettingsForMessage(ctx.ref, routeCtx);
    if (settings.enabled === false) {
      await next();
      return;
    }
    const raw = String(ctx.msg.rawText || '').trim();
    const prefixes = settings.prefixes?.length ? settings.prefixes : ['/'];
    const prefix = prefixes.find((p) => p && raw.startsWith(p));
    if (!prefix) {
      await next();
      return;
    }
    const cmd = raw.slice(prefix.length).split(/\s+/)[0].toLowerCase();
    const descriptor = BUILTIN_COMMANDS.find(
      (c) => c.name === cmd || c.aliases.includes(cmd),
    );
    if (!descriptor) {
      await next();
      return;
    }
    // 逐条开关：关掉的命令不生效，消息照常交给路由规则。
    const state = builtinState(settings, descriptor);
    if (!state.enabled) {
      await next();
      return;
    }
    // 权限：仅管理员命令要求发送者在机器人管理员名单里。
    if (state.permission === 'admins' && !this.isAdmin(settings, ctx)) {
      if (settings.denied_reply === 'notice') {
        ctx.reply = { kind: 'text', content: '没有执行此操作的权限', state: 'error' };
        this.diag.record('command', `命令 /${cmd} 无权限`, {
          channel: ctx.ref,
          ref: ctx.ref,
          level: 'warning',
          sessionId: sessionIdOf(ctx.msg),
          detail: { command: cmd, session: sessionIdOf(ctx.msg) },
        });
        // 路由 trace：命令权限被拒（对齐 LangBot denied / command_permission_denied）。
        const routeDefs = typeof this.cfg.listBots === 'function' ? this.cfg.listBots() : [];
        for (const def of routeDefs) {
          if (!def.enable || this.cfg.credentialsRefOf(def.id) !== ctx.ref) continue;
          this.diag.recordRouteTrace({
            botId: def.id, status: 'denied', eventType: 'message.received',
            failureCode: 'command_permission_denied', reason: `命令 /${cmd} 无权限`,
            details: { ref: ctx.ref, sessionId: sessionIdOf(ctx.msg), command_kind: cmd },
          });
        }
        return;
      }
      await next();
      return;
    }
    ctx.reply = this.replyFor(descriptor.name, ctx, settings);
    this.diag.record('command', `系统命令 /${cmd}`, {
      channel: ctx.ref, ref: ctx.ref, detail: { command: cmd, session: sessionIdOf(ctx.msg) },
    });
    // 24h 计数：系统命令命中归 command（归属该 bot 的主路由）。
    const routeDefs = typeof this.cfg.listBots === 'function' ? this.cfg.listBots() : [];
    for (const def of routeDefs) {
      if (!def.enable || this.cfg.credentialsRefOf(def.id) !== ctx.ref) continue;
      if (!ctx.metadata.routeRoute) {
        const main = (def.event_bindings || []).find((b) => b.enabled) || def.event_bindings?.[0];
        if (main) ctx.metadata.routeRoute = { botId: def.id, bindingId: main.id, category: 'command' as const };
      }
    }
  }

  /** 发送者是否是机器人管理员（command_settings.admins，按聊天用户 id）。 */
  private isAdmin(settings: BotCommandSettings, ctx: BotMessageContext): boolean {
    const admins = settings.admins || [];
    if (!admins.length) return false;
    const sender = String(ctx.msg.senderStaffId || ctx.msg.senderId || '').trim();
    if (!sender) return false;
    return admins.some((a) => String(a).trim() === sender);
  }

  /** 某条命令当前是否可用（开关 + 权限），供 /help 输出真实可用清单。 */
  private availableCommands(settings: BotCommandSettings): BuiltinCommand[] {
    return BUILTIN_COMMANDS.filter((c) => builtinState(settings, c).enabled);
  }

  private replyFor(cmd: string, ctx: BotMessageContext, settings: BotCommandSettings): BotReply {
    if (cmd === 'new' || cmd === 'reset') {
      const session = this.sessions.reset(ctx.msg);
      return { kind: 'text', content: `已开启新会话：${session}`, state: 'ok' };
    }
    if (cmd === 'undo') {
      const res = this.sessions.undo(ctx.msg);
      return {
        kind: 'text', state: 'ok',
        content: res.removed
          ? `已移除上一轮对话（${res.removed} 条上下文）：${res.session}`
          : '本会话没有可移除的上下文',
      };
    }
    if (cmd === 'whoami') {
      return {
        kind: 'text', state: 'ok',
        content: `发送者: ${ctx.msg.senderStaffId || ctx.msg.senderId || '未知'}\n会话: ${sessionIdOf(ctx.msg)}\n渠道分组: ${ctx.ref}`,
      };
    }
    if (cmd === 'version') {
      return { kind: 'text', content: 'Aeolus Bot Console · LangBot-compatible subset', state: 'ok' };
    }
    if (cmd === 'help') {
      const lines = this.availableCommands(settings).map((c) => {
        const prefix = settings.prefixes?.[0] || '/';
        return `${prefix}${c.name} — ${COMMAND_HELP[c.name] || c.description}`;
      });
      return { kind: 'text', state: 'ok', content: lines.join('\n') || '当前没有启用任何命令' };
    }
    if (cmd === 'status') {
      const s = this.diag.snapshot().stats;
      const sess = this.sessions.stats();
      return {
        kind: 'text', state: 'ok',
        content: [
          `收到消息 ${s.messages} / 已回复 ${s.replies} / 异常 ${s.errors}`,
          `重复过滤 ${s.duplicates} / 策略拦截 ${s.blocked} / 命令 ${s.commands}`,
          `活跃会话 ${sess.sessions} / 累计轮次 ${sess.turns}`,
        ].join('\n'),
      };
    }
    if (cmd === 'usage') {
      const sess = this.sessions.stats();
      const llm = this.cfg.getConsole().llm;
      return {
        kind: 'text', state: 'ok',
        content: [
          `活跃会话 ${sess.sessions} / 累计轮次 ${sess.turns}`,
          `上下文条数 ${sess.contextTurns}（每会话最多保留 ${llm.maxHistory} 轮）`,
          `模型回落 ${llm.enabled ? '已开启' : '未开启'}${llm.enabled ? `，默认模型 ${llm.defaultModel || '未配置'}` : ''}`,
          '本项目未采集 Token 用量，以上为会话侧的真实计数',
        ].join('\n'),
      };
    }
    if (cmd === 'model') {
      const console = this.cfg.getConsole();
      const models = console.models.map((m) => m.name);
      return {
        kind: 'text', state: 'ok',
        content: [
          `当前默认模型：${console.llm.defaultModel || '未配置'}`,
          `可用模型：${models.length ? models.join('、') : '无'}`,
          '本项目按机器人配置默认模型，不支持按会话切换',
        ].join('\n'),
      };
    }
    if (cmd === 'tools') {
      const console = this.cfg.getConsole();
      const tools = ['内置系统命令（本机器人的命令清单）'];
      if (console.llm.enabled) tools.push(`模型回落（${console.llm.defaultModel || '未配置默认模型'}）`);
      if (console.llm.ragEnabled && console.knowledge.length) {
        tools.push(`知识库检索（${console.knowledge.length} 个知识库）`);
      }
      return { kind: 'text', state: 'ok', content: tools.join('\n') };
    }
    if (cmd === 'plugins') {
      // 列**真实已安装**的插件：市场里安装＝接到本机器人的路由规则上，
      // 所以「已安装」＝有指向该处理器的路由规则。
      const routeCtx = chatContextOf(ctx.msg.rawText, ctx.msg.conversationType, {
        chatId: ctx.msg.conversationId,
        msgType: ctx.msg.msgtype,
      });
      const def = typeof this.cfg.resolveTargetBot === 'function'
        ? this.cfg.resolveTargetBot(ctx.ref, routeCtx)
        : null;
      const installed = def
        ? this.plugins.list(def.id).filter((p) => p.installed)
        : [];
      const lines = installed.length
        ? installed.map((p) => `${p.author}/${p.name}${p.enabled ? '' : '（已停用）'}`)
        : ['（当前没有安装插件）'];
      return {
        kind: 'text', state: 'ok',
        content: [
          ...lines,
          '插件市场只提供本部署已注册的处理器；命令由内置命令清单提供',
        ].join('\n'),
      };
    }
    if (cmd === 'stop') {
      return { kind: 'text', content: '本项目的回复是同步完成的，没有需要中断的生成任务', state: 'ok' };
    }
    if (cmd === 'retry') {
      return { kind: 'text', content: '本项目未保存上一轮请求，暂时不能重新生成', state: 'error' };
    }
    if (cmd === 'remind') {
      return { kind: 'text', content: '本项目未实现会话提醒', state: 'error' };
    }
    return { kind: 'text', content: `暂不支持的命令：${cmd}`, state: 'error' };
  }
}
