/**
 * 流水线配置（对齐 LangBot 的 pipeline config）。
 *
 * 本项目目前只落地 LangBot 配置树里「会影响本项目行为」的那一小撮：
 *   ai.runner.group-context —— 群聊上下文是「按成员独立」还是「整群共享」。
 *
 * 结构与字段名刻意与 LangBot 保持一致（同样的 `ai.runner['group-context']`），
 * 这样后续把 LangBot 的其他 stage（preproc / process / respback …）搬过来时
 * 不需要再做一次命名映射。
 */

/** 群聊上下文范围（对齐 LangBot 的 runner['group-context']）。 */
export type GroupContext = 'member' | 'group';

/** runner 段配置。 */
export interface PipelineRunnerConfig {
  /**
   * 群聊上下文范围：
   *  - 'member'（默认）：群内每个成员各有独立上下文，会话 id 为 groupmember_<len>_<群>_<成员>；
   *  - 'group'：整群共享一份上下文，会话 id 为 group_<群>。
   *
   * 与 LangBot 一致：**未配置时按 'member' 处理**（LangBot 的
   * shares_group_context 只在显式等于 'group' 时才返回真）。
   */
  'group-context'?: GroupContext;
  /** 会话过期时间（秒）。 */
  'expire-time'?: number;
}

/** ai 段配置。 */
export interface PipelineAiConfig {
  runner?: PipelineRunnerConfig;
}

/** 流水线配置根。 */
export interface PipelineConfig {
  ai?: PipelineAiConfig;
  /** 编排段：各处理阶段是否启用（缺省全部启用）。 */
  stages?: PipelineStageConfig[];
  /**
   * 处理器编排表：本机器人在「处理」阶段参与的处理器与顺序。
   *
   * 对齐 LangBot 流水线上的 extensions_preferences.plugins（哪些插件参与这条流水线）
   * 与 stages 的实例顺序（谁先谁后）：
   *  - 列在这里的处理器 = 参与本机器人分发的处理器；
   *  - enabled=false = 不参与分发（路由命中也跳过）；
   *  - order 小的先被调用。
   * 没配置时保持既有行为：所有已注册处理器都参与，顺序沿用路由命中顺序。
   */
  processors?: PipelineProcessorConfig[];
}

/** 编排表里的一项（一个处理器）。 */
export interface PipelineProcessorConfig {
  /** 处理器 id（与 BOTS 实例的 botId 一致）。 */
  id: string;
  /** 是否参与分发（缺省启用）。 */
  enabled: boolean;
  /** 调用顺序，数字小的先调用。 */
  order: number;
}

/** 单个阶段的开关。 */
export interface PipelineStageConfig {
  id: string;
  enabled: boolean;
}

/**
 * 流水线阶段目录（对齐 LangBot 的 stage 体系）。
 *
 * LangBot 的 stage 由插件提供（每个插件声明自己落在哪个 stage），
 * 本项目的插件市场里插件＝本部署已注册的处理器，安装后作为路由目标，
 * 落在「处理」这一步；其余 stage 直接对应本项目的消息管线中间件：
 *   preproc   预处理（去重、会话作用域）
 *   admission 准入（会话准入、消息策略）
 *   command   命令（系统命令）
 *   process   处理（路由与处理器，含插件市场装上的处理器）
 *   respback  回复后（模型回落）
 *
 * errorBoundary（异常隔离）不设开关——它一旦关掉，异常会冒泡到 IM 长连接。
 */
export const PIPELINE_STAGE_DEFS: Array<{ id: string; label: string; desc: string }> = [
  { id: 'preproc', label: '预处理', desc: '消息去重、计算会话归属' },
  { id: 'admission', label: '准入', desc: '会话忙检查、消息策略（限速/敏感词/@规则）' },
  { id: 'command', label: '命令', desc: '系统命令（/帮助、/状态等）' },
  { id: 'process', label: '处理', desc: '按路由规则分发给处理器' },
  { id: 'respback', label: '回复后', desc: '规则处理器没答复时用模型兜底' },
];

/** 阶段 id 集合（归一化时用来剔除非阶段）。 */
export const PIPELINE_STAGE_IDS = new Set(PIPELINE_STAGE_DEFS.map((s) => s.id));

/** 新建 bot 的默认流水线配置（对齐 LangBot 的默认：未设置 group-context → member）。 */
export function defaultPipelineConfig(): PipelineConfig {
  return { ai: { runner: { 'group-context': 'member' } } };
}

/**
 * 归一化流水线配置：只保留白名单字段，非法值退回默认。
 *
 * 与 LangBot 的 pipeline-config-safety 同思路——配置里塞了什么键不该
 * 直接生效，未知键一律丢弃。
 */
export function normalizePipelineConfig(raw: unknown): PipelineConfig {
  const out: PipelineConfig = {};
  const src = raw && typeof raw === 'object' ? (raw as Record<string, unknown>) : {};
  const ai = src.ai && typeof src.ai === 'object' ? (src.ai as Record<string, unknown>) : {};
  const runner = ai.runner && typeof ai.runner === 'object' ? (ai.runner as Record<string, unknown>) : {};

  const groupContext = String(runner['group-context'] ?? '').trim();
  const normalizedRunner: PipelineRunnerConfig = {};
  if (groupContext === 'group' || groupContext === 'member') {
    normalizedRunner['group-context'] = groupContext;
  } else {
    normalizedRunner['group-context'] = 'member';
  }
  const expire = Number(runner['expire-time']);
  if (Number.isFinite(expire) && expire >= 0) normalizedRunner['expire-time'] = expire;

  out.ai = { runner: normalizedRunner };

  // 编排段：只保留已知阶段；没配的阶段默认启用。
  const rawStages = Array.isArray(src.stages) ? src.stages : [];
  const enabled = new Map<string, boolean>();
  for (const item of rawStages) {
    if (!item || typeof item !== 'object') continue;
    const s = item as Record<string, unknown>;
    const id = String(s.id ?? '').trim();
    if (!PIPELINE_STAGE_IDS.has(id)) continue;
    enabled.set(id, s.enabled !== false);
  }
  out.stages = PIPELINE_STAGE_DEFS.map((def) => ({
    id: def.id,
    enabled: enabled.has(def.id) ? enabled.get(def.id)! : true,
  }));

  // 编排段：处理器的启停与顺序。同 id 只留第一项，缺省启用、按出现顺序定序。
  const rawProcessors = Array.isArray(src.processors) ? src.processors : [];
  const seenProcessor = new Set<string>();
  const processors: PipelineProcessorConfig[] = [];
  rawProcessors.forEach((item, index) => {
    if (!item || typeof item !== 'object') return;
    const p = item as Record<string, unknown>;
    const id = String(p.id ?? '').trim();
    if (!id || seenProcessor.has(id)) return;
    seenProcessor.add(id);
    const order = Number(p.order);
    processors.push({
      id,
      enabled: p.enabled !== false,
      order: Number.isFinite(order) ? order : index,
    });
  });
  processors.sort((a, b) => a.order - b.order);
  out.processors = processors;
  return out;
}

/**
 * 阶段开关表（stage id → 是否启用）。
 *
 * 没配置阶段时全部启用——保持既有行为不变。
 */
export function stageFlagsOf(config: unknown): Record<string, boolean> {
  const stages = (config as PipelineConfig | undefined)?.stages;
  const out: Record<string, boolean> = {};
  for (const def of PIPELINE_STAGE_DEFS) out[def.id] = true;
  if (!Array.isArray(stages)) return out;
  for (const s of stages) {
    if (!s || !PIPELINE_STAGE_IDS.has(s.id)) continue;
    out[s.id] = s.enabled !== false;
  }
  return out;
}

/**
 * 处理器编排表（处理器 id → 是否参与分发）。
 *
 * 没配置编排表时全部参与——保持既有行为不变（路由命中即分发）。
 * 只有编排表里显式关掉的处理器才会被跳过。
 */
export function processorFlagsOf(config: unknown): Record<string, boolean> {
  const processors = (config as PipelineConfig | undefined)?.processors;
  const out: Record<string, boolean> = {};
  if (!Array.isArray(processors)) return out;
  for (const p of processors) {
    if (!p || !p.id) continue;
    out[p.id] = p.enabled !== false;
  }
  return out;
}

/**
 * 处理器编排顺序（处理器 id → 顺序）。
 *
 * 没配置编排表的处理器没有顺序值：调用顺序沿用路由命中顺序（既有行为）。
 */
export function processorOrderOf(config: unknown): Record<string, number> {
  const processors = (config as PipelineConfig | undefined)?.processors;
  const out: Record<string, number> = {};
  if (!Array.isArray(processors)) return out;
  for (const p of processors) {
    if (!p || !p.id) continue;
    out[p.id] = Number.isFinite(p.order) ? p.order : 0;
  }
  return out;
}

/**
 * 群聊上下文范围（对齐 LangBot 的 shares_group_context）。
 *
 * 只有显式配置为 'group' 才是整群共享；未配置 / 非法值一律按 'member'。
 */
export function groupContextOf(config: unknown): GroupContext {
  const runner = (config as PipelineConfig | undefined)?.ai?.runner;
  return runner?.['group-context'] === 'group' ? 'group' : 'member';
}

/**
 * 群成员独立会话的会话 id（对齐 LangBot 的 build_monitoring_session_id）。
 *
 * 格式：`groupmember_<群id长度>_<群id>_<成员id>`
 * 长度前缀让解析不依赖分隔符——群 id 本身可以含下划线。
 */
export function buildGroupMemberSessionId(groupId: string, senderId: string): string {
  const group = String(groupId ?? '');
  const sender = String(senderId ?? '').trim();
  if (!group || !sender) return `group_${group}`;
  return `groupmember_${group.length}_${group}_${sender}`;
}

/**
 * 解析群成员会话 id（对齐 LangBot 的 parse_group_member_id）。
 *
 * 返回 { groupId, senderId }；不是该形态返回 null。
 */
export function parseGroupMemberSessionId(
  sessionId: string,
): { groupId: string; senderId: string } | null {
  const raw = String(sessionId ?? '');
  if (!raw.startsWith('groupmember_')) return null;
  const rest = raw.slice('groupmember_'.length);
  const sep = rest.indexOf('_');
  if (sep <= 0) return null;
  const length = Number(rest.slice(0, sep));
  const payload = rest.slice(sep + 1);
  if (!Number.isInteger(length) || length < 0) return null;
  if (payload[length] !== '_') return null;
  const groupId = payload.slice(0, length);
  const senderId = payload.slice(length + 1);
  if (!groupId || !senderId) return null;
  return { groupId, senderId };
}
