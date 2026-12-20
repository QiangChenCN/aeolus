/**
 * 路由状态记录（对齐 LangBot 的 event_route_trace / BotEventRouteStatus）。
 *
 * LangBot 不在数据库里存"匹配记录表"，而是消息运行时在路由决策点往内存日志写一条
 * kind='event_route_trace' 的 trace，再由接口把这些 trace 按 binding 聚合出最近一次状态。
 * 本项目复用同一模型：状态枚举、trace 元数据构造、聚合都是纯函数，诊断服务只负责
 * 在内存里滚动存这些 trace（上限 200、重启清空，与 LangBot EventLogger 一致）。
 */

/** 路由决策状态（前端 5 态徽标 + 后端实际的 denied）。 */
export type RouteTraceStatus =
  | 'matched'
  | 'delivered'
  | 'discarded'
  | 'failed'
  | 'not_matched'
  | 'denied';

/** 写入一条路由 trace 的入参。 */
export interface RouteTraceInput {
  botId: string;
  status: RouteTraceStatus;
  eventType?: string;
  bindingId?: string | null;
  eventPattern?: string | null;
  targetType?: string | null;
  targetUuid?: string | null;
  failureCode?: string | null;
  reason?: string | null;
  runId?: string | null;
  order?: number | null;
  enabled?: boolean;
  /** 各决策点追加的额外字段（hook / policy_layer / group_rules 等）。 */
  details?: Record<string, unknown>;
}

/** 内存里滚动保存的一条路由 trace。 */
export interface RouteTrace extends RouteTraceInput {
  seqId: number;
  /** Unix 秒级时间戳（对齐 LangBot 的 timestamp）。 */
  timestamp: number;
  level: 'info' | 'warning' | 'error';
}

/** trace 在诊断日志 detail 里的 kind 标识（对齐 LangBot metadata.kind）。 */
export const ROUTE_TRACE_KIND = 'event_route_trace';

/** 失败码 → 中文原因（对齐 zh-Hans.ts bots.routeFailure.*）。 */
export const ROUTE_FAILURE_TEXT: Record<string, string> = {
  route_not_found: '没有路由命中此事件。',
  processor_not_found: '所选处理器不可用。',
  processor_incompatible: '所选处理器无法处理此事件。',
  // 本项目扩展：pipeline 目标指向的独立流水线不存在 / 没配置处理器。
  pipeline_not_found: '所选流水线不存在。',
  pipeline_no_processors: '该流水线没有配置处理器。',
  // 本项目扩展：处理器在本机器人的编排表里被停用。
  // LangBot 没有对应场景（它的流水线里插件是默认全启的），故用等义说法。
  processor_disabled: '该处理器在本机器人的编排里已停用。',
  invalid_event: '事件格式无效。',
  message_policy: '被消息策略拦下。',
  runner_failed: '运行器处理事件时失败。',
  delivery_failed: '处理器已完成，但结果投递失败。',
  command_permission_denied: '命令权限不足，已拒绝执行。',
  unknown_filter_field: '条件里用了这个事件没有的字段。',
};

/** trace 状态 → 日志级别（对齐 LangBot 各写入点）。 */
export function statusLevel(status: RouteTraceStatus): RouteTrace['level'] {
  if (status === 'failed' || status === 'denied') return 'error';
  if (status === 'not_matched' || status === 'discarded') return 'warning';
  return 'info';
}

/** trace 状态 → 日志正文（对齐 LangBot _record_event_route_trace 的 text）。 */
export function statusMessage(t: RouteTraceInput): string {
  const target = t.targetUuid || '未知处理器';
  switch (t.status) {
    case 'matched': return `路由 ${t.bindingId || '?'} 已命中事件 ${t.eventType || '*'}`;
    case 'delivered': return `事件 ${t.eventType || '*'} 已投递给 ${target}`;
    case 'discarded': return `事件 ${t.eventType || '*'} 已按路由配置丢弃`;
    case 'not_matched': return `没有路由命中事件 ${t.eventType || '*'}`;
    case 'denied': return `命令被拒绝：${t.reason || '权限不足'}`;
    case 'failed': return `路由处理失败：${t.failureCode || t.reason || '未知原因'}`;
    default: return `路由事件 ${t.eventType || '*'}`;
  }
}

/** 组装写入诊断日志的 detail（metadata.kind 供日志面板区分）。 */
export function traceDetail(t: RouteTraceInput): Record<string, unknown> {
  return {
    kind: ROUTE_TRACE_KIND,
    event_type: t.eventType ?? null,
    status: t.status,
    binding_id: t.bindingId ?? null,
    event_pattern: t.eventPattern ?? null,
    target_type: t.targetType ?? null,
    target_uuid: t.targetUuid ?? null,
    failure_code: t.failureCode ?? null,
    reason: t.reason ?? null,
    run_id: t.runId ?? null,
    order: t.order ?? null,
    enabled: t.enabled ?? true,
    ...(t.details || {}),
  };
}

/** 对外记录（字段对齐 LangBot BotEventRouteStatus）。 */
export interface BotRouteStatusRecord {
  binding_id: string | null;
  event_pattern: string | null;
  event_type: string | null;
  target_type: string | null;
  target_uuid: string | null;
  last_status: RouteTraceStatus | null;
  failure_code: string | null;
  reason: string | null;
  run_id: string | null;
  timestamp: number | null;
  seq_id: number | null;
  level: RouteTrace['level'] | null;
  message: string | null;
  order: number | null;
  enabled: boolean;
  current: boolean;
  failure_text?: string;
  /** 近 24h 四类计数（对齐 LangBot BotRouteStatus.counts_24h）。 */
  counts_24h?: BotRouteCounts;
}

/** 24h 计数的四类（对齐 LangBot route_counts_24h 的 category）。 */
export type RouteCountCategory = 'ai' | 'command' | 'plugin' | 'policy';

/** 24h 计数（对齐 LangBot BotRouteCounts）。 */
export interface BotRouteCounts {
  ai: number;
  command: number;
  plugin: number;
  policy: number;
}

export function emptyRouteCounts(): BotRouteCounts {
  return { ai: 0, command: 0, plugin: 0, policy: 0 };
}

/** 滚动桶里的一条计数：一条入站消息一条目，按 msgId 去重。 */
export interface RouteCountEntry {
  msgId: string;
  botId: string;
  bindingId: string;
  category: RouteCountCategory;
  ts: number;
}

/** 滚动 24h 窗口聚合：按 binding_id 分组统计四类计数（对齐 LangBot route_counts_24h）。 */
export function aggregateRouteCounts(
  entries: RouteCountEntry[],
  now = Date.now(),
  windowMs = 24 * 3600 * 1000,
): Record<string, BotRouteCounts> {
  const cutoff = now - windowMs;
  const out: Record<string, BotRouteCounts> = {};
  for (const e of entries) {
    // 滚动 24h：用真实时间戳排除窗口外条目（对齐 LangBot created_at >= now-1d）。
    if (!e.bindingId || !e.category || e.ts < cutoff || e.ts > now) continue;
    if (!out[e.bindingId]) out[e.bindingId] = emptyRouteCounts();
    out[e.bindingId][e.category] += 1;
  }
  return out;
}

export interface RouteStatusResponse {
  routes: BotRouteStatusRecord[];
  unmatched_events: BotRouteStatusRecord[];
  stale_routes: BotRouteStatusRecord[];
}

/** binding 骨架：聚合时把当前配置里尚未产生 trace 的路由也列出来（对齐 LangBot）。 */
export interface BindingSkeleton {
  id: string;
  event_pattern?: string;
  target_type?: string;
  target_uuid?: string;
  target_name?: string;
  enabled?: boolean;
  order?: number;
  description?: string;
}

function fromTrace(t: RouteTrace, current: boolean): BotRouteStatusRecord {
  return {
    binding_id: t.bindingId ?? null,
    event_pattern: t.eventPattern ?? null,
    event_type: t.eventType ?? null,
    target_type: t.targetType ?? null,
    target_uuid: t.targetUuid ?? null,
    last_status: t.status,
    failure_code: t.failureCode ?? null,
    reason: t.reason ?? null,
    run_id: t.runId ?? null,
    timestamp: t.timestamp,
    seq_id: t.seqId,
    level: t.level,
    message: statusMessage(t),
    order: t.order ?? null,
    enabled: t.enabled ?? true,
    current,
    ...(t.failureCode && ROUTE_FAILURE_TEXT[t.failureCode]
      ? { failure_text: ROUTE_FAILURE_TEXT[t.failureCode] } : {}),
  };
}

function fromBinding(b: BindingSkeleton, index: number): BotRouteStatusRecord {
  return {
    binding_id: b.id,
    event_pattern: b.event_pattern ?? 'message.received',
    event_type: null,
    target_type: b.target_type ?? 'processor',
    target_uuid: b.target_uuid ?? null,
    last_status: null,
    failure_code: null,
    reason: null,
    run_id: null,
    timestamp: null,
    seq_id: null,
    level: null,
    message: null,
    order: b.order ?? index,
    enabled: b.enabled ?? true,
    current: true,
  };
}

/**
 * 把某 bot 的 trace 流按 binding 聚合成状态视图（对齐 LangBot list_event_route_statuses）。
 *
 * - routes：当前配置每条 binding 一条骨架，用同 binding_id 的最新 trace 覆盖；current=true。
 * - unmatched_events：最近 10 条 not_matched（无 binding_id），按时间倒序。
 * - stale_routes：trace 里有、当前配置已删除的 binding，取最新一条；current=false。
 */
export function aggregateRouteStatuses(
  traces: RouteTrace[],
  bindings: BindingSkeleton[],
  counts: Record<string, BotRouteCounts> = {},
): RouteStatusResponse {
  // 最新在前（对齐 LangBot 按 timestamp 倒序）。
  const ordered = [...traces].sort((a, b) => b.timestamp - a.timestamp || b.seqId - a.seqId);
  const currentIds = new Set(bindings.map((b) => b.id));

  const latestByBinding = new Map<string, RouteTrace>();
  const unmatched: RouteTrace[] = [];
  const staleCandidates = new Map<string, RouteTrace>();
  for (const t of ordered) {
    if (t.bindingId && currentIds.has(t.bindingId)) {
      if (!latestByBinding.has(t.bindingId)) latestByBinding.set(t.bindingId, t);
    } else if (t.bindingId) {
      // 当前配置里已不存在：stale
      if (!staleCandidates.has(t.bindingId)) staleCandidates.set(t.bindingId, t);
    } else if (t.status === 'not_matched' && unmatched.length < 10) {
      unmatched.push(t);
    }
  }

  const routes = bindings.map((b, i) => {
    const latest = latestByBinding.get(b.id);
    const record = latest ? fromTrace(latest, true) : fromBinding(b, i);
    // 补齐四类零值并叠加真实计数（对齐 LangBot 的 dict.fromkeys(...) | counts）。
    record.counts_24h = { ...emptyRouteCounts(), ...(counts[b.id] || {}) };
    return record;
  });
  const staleRoutes = [...staleCandidates.values()].map((t) => fromTrace(t, false));

  return {
    routes,
    unmatched_events: unmatched.map((t) => fromTrace(t, true)),
    stale_routes: staleRoutes,
  };
}
