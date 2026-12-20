/**
 * 消息生命周期 7 步图（对齐 LangBot 的 BotPluginsPanel 里的 LIFECYCLE_STEPS）。
 *
 * 上游的 7 步是：收到 → 命令 → 准入 → 回复前 → 处理 → 回复后 → 发送，
 * 每一格显示「在这一步起作用的已启用插件」。
 *
 * 本项目的插件市场里，插件＝本部署已注册的处理器，安装后作为路由目标
 * 落在「处理」这一步。插件钩子那两步（回复前 / 回复后）本项目没有对应实现，
 * 于是这两格如实显示「没有启用的插件」，其余各格填本项目真实的数据：
 * 适配器、启用的系统命令、消息策略准入、路由命中的处理器、出口策略。
 */

/** 7 个步骤（顺序与 LangBot 一致）。 */
export const LIFECYCLE_STEPS = [
  'received',
  'command',
  'admission',
  'before',
  'process',
  'after',
  'send',
];

/** 步骤中文名（对齐 LangBot 的 bots.pluginHooks.steps.*）。 */
export const LIFECYCLE_STEP_LABELS = {
  received: '收到',
  command: '命令',
  admission: '准入',
  before: '回复前',
  process: '处理',
  after: '回复后',
  send: '发送',
};

/** 步骤对应的 Element Plus 图标名。 */
export const LIFECYCLE_STEP_ICONS = {
  received: 'Message',
  command: 'Monitor',
  admission: 'Lock',
  before: 'MagicStick',
  process: 'Cpu',
  after: 'ChatDotRound',
  send: 'Promotion',
};

/** 事件 → 所属步骤（对齐 LangBot 的 EVENT_STEP）。 */
export const EVENT_STEP = {
  GroupMessageReceived: 'received',
  PersonMessageReceived: 'received',
  GroupCommandSent: 'command',
  PersonCommandSent: 'command',
  GroupNormalMessageReceived: 'before',
  PersonNormalMessageReceived: 'before',
  PromptPreProcessing: 'before',
  NormalMessageResponded: 'after',
};

/** 某个事件属于哪一步；只是观察的平台事件返回 null（与 LangBot 一致）。 */
export function eventStep(event) {
  return EVENT_STEP[event] || null;
}

/** 某条命令是否启用（已保存的覆盖优先，否则用命令自身的默认值）。 */
function commandEnabled(command, settings) {
  const stored = settings?.builtin?.[command?.name];
  return stored?.enabled ?? command?.defaultEnabled ?? true;
}

/** 准入这一步在起作用的东西（消息策略的 trigger / safety 段）。 */
export function describeAdmission(policy) {
  const items = [];
  if (!policy) return { items, empty: '没有配置消息策略' };
  const trigger = policy.trigger || {};
  const safety = policy.safety || {};
  const access = trigger['access-control'] || {};
  const group = trigger['group-respond-rules'] || {};
  const ignore = trigger['ignore-rules'] || {};
  const filter = safety['content-filter'] || {};
  const rate = safety['rate-limit'] || {};

  if (access.mode === 'whitelist') {
    items.push({ name: '白名单准入', detail: `${(access.whitelist || []).length} 条` });
  } else if (access.mode === 'blacklist') {
    items.push({ name: '黑名单准入', detail: `${(access.blacklist || []).length} 条` });
  }
  if (group.at) items.push({ name: '群内 @ 才回复', detail: '' });
  if ((group.prefix || []).length) items.push({ name: '群内前缀', detail: group.prefix.join(' ') });
  if ((ignore.prefix || []).length || (ignore.regexp || []).length) {
    items.push({ name: '忽略规则', detail: '' });
  }
  if (filter['check-sensitive-words']) items.push({ name: '敏感词过滤', detail: '' });
  if (rate.enabled) {
    items.push({
      name: '限速',
      detail: `${rate['window-length'] || 0} 秒内 ${rate.limitation || 0} 条`,
    });
  }
  return { items, empty: '准入不做任何限制' };
}

/** 发送这一步在起作用的东西（消息策略的 output 段）。 */
export function describeOutput(policy) {
  const items = [];
  if (!policy) return { items, empty: '没有配置消息策略' };
  const output = policy.output || {};
  const misc = output.misc || {};
  const conversion = output['message-conversion'] || {};
  const delay = output['force-delay'] || {};

  if (misc['at-sender']) items.push({ name: '回复时 @ 发送者', detail: '' });
  if (misc['quote-origin']) items.push({ name: '引用原消息', detail: '' });
  if (conversion.strategy && conversion.strategy !== 'none') {
    items.push({ name: '消息转换', detail: conversion.strategy });
  }
  if (Number(delay.min) > 0 || Number(delay.max) > 0) {
    items.push({ name: '强制延迟', detail: `${delay.min || 0}–${delay.max || 0} 秒` });
  }
  if (misc['exception-handling']) {
    items.push({ name: '异常处理', detail: misc['exception-handling'] });
  }
  return { items, empty: '发送不做额外处理' };
}

/**
 * 生成 7 步图的数据。
 *
 * @param {object} input
 * @param {string} input.adapterLabel 当前适配器显示名
 * @param {object} input.commandSettings 命令设置（prefixes / builtin）
 * @param {Array}  input.commands 内置命令目录
 * @param {object} input.policy 消息策略
 * @param {Array}  input.bindings 路由规则
 * @returns {Array} 每步 { key, label, icon, caption, items, empty }
 */
export function buildLifecycleSteps(input = {}) {
  const {
    adapterLabel = '',
    commandSettings = {},
    commands = [],
    policy = null,
    bindings = [],
  } = input;

  const prefixes = (commandSettings.prefixes || ['/']).join(' ');
  const enabledCommands = (commands || []).filter((c) => commandEnabled(c, commandSettings));
  const admission = describeAdmission(policy);
  const output = describeOutput(policy);
  const processors = (bindings || [])
    .filter((b) => b && b.enabled !== false)
    .map((b) => b.target_name || b.target_uuid)
    .filter(Boolean);

  return [
    {
      key: 'received',
      label: LIFECYCLE_STEP_LABELS.received,
      icon: LIFECYCLE_STEP_ICONS.received,
      caption: '',
      items: adapterLabel ? [{ name: adapterLabel, detail: '渠道适配器' }] : [],
      empty: '还没选适配器',
    },
    {
      key: 'command',
      label: LIFECYCLE_STEP_LABELS.command,
      icon: LIFECYCLE_STEP_ICONS.command,
      caption: prefixes,
      items: enabledCommands.map((c) => ({ name: `/${c.name}`, detail: c.description || '' })),
      empty: '没有启用的系统命令',
    },
    {
      key: 'admission',
      label: LIFECYCLE_STEP_LABELS.admission,
      icon: LIFECYCLE_STEP_ICONS.admission,
      caption: '消息策略',
      items: admission.items,
      empty: admission.empty,
    },
    {
      key: 'before',
      label: LIFECYCLE_STEP_LABELS.before,
      icon: LIFECYCLE_STEP_ICONS.before,
      caption: '',
      items: [],
      empty: '没有启用的插件',
    },
    {
      key: 'process',
      label: LIFECYCLE_STEP_LABELS.process,
      icon: LIFECYCLE_STEP_ICONS.process,
      caption: processors.join(' / '),
      items: processors.map((name) => ({ name, detail: '路由处理器' })),
      empty: '没有路由规则命中',
    },
    {
      key: 'after',
      label: LIFECYCLE_STEP_LABELS.after,
      icon: LIFECYCLE_STEP_ICONS.after,
      caption: '',
      items: [],
      empty: '没有启用的插件',
    },
    {
      key: 'send',
      label: LIFECYCLE_STEP_LABELS.send,
      icon: LIFECYCLE_STEP_ICONS.send,
      caption: '消息策略',
      items: output.items,
      empty: output.empty,
    },
  ];
}
