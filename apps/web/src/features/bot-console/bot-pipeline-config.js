/**
 * 流水线配置模型（与后端 bot-pipeline-config.ts 同口径）。
 *
 * 落地两项：
 *   ai.runner.group-context —— 群聊上下文是「按成员独立」还是「整群共享」；
 *   stages[]               —— 编排段各处理阶段是否启用。
 * 取值与 LangBot 一致：'member' = 群内每个成员各有独立上下文（默认），
 * 'group' = 整群共享一份上下文。
 */

/** 群聊上下文范围。 */
export const GROUP_CONTEXT_OPTIONS = [
  {
    value: 'member',
    label: '群成员独立上下文',
    hint: '群内每个成员各自一份上下文，互不干扰。',
  },
  {
    value: 'group',
    label: '整群共享上下文',
    hint: '群内所有人共用一份上下文，成员之间能看到彼此的对话。',
  },
];

/**
 * 流水线阶段目录（与后端 PIPELINE_STAGE_DEFS 同口径）。
 *
 * 阶段对应本项目消息管线里的中间件；errorBoundary 不设开关——
 * 关掉后异常会冒泡到 IM 长连接。
 */
export const PIPELINE_STAGE_DEFS = [
  { id: 'preproc', label: '预处理', desc: '消息去重、计算会话归属' },
  { id: 'admission', label: '准入', desc: '会话忙检查、消息策略（限速/敏感词/@规则）' },
  { id: 'command', label: '命令', desc: '系统命令（/帮助、/状态等）' },
  { id: 'process', label: '处理', desc: '按路由规则分发给处理器' },
  { id: 'respback', label: '回复后', desc: '规则处理器没答复时用模型兜底' },
];

/** 阶段 id 集合。 */
export const PIPELINE_STAGE_IDS = new Set(PIPELINE_STAGE_DEFS.map((s) => s.id));

/**
 * 处理器编排表归一化（与后端 normalizePipelineConfig 同口径）。
 *
 * 编排表 = 这台机器人参与消息处理的处理器与顺序
 * （对齐 LangBot 流水线上的 extensions_preferences.plugins 与 stages 实例顺序）：
 * 同 id 只留第一项，缺省启用，按 order 升序。
 */
export function normalizeProcessors(raw) {
  const list = Array.isArray(raw) ? raw : [];
  const seen = new Set();
  const out = [];
  list.forEach((item, index) => {
    if (!item || typeof item !== 'object') return;
    const id = String(item.id || '').trim();
    if (!id || seen.has(id)) return;
    seen.add(id);
    const order = Number(item.order);
    out.push({ id, enabled: item.enabled !== false, order: Number.isFinite(order) ? order : index });
  });
  out.sort((a, b) => a.order - b.order);
  return out;
}

/** 处理器启用表（id → 是否参与分发）；没配置时全部参与。 */
export function processorFlagsOf(config) {
  const out = {};
  for (const p of normalizeProcessors(config?.processors)) out[p.id] = p.enabled !== false;
  return out;
}

/** 处理器顺序表（id → order）；没配置的沿用路由命中顺序。 */
export function processorOrderOf(config) {
  const out = {};
  for (const p of normalizeProcessors(config?.processors)) out[p.id] = p.order;
  return out;
}

/** 默认流水线配置（对齐 LangBot：未配置 group-context 时按 member 处理）。 */
export function defaultPipelineConfig() {
  return { ai: { runner: { 'group-context': 'member' } } };
}

/** 归一化：非法值退回默认，未知键丢弃。 */
export function normalizePipelineConfig(raw) {
  const src = raw && typeof raw === 'object' ? raw : {};
  const ai = src.ai && typeof src.ai === 'object' ? src.ai : {};
  const runner = ai.runner && typeof ai.runner === 'object' ? ai.runner : {};
  const gc = String(runner['group-context'] ?? '').trim();
  const out = {
    ai: {
      runner: {
        'group-context': gc === 'group' || gc === 'member' ? gc : 'member',
      },
    },
  };
  const expire = Number(runner['expire-time']);
  if (Number.isFinite(expire) && expire >= 0) out.ai.runner['expire-time'] = expire;

  // 编排段：只保留已知阶段；没配的阶段默认启用。
  const rawStages = Array.isArray(src.stages) ? src.stages : [];
  const enabled = new Map();
  for (const item of rawStages) {
    if (!item || typeof item !== 'object') continue;
    const id = String(item.id ?? '').trim();
    if (!PIPELINE_STAGE_IDS.has(id)) continue;
    enabled.set(id, item.enabled !== false);
  }
  out.stages = PIPELINE_STAGE_DEFS.map((def) => ({
    id: def.id,
    enabled: enabled.has(def.id) ? enabled.get(def.id) : true,
  }));
  // 编排段：处理器启停与顺序。
  out.processors = normalizeProcessors(src.processors);
  return out;
}

/** 阶段开关表（没配置视为全部启用）。 */
export function stageFlagsOf(config) {
  const out = {};
  for (const def of PIPELINE_STAGE_DEFS) out[def.id] = true;
  const stages = config?.stages;
  if (!Array.isArray(stages)) return out;
  for (const s of stages) {
    if (!s || !PIPELINE_STAGE_IDS.has(s.id)) continue;
    out[s.id] = s.enabled !== false;
  }
  return out;
}

/** 读取群聊上下文范围（未配置一律 member，与 LangBot 的 shares_group_context 一致）。 */
export function groupContextOf(config) {
  const runner = config?.ai?.runner;
  return runner?.['group-context'] === 'group' ? 'group' : 'member';
}

/** 会话 id 预览：让用户在配置前就看到会话归属会怎么变。 */
export function sessionIdPreview({ chatType = 'group', groupId = '', senderId = '', config = null } = {}) {
  if (chatType !== 'group') return `person_${senderId || 'unknown'}`;
  const group = groupId || 'unknown';
  if (groupContextOf(config) === 'group') return `group_${group}`;
  const sender = String(senderId || '').trim() || 'unknown';
  return `groupmember_${group.length}_${group}_${sender}`;
}

/**
 * 会话 id 的形态模板（不含具体群号/成员号）。
 *
 * 界面上没有真实会话可查，给模板比给一个编出来的 ID 更诚实。
 */
export function sessionIdTemplate(groupContext = 'member') {
  return groupContext === 'group'
    ? 'group_<群ID>'
    : 'groupmember_<群ID长度>_<群ID>_<成员ID>';
}
