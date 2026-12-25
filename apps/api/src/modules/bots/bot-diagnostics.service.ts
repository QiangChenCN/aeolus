import { Injectable, Optional } from '@nestjs/common';
import {
  RouteTrace, RouteTraceInput, RouteCountCategory, RouteCountEntry, BotRouteCounts,
  aggregateRouteCounts, statusLevel, statusMessage, traceDetail,
} from './bot-route-status.js';
import { BotEventStoreService } from './bot-event-store.service.js';
import { BotMonitoringStoreService } from './bot-monitoring-store.service.js';

/** 可观测事件类型：覆盖消息入口、分发、回复、异常、去重、连接与配置变更。 */
export type BotEventKind =
  | 'message_in'
  | 'dispatch'
  | 'reply'
  | 'error'
  | 'duplicate'
  | 'connection'
  | 'config'
  | 'policy'
  | 'command'
  | 'llm'
  | 'llm-error'
  /** 平台适配器收到的原始事件（对齐 LangBot 的 adapter_event_received）。 */
  | 'adapter-event'
  /** 用户对回复的反馈（对齐 LangBot 的 feedback.received）。 */
  | 'feedback'
  /** 会话忙：同一会话已有任务在跑（对齐 LangBot 的 SessionBusy）。 */
  | 'busy'
  /** 路由决策 trace（对齐 LangBot 的 event_route_trace；独立 kind 以免污染 dispatch 计数）。 */
  | 'route-trace'
  /** 主动发出的消息（会话提醒到点送达；对齐 LangBot 的 message_out）。 */
  | 'message-out'
  /** 回复投递结果（卡片 / webhook 降级是否真的送到用户手里）。 */
  | 'deliver';

/** 日志级别（对齐 LangBot 的 EventLogLevel：debug / info / warning / error）。 */
export type BotLogLevel = 'debug' | 'info' | 'warning' | 'error';

/** 事件类型 → 默认日志级别（对齐 LangBot 的分级口径）。 */
export const EVENT_LEVEL: Record<BotEventKind, BotLogLevel> = {
  message_in: 'info',
  dispatch: 'info',
  reply: 'info',
  error: 'error',
  duplicate: 'warning',
  connection: 'info',
  config: 'debug',
  policy: 'warning',
  command: 'info',
  llm: 'info',
  'llm-error': 'error',
  'adapter-event': 'debug',
  'feedback': 'info',
  'busy': 'warning',
  'route-trace': 'info',
  'message-out': 'info',
  'deliver': 'info',
};

/**
 * 适配器原始事件在 metadata 里的 kind 值（对齐 LangBot 的
 * `metadata.kind === 'adapter_event_received'`）。前端据此把普通日志与
 * 平台原始事件区分开。
 */
export const ADAPTER_EVENT_METADATA_KIND = 'adapter_event_received';

/**
 * 单字段事件数据的最大字节数（对齐 LangBot 的 EVENT_DATA_MAX_STRING_BYTES）。
 * 超限的字段直接丢弃而不是截断——半截的 JSON 比没有更安全。
 */
export const EVENT_DATA_MAX_STRING_BYTES = 512;

/** 单条日志正文最大字符数（对齐 LangBot 的 MAX_LOG_TEXT_CHARS）。 */
export const MAX_LOG_TEXT_CHARS = 20000;
const LOG_TRUNCATED_MARKER = '\n[log truncated]';

/**
 * 裁剪平台原始事件数据（对齐 LangBot 的 _compact_event_data）。
 *
 * 规则：跳过下划线开头的私有字段与 source_platform_object；布尔/数字原样保留；
 * 字符串按 UTF-8 字节数判断；数组/对象按序列化后的字节数判断。超限即丢弃该字段。
 */
export function compactEventData(raw: Record<string, unknown>): Record<string, unknown> {
  const compact: Record<string, unknown> = {};
  for (const [key, value] of Object.entries(raw || {})) {
    if (key === 'source_platform_object' || key.startsWith('_')) continue;
    if (value === null || typeof value === 'boolean' || typeof value === 'number') {
      compact[key] = value;
      continue;
    }
    if (typeof value === 'string') {
      if (Buffer.byteLength(value, 'utf8') <= EVENT_DATA_MAX_STRING_BYTES) compact[key] = value;
      continue;
    }
    if (typeof value === 'object') {
      let encoded: string;
      try {
        encoded = JSON.stringify(value);
      } catch {
        continue;
      }
      if (encoded === undefined) continue;
      if (Buffer.byteLength(encoded, 'utf8') <= EVENT_DATA_MAX_STRING_BYTES) compact[key] = value;
    }
  }
  return compact;
}

export interface BotEvent {
  /** 单调递增序号（对齐 LangBot 的 seq_id，用于滚动分页）。 */
  seqId: number;
  ts: string;
  kind: BotEventKind;
  /** 日志级别（对齐 LangBot 的 level）。 */
  level: BotLogLevel;
  message: string;
  channel?: string;
  ref?: string;
  botId?: string;
  /** 会话 ID（对齐 LangBot 的 message_session_id）。 */
  sessionId?: string;
  detail?: Record<string, unknown>;
  /** 日志图片键（当前渠道不产出图片，保留字段以对齐 LangBot BotLog）。 */
  images?: string[];
}

/**
 * 对外暴露的日志条目（字段名对齐 LangBot 的 BotLog，前端按同一口径消费）。
 */
export interface BotLogEntry {
  /** 单调递增序号（LangBot 的 seq_id）。 */
  seq_id: number;
  /** Unix 秒级时间戳（LangBot 的 timestamp）。 */
  timestamp: number;
  level: BotLogLevel;
  /** 日志正文（LangBot 的 text）。 */
  text: string;
  /** 关联会话 ID（LangBot 的 message_session_id）。 */
  message_session_id: string;
  /** 附加元数据；适配器原始事件在这里放 kind/event_type/event_data。 */
  metadata: Record<string, unknown> | null;
  /** 图片附件（本项目暂无图片事件，恒为空数组）。 */
  images: string[];
}

export interface BotEventStats {
  messages: number;
  replies: number;
  errors: number;
  duplicates: number;
  /** 消息策略拦截数（黑白名单/忽略/限速/内容过滤）。 */
  blocked: number;
  /** 系统命令命中数。 */
  commands: number;
  /** 模型调用成功数。 */
  llmCalls: number;
  /** 模型调用失败数（同时计入 errors）。 */
  llmErrors: number;
  /** 成功调用累计耗时（毫秒），平均耗时 = llmTotalMs / llmCalls。 */
  llmTotalMs: number;
}

/** 时间桶：按分钟聚合，供仪表盘流量趋势图使用（最多保留 24 小时）。 */
export interface BotMetricsBucket {
  ts: string;
  messages: number;
  replies: number;
  llmCalls: number;
  errors: number;
}

/** 原版仪表盘口径的执行指标（Token 无真实统计时返回 0，不伪造）。 */
export interface BotMetrics {
  total: number;
  agent: number;
  pipeline: number;
  successRate: number;
  running: number;
  queued: number;
  waiting: number;
  failed: number;
  ignored: number;
  p50Ms: number | null;
  p95Ms: number | null;
  tokens: number;
}

const MAX_EVENTS = 200;
const BUCKET_WINDOW_MS = 60_000;
const MAX_BUCKETS = 1441;

/**
 * 轻量诊断服务：进程内环形缓冲 + 计数，不引入额外存储。
 *
 * 借鉴 LangBot 的 EventLogger / MonitoringService：把「消息有没有进来、
 * 交给谁、回复了什么、哪里报错」变成可查询的数据，配合 /api/bot/diagnostics
 * 暴露给管理端。进程重启后清空是有意设计——它不是审计日志。
 */
@Injectable()
export class BotDiagnosticsService {
  /** 可选注入：PG 事件日志用于近 24h 计数的持久化；无 PG/单测时不传，退回纯内存桶。 */
  constructor(
    @Optional() private readonly eventStore?: BotEventStoreService,
    /** 可选注入：PG 监控仓库，用于把错误落进 bot_error（对齐上游 monitoring_errors）。 */
    @Optional() private readonly monitorStore?: BotMonitoringStoreService,
  ) {}

  private readonly events: BotEvent[] = [];
  private readonly stats: BotEventStats = {
    messages: 0, replies: 0, errors: 0, duplicates: 0,
    blocked: 0, commands: 0, llmCalls: 0, llmErrors: 0, llmTotalMs: 0,
  };
  private readonly buckets = new Map<number, BotMetricsBucket>();
  private readonly latencies: number[] = [];
  /**
   * 路由决策 trace（对齐 LangBot RuntimeBot.logger.logs 中的 event_route_trace）。
   * 进程内存滚动保存、重启清空，不落库——与匹配记录弹窗的文案一致。
   */
  private readonly routeTraces: RouteTrace[] = [];
  /**
   * 近 24h 路由计数（对齐 LangBot route_counts_24h）：一条入站消息一条目，按 msgId 去重。
   * 后写入者覆盖前者，使「规则命中(plugin) → LLM 兜底(ai)」这类最终分类只算一次、只落一类。
   */
  private readonly routeCounts = new Map<string, RouteCountEntry>();
  /** 单调递增序号（对齐 LangBot 的 seq_id）。 */
  private seq = 0;

  record(
    kind: BotEventKind,
    message: string,
    meta: {
      channel?: string;
      ref?: string;
      botId?: string;
      sessionId?: string;
      /** 覆盖该事件类型的默认级别（如「命令无权限」是 warning）。 */
      level?: BotLogLevel;
      detail?: Record<string, unknown>;
    } = {},
  ): void {
    const rawText = String(message || '');
    const text = rawText.length > MAX_LOG_TEXT_CHARS
      ? rawText.slice(0, MAX_LOG_TEXT_CHARS - LOG_TRUNCATED_MARKER.length) + LOG_TRUNCATED_MARKER
      : rawText;
    const images = Array.isArray(meta.detail?.images)
      ? (meta.detail?.images as unknown[]).map(String)
      : [];
    const event: BotEvent = {
      // seq_id 从 0 开始（对齐 LangBot logger.py 的 seq_id_inc 初始化与自增时机）。
      seqId: this.seq,
      ts: new Date().toISOString(),
      kind,
      level: meta.level || EVENT_LEVEL[kind] || 'info',
      message: text,
      ...(meta.channel ? { channel: meta.channel } : {}),
      ...(meta.ref ? { ref: meta.ref } : {}),
      ...(meta.botId ? { botId: meta.botId } : {}),
      ...(meta.sessionId ? { sessionId: meta.sessionId } : {}),
      ...(images.length ? { images } : {}),
      ...(meta.detail ? { detail: meta.detail } : {}),
    };
    this.seq += 1;
    this.events.unshift(event);
    if (this.events.length > MAX_EVENTS) this.events.length = MAX_EVENTS;
    const minute = Math.floor(Date.now() / BUCKET_WINDOW_MS);
    let bucket = this.buckets.get(minute);
    if (!bucket) {
      bucket = { ts: new Date(minute * BUCKET_WINDOW_MS).toISOString(), messages: 0, replies: 0, llmCalls: 0, errors: 0 };
      this.buckets.set(minute, bucket);
      for (const k of this.buckets.keys()) {
        if (k < minute - MAX_BUCKETS + 1) this.buckets.delete(k);
      }
    }
    if (kind === 'message_in') { this.stats.messages++; bucket.messages++; }
    else if (kind === 'reply') { this.stats.replies++; bucket.replies++; }
    else if (kind === 'error') { this.stats.errors++; bucket.errors++; }
    else if (kind === 'duplicate') this.stats.duplicates++;
    else if (kind === 'policy') this.stats.blocked++;
    else if (kind === 'command') this.stats.commands++;
    else if (kind === 'llm') {
      this.stats.llmCalls++;
      bucket.llmCalls++;
      const ms = Number(meta.detail?.ms);
      if (Number.isFinite(ms) && ms > 0) {
        this.stats.llmTotalMs += ms;
        this.latencies.push(ms);
        if (this.latencies.length > 1000) this.latencies.shift();
      }
    } else if (kind === 'llm-error') {
      this.stats.llmErrors++;
      this.stats.errors++;
    }
    // 错误落库（对齐上游 monitoring_errors）：错误是会话监控里要单独展示的一类记录。
    // 归属信息（机器人 / 流水线 / 消息）由调用方通过 detail 带上。
    if ((kind === 'error' || kind === 'llm-error') && this.monitorStore) {
      const detail = meta.detail || {};
      void this.monitorStore.insertError({
        errorType: String(detail.errorType || kind),
        errorMessage: rawText,
        botId: meta.botId || String(detail.botId || ''),
        botName: detail.botName ? String(detail.botName) : '',
        pipelineId: detail.pipelineId ? String(detail.pipelineId) : '',
        pipelineName: detail.pipelineName ? String(detail.pipelineName) : '',
        sessionId: meta.sessionId || String(detail.session || ''),
        stackTrace: detail.stack ? String(detail.stack) : null,
        messageId: detail.messageId ? String(detail.messageId) : '',
      }).catch(() => undefined);
    }
  }

  /**
   * 记录平台适配器收到的原始事件（对齐 LangBot 的 _record_adapter_event）。
   *
   * metadata 结构与 LangBot 一致：kind / event_type / event_data / adapter / bot_uuid，
   * 前端「平台事件调试」弹窗按 metadata.kind 过滤。
   */
  recordAdapterEvent(params: {
    eventType: string;
    eventData: Record<string, unknown>;
    adapter: string;
    ref?: string;
    botId?: string;
    sessionId?: string;
  }): void {
    this.record('adapter-event', `平台适配器收到 ${params.eventType}`, {
      channel: params.adapter,
      ...(params.ref ? { ref: params.ref } : {}),
      ...(params.botId ? { botId: params.botId } : {}),
      ...(params.sessionId ? { sessionId: params.sessionId } : {}),
      detail: {
        kind: ADAPTER_EVENT_METADATA_KIND,
        event_type: params.eventType,
        event_data: compactEventData(params.eventData || {}),
        adapter: params.adapter,
        bot_uuid: params.botId || '',
      },
    });
  }

  /**
   * 记录一次路由决策（对齐 LangBot 的 _record_event_route_trace）。
   *
   * 双写：① 追加进路由 trace 列表供匹配记录接口聚合；② 作为一条普通日志进 events，
   * 让日志面板也能看到路由决策（LangBot 的 trace 本就写在同一个 logger 里）。
   */
  recordRouteTrace(input: RouteTraceInput): void {
    const trace: RouteTrace = {
      ...input,
      seqId: this.seq++,
      timestamp: Math.floor(Date.now() / 1000),
      level: statusLevel(input.status),
    };
    this.routeTraces.push(trace);
    // 上限 200（对齐 LangBot MAX_LOG_COUNT），一次砍掉最旧的 50 条。
    if (this.routeTraces.length > 200) this.routeTraces.splice(0, this.routeTraces.length - 200);
    this.record('route-trace', statusMessage(input), {
      botId: input.botId,
      ref: input.details?.ref as string | undefined,
      sessionId: input.details?.sessionId as string | undefined,
      level: trace.level,
      detail: traceDetail(input),
    });
  }

  /** 取某 bot 的路由 trace（最新在前），供匹配记录接口聚合。 */
  routeTracesFor(botId: string): RouteTrace[] {
    return this.routeTraces.filter((t) => t.botId === botId).slice().reverse();
  }

  /**
   * 取某条流水线的路由 trace（最新在前），供流水线运行日志聚合。
   * pipeline 目标的 target_uuid 就是流水线 id（processor 目标不会命中这里）。
   */
  routeTracesForPipeline(pipelineId: string): RouteTrace[] {
    const id = String(pipelineId || '');
    if (!id) return [];
    return this.routeTraces
      .filter((t) => t.targetType === 'pipeline' && t.targetUuid === id)
      .slice()
      .reverse();
  }

  /**
   * 记一次路由处理分类（对齐 LangBot 的入站事件日志一条消息一行）。
   *
   * 按 msgId 去重、后写覆盖前写：策略/命令/规则/LLM 各决策点都可以调用，
   * 最终只有最后一次定稿的分类生效，保证一条消息只落 ai/command/plugin/policy 一类。
   */
  recordRouteCount(params: {
    msgId: string;
    botId: string;
    bindingId: string;
    category: RouteCountCategory;
  }): void {
    if (!params.msgId || !params.bindingId || !params.category) return;
    const ts = Date.now();
    this.routeCounts.set(params.msgId, {
      msgId: params.msgId,
      botId: params.botId,
      bindingId: params.bindingId,
      category: params.category,
      ts,
    });
    // 持久化双写（fire-and-forget）：不阻塞消息处理，PG 失败由 store 内部静默降级。
    if (this.eventStore) {
      void this.eventStore.record({ ...params, ts });
    }
  }

  /** 按 bot 取近 24h 四类计数（仅内存，滚动窗口，按 binding_id 分组）。 */
  routeCountsFor(botId: string): Record<string, BotRouteCounts> {
    const entries = [...this.routeCounts.values()].filter((e) => e.botId === botId);
    return aggregateRouteCounts(entries);
  }

  /**
   * 近 24h 四类计数：优先读 PG（重启后仍准，对齐 LangBot），无 PG/查询失败回落内存桶。
   * 使用上一条目的 ts 作为窗口基准，保证 PG 与内存用同一时间基准。
   */
  async routeCountsForAsync(botId: string): Promise<Record<string, BotRouteCounts>> {
    if (this.eventStore) {
      const persisted = await this.eventStore.countsByBinding(botId);
      if (persisted && Object.keys(persisted).length) return persisted;
    }
    return this.routeCountsFor(botId);
  }

  /**
   * 按机器人过滤的日志查询（对齐 LangBot 的 logger.get_logs）。
   *
   * 归属规则：机器人自身产生的日志按 botId 归属；平台适配器原始事件发生在路由之前，
   * 按该机器人绑定的凭据分组（ref）归属。
   *
   * fromIndex <= -1 表示取到最新；maxCount 为 0 时只回总数。返回按 seq_id 升序的切片。
   */
  logsForBot(
    botId: string,
    refs: string[],
    fromIndex = -1,
    // 默认 10（对齐 LangBot bots.py:204-205 的 max_count 默认值）。
    maxCount = 10,
  ): { logs: BotLogEntry[]; total_count: number } {
    const owned = this.events
      .filter((e) => {
        if (e.botId === botId) return true;
        return e.kind === 'adapter-event' && !!e.ref && refs.includes(e.ref);
      })
      .slice()
      .sort((a, b) => a.seqId - b.seqId);
    const total = owned.length;
    if (!total) return { logs: [], total_count: 0 };

    const maxSeq = owned[owned.length - 1].seqId;
    const minSeq = owned[0].seqId;
    const count = Math.max(0, Math.floor(maxCount));
    let end = Math.floor(fromIndex);
    if (end <= -1) end = maxSeq;
    // 请求区间已被环形缓冲淘汰
    if (end < minSeq) return { logs: [], total_count: total };
    // 请求区间尚未产生
    if (end > maxSeq && end - count > maxSeq) return { logs: [], total_count: total };
    if (count <= 0) return { logs: [], total_count: total };

    let endIndex = owned.length;
    for (let i = 0; i < owned.length; i += 1) {
      if (owned[i].seqId >= end) {
        endIndex = i + 1;
        break;
      }
    }
    const startIndex = Math.max(0, endIndex - count);
    return {
      logs: owned.slice(startIndex, endIndex).map((e) => ({
        seq_id: e.seqId,
        timestamp: Math.floor(Date.parse(e.ts) / 1000),
        level: e.level,
        text: e.message,
        message_session_id: e.sessionId || '',
        metadata: e.detail ?? null,
        images: e.images || [],
      })),
      total_count: total,
    };
  }

  list(limit = 100): BotEvent[] {
    const n = Math.max(0, Math.min(MAX_EVENTS, Math.floor(limit)));
    return this.events.slice(0, n).map((e) => ({ ...e }));
  }

  snapshot(limit = 100): { events: BotEvent[]; stats: BotEventStats } {
    return { events: this.list(limit), stats: { ...this.stats } };
  }

  /**
   * 仪表盘指标：总量取进程内累计，趋势按分钟桶裁剪到指定分钟窗口。
   * running/queued/waiting 由控制器用实时网关状态补齐（诊断层不感知连接）。
   */
  metrics(rangeMinutes = 1440): { metrics: BotMetrics; timeseries: BotMetricsBucket[] } {
    const minutes = Math.max(1, Math.min(1440, Math.floor(rangeMinutes) || 1440));
    const cutoff = Date.now() - minutes * BUCKET_WINDOW_MS;
    const timeseries = [...this.buckets.values()]
      .filter((b) => Date.parse(b.ts) >= cutoff)
      .sort((a, b) => a.ts.localeCompare(b.ts));
    const sorted = [...this.latencies].sort((a, b) => a - b);
    const pick = (p: number) => (sorted.length ? sorted[Math.min(sorted.length - 1, Math.floor((sorted.length - 1) * p))] : null);
    const s = this.stats;
    const total = s.messages;
    return {
      metrics: {
        total,
        agent: s.llmCalls,
        pipeline: Math.max(0, total - s.llmCalls),
        successRate: total ? Math.round((1 - s.errors / total) * 10000) / 100 : 0,
        running: 0, queued: 0, waiting: 0,
        failed: s.errors,
        ignored: s.duplicates + s.blocked,
        p50Ms: pick(0.5),
        p95Ms: pick(0.95),
        tokens: 0,
      },
      timeseries,
    };
  }
}
