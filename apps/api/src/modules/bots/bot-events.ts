/**
 * 事件目录与路由过滤字段目录（对齐 LangBot）。
 *
 * 为什么要有这份目录：路由规则要能选事件、要能配触发条件，前提是后端能回答
 * 「有哪些事件、叫什么、能按哪些字段过滤」。LangBot 的事件名来自平台 manifest
 * （已由 gen-langbot-fields.mjs 生成到 langbot-adapters.generated.ts），
 * 事件的中文名与描述、以及过滤字段/操作符表则只在前端 i18n 里，后端拿不到。
 * 这里把二者合并成后端单一来源，前端通过 GET api/bot/events 取用，
 * 避免前后端各维护一份、久了就对不上。
 *
 * 文案与 LangBot web/src/i18n/locales/zh-Hans.ts 的 bots.eventNames /
 * bots.eventDescriptions 保持一致（本项目未做多语言，先落中文）。
 */

/**
 * 事件命名空间：LangBot 用点分命名空间组织事件，支持 `message.*` 这类通配。
 *
 * 标签与描述取 LangBot zh-Hans 的 `bots.eventGroupNames` 与
 * `bots.eventDescriptions.namespace_*` 原文，保证前后端与上游文案一致。
 * LangBot 没有单独命名的命名空间（wecombot / dingtalk / interaction / schedule）
 * 是本项目渠道扩展带来的，保留中文标签以免下拉里出现英文。
 */
export const EVENT_NAMESPACES = [
  { key: 'message', label: '消息', description: '匹配消息接收、编辑、删除和表态事件。' },
  { key: 'group', label: '群组', description: '匹配群成员变动、群信息更新等群组事件。' },
  { key: 'bot', label: '机器人状态', description: '匹配机器人入群、退群、禁言和解除禁言等状态事件。' },
  { key: 'friend', label: '好友', description: '匹配好友请求、好友添加成功等好友关系事件。' },
  { key: 'feedback', label: '反馈', description: '匹配平台或用户反馈事件。' },
  { key: 'platform', label: '平台', description: '匹配适配器提供的平台专属事件。' },
  { key: 'wecomcs', label: '企业微信客服', description: '匹配所有企业微信客服事件。' },
  { key: 'wecombot', label: '企业微信', description: '匹配企业微信智能机器人的会话与卡片交互事件。' },
  { key: 'dingtalk', label: '钉钉', description: '匹配钉钉卡片交互事件。' },
  { key: 'schedule', label: '定时任务', description: '匹配定时任务、会话提醒到点等事件。' },
] as const;

/** 兜底事件模式「*」的中文名（对齐 LangBot bots.eventWildcard）。 */
export const EVENT_WILDCARD_LABEL = '全部事件';

export interface BotEventDef {
  /** 事件原始名（LangBot 的事件 key，如 message.received）。 */
  key: string;
  label: string;
  description: string;
  /** 所属命名空间（点分名的第一段）。 */
  namespace: string;
}

/**
 * 事件目录。键与 LangBot 的事件名一一对应；平台是否支持该事件由
 * 各适配器 manifest 的 supported_events 决定，见 langbot-adapters.generated.ts。
 */
export const BOT_EVENT_CATALOG: BotEventDef[] = [
  {
    key: 'message.received', label: '收到消息', namespace: 'message',
    description: '用户或群组向机器人发送新消息。',
  },
  {
    key: 'message.edited', label: '消息被编辑', namespace: 'message',
    description: '平台通知已有消息内容发生变更。',
  },
  {
    key: 'message.deleted', label: '消息被删除', namespace: 'message',
    description: '平台通知已有消息被删除。',
  },
  {
    key: 'message.reaction', label: '消息表态', namespace: 'message',
    description: '用户对消息添加或移除表态。',
  },
  {
    key: 'feedback.received', label: '收到反馈', namespace: 'feedback',
    description: '收到来自平台或用户的反馈事件。',
  },
  {
    key: 'friend.request_received', label: '收到好友请求', namespace: 'friend',
    description: '有人请求添加机器人为好友。',
  },
  {
    key: 'friend.added', label: '好友添加成功', namespace: 'friend',
    description: '好友关系建立成功。',
  },
  {
    key: 'friend.removed', label: '好友被删除', namespace: 'friend',
    description: '好友关系被解除。',
  },
  {
    key: 'group.member_joined', label: '成员加入群组', namespace: 'group',
    description: '有成员加入机器人所在群组。',
  },
  {
    key: 'group.member_left', label: '成员离开群组', namespace: 'group',
    description: '有成员离开机器人所在群组。',
  },
  {
    key: 'group.info_updated', label: '群信息更新', namespace: 'group',
    description: '群名称、群主等群资料发生变更。',
  },
  {
    key: 'group.member_banned', label: '成员被封禁', namespace: 'group',
    description: '群成员被封禁或移出。',
  },
  {
    key: 'bot.invited_to_group', label: '机器人被邀入群', namespace: 'bot',
    description: '机器人被邀请加入群组。',
  },
  {
    key: 'bot.removed_from_group', label: '机器人被移出群', namespace: 'bot',
    description: '机器人被移出群组。',
  },
  {
    key: 'bot.muted', label: '机器人被禁言', namespace: 'bot',
    description: '机器人在群组中被禁言。',
  },
  {
    key: 'bot.unmuted', label: '机器人被解除禁言', namespace: 'bot',
    description: '机器人在群组中解除禁言。',
  },
  {
    key: 'dingtalk.card_action', label: '钉钉卡片交互', namespace: 'dingtalk',
    description: '用户点击或提交钉钉卡片；反馈和受管理的表单回调单独处理。',
  },
  {
    key: 'wecombot.enter_chat', label: '用户进入机器人会话', namespace: 'wecombot',
    description: '用户进入机器人会话，可用于欢迎和引导流程。',
  },
  {
    key: 'wecombot.template_card_event', label: '模板卡片交互', namespace: 'wecombot',
    description: '用户点击或提交模板卡片；已有交互表单的回调单独处理。',
  },
  {
    key: 'platform.specific', label: '平台特定事件', namespace: 'platform',
    description: '适配器保留的平台专属事件。',
  },
  {
    key: 'schedule.triggered', label: '定时任务触发', namespace: 'schedule',
    description: '定时任务或会话提醒到点，机器人在会话里主动发言。',
  },
  {
    key: 'wecomcs.enter_session', label: '客户进入会话', namespace: 'wecomcs',
    description: '客户通过客服链接进入会话，可获取来源和欢迎语凭据。',
  },
  {
    key: 'wecomcs.msg_send_fail', label: '客服消息发送失败', namespace: 'wecomcs',
    description: '微信通知客服消息发送失败，包含消息 ID 和失败类型。',
  },
  {
    key: 'wecomcs.servicer_status_change', label: '接待人员状态变更', namespace: 'wecomcs',
    description: '接待人员开始、停止接待或暂时挂起。',
  },
  {
    key: 'wecomcs.session_status_change', label: '客服会话状态变更', namespace: 'wecomcs',
    description: '人工客服接入、转接、结束或重新接入会话。',
  },
  {
    key: 'wecomcs.reject_customer_msg_switch_change', label: '拒收客户消息设置变更', namespace: 'wecomcs',
    description: '接待人员开启或取消拒收客户消息。',
  },
];

const EVENT_BY_KEY = new Map(BOT_EVENT_CATALOG.map((e) => [e.key, e]));

/** 事件中文名；未知事件回退成原始名（自定义事件）。 */
export function eventLabel(key: string): string {
  if (key === '*') return EVENT_WILDCARD_LABEL;
  return EVENT_BY_KEY.get(key)?.label || key;
}

/** 事件中文描述；未知事件给出兜底文案。 */
export function eventDescription(key: string): string {
  return EVENT_BY_KEY.get(key)?.description || '自定义或暂未提供说明的事件。';
}

/** 事件所属命名空间。 */
export function eventNamespace(key: string): string {
  return EVENT_BY_KEY.get(key)?.namespace || (key.split('.')[0] || 'platform');
}

/** 路由过滤操作符（对齐 LangBot FilterOperator）。 */
export const ROUTE_FILTER_OPERATORS = [
  { key: 'eq', label: '等于' },
  { key: 'neq', label: '不等于' },
  { key: 'contains', label: '包含' },
  { key: 'not_contains', label: '不包含' },
  { key: 'starts_with', label: '前缀匹配' },
  { key: 'regex', label: '正则匹配' },
] as const;

export type RouteFilterOperator = (typeof ROUTE_FILTER_OPERATORS)[number]['key'];

/** 消息元素类型（LangBot 的 ELEMENTS）。 */
export const MESSAGE_ELEMENT_TYPES = [
  { key: 'Image', label: '图片' },
  { key: 'Voice', label: '语音' },
  { key: 'File', label: '文件' },
  { key: 'Forward', label: '转发' },
  { key: 'Face', label: '表情' },
  { key: 'At', label: '@某人' },
  { key: 'AtAll', label: '@全体' },
  { key: 'Quote', label: '引用' },
] as const;

/**
 * 路由过滤字段（对齐 LangBot FilterField + OPERATORS_BY_FIELD）。
 *
 * valueType 决定前端用哪种控件：boolean → 开关，enum → 下拉，string → 文本框。
 */
export const ROUTE_FILTER_FIELDS = [
  {
    key: 'is_at_bot', label: '是否 @ 本机器人', valueType: 'boolean', defaultValue: true,
    operators: ['eq', 'neq'] as RouteFilterOperator[],
  },
  {
    key: 'chat_type', label: '会话类型', valueType: 'enum', defaultValue: 'person',
    options: [{ key: 'person', label: '私聊' }, { key: 'group', label: '群聊' }],
    operators: ['eq', 'neq'] as RouteFilterOperator[],
  },
  {
    key: 'chat_id', label: '会话 ID', valueType: 'string', defaultValue: '',
    operators: ['eq', 'neq', 'contains', 'not_contains', 'regex'] as RouteFilterOperator[],
  },
  {
    key: 'message_text', label: '消息文本', valueType: 'string', defaultValue: '',
    operators: ['contains', 'not_contains', 'eq', 'neq', 'starts_with', 'regex'] as RouteFilterOperator[],
  },
  {
    key: 'message_element_types', label: '消息元素', valueType: 'enum_multi', defaultValue: [],
    options: MESSAGE_ELEMENT_TYPES.map((e) => ({ key: e.key, label: e.label })),
    operators: ['contains', 'not_contains'] as RouteFilterOperator[],
  },
] as const;

export type RouteFilterFieldKey = (typeof ROUTE_FILTER_FIELDS)[number]['key'];

const FILTER_FIELD_BY_KEY = new Map(ROUTE_FILTER_FIELDS.map((f) => [f.key, f]));

/** 过滤字段是否为已知字段（后端校验白名单用）。 */
export function isKnownFilterField(field: string): boolean {
  return FILTER_FIELD_BY_KEY.has(field as RouteFilterFieldKey);
}

/** 过滤字段允许的操作符。 */
export function filterFieldOperators(field: string): readonly RouteFilterOperator[] {
  return FILTER_FIELD_BY_KEY.get(field as RouteFilterFieldKey)?.operators ?? [];
}

/** 操作符在该字段上是否可用（前端切换字段时重置操作符）。 */
export function isOperatorAllowed(field: string, operator: string): boolean {
  return filterFieldOperators(field).includes(operator as RouteFilterOperator);
}

/** 命名空间分组的事件清单：供「支持的事件」弹窗按组展示。 */
export function groupEventsByNamespace(events: string[]): Array<{
  namespace: string;
  label: string;
  description: string;
  events: Array<{ key: string; label: string; description: string }>;
}> {
  const known = events.filter((e) => EVENT_BY_KEY.has(e));
  const out: Array<{
    namespace: string;
    label: string;
    description: string;
    events: Array<{ key: string; label: string; description: string }>;
  }> = [];
  for (const ns of EVENT_NAMESPACES) {
    const items = known
      .filter((e) => eventNamespace(e) === ns.key)
      .map((e) => ({ key: e, label: eventLabel(e), description: eventDescription(e) }));
    if (!items.length) continue;
    out.push({
      namespace: ns.key,
      label: ns.label,
      description: ns.description,
      events: items,
    });
  }
  // 未知事件（自定义事件）单独归组，避免被丢掉。
  const custom = events.filter((e) => !EVENT_BY_KEY.has(e));
  if (custom.length) {
    out.push({
      namespace: 'custom',
      label: '自定义',
      description: '自定义或暂未提供说明的事件。',
      events: custom.map((e) => ({ key: e, label: e, description: eventDescription(e) })),
    });
  }
  return out;
}

/* ══════════════════════════════════════════════════════════════════
   事件模式（event pattern）工具：与 LangBot 的 RuntimeBot 同口径
   ══════════════════════════════════════════════════════════════════ */

/**
 * 事件模式是否覆盖给定事件类型（对齐 LangBot `_match_event_pattern`）。
 *
 * - `*` 覆盖全部事件；
 * - `ns.*` 覆盖 `ns.` 前缀的全部事件；
 * - 其余为精确匹配。
 */
export function eventPatternMatches(eventType: string, pattern: string): boolean {
  if (!eventType || !pattern) return false;
  if (pattern === '*') return true;
  if (pattern.endsWith('.*')) return eventType.startsWith(`${pattern.slice(0, -2)}.`);
  return eventType === pattern;
}

/**
 * 事件模式的覆盖关系（对齐 LangBot 前端 `eventPatternCovers`）：
 * supported 是否覆盖 required。
 */
export function eventPatternCovers(supported: string, required: string): boolean {
  if (supported === '*' || supported === required) return true;
  return supported.endsWith('.*') && required.startsWith(supported.slice(0, -1));
}

/** 事件模式所属命名空间（`*` 单独成组）。 */
export function eventNamespaceOf(pattern: string): string {
  if (!pattern) return '';
  return pattern === '*' ? '*' : pattern.split('.')[0] || pattern;
}

/**
 * 可选的命名空间通配（对齐 LangBot `eventNamespaces`）：
 * 只有同一命名空间下有 2 个以上事件时，才提供 `ns.*` 通配。
 */
export function eventNamespacesOf(events: string[]): string[] {
  const counts = new Map<string, number>();
  for (const e of Array.isArray(events) ? events : []) {
    if (!e || e === '*' || e.endsWith('.*')) continue;
    const ns = eventNamespaceOf(e);
    counts.set(ns, (counts.get(ns) || 0) + 1);
  }
  return Array.from(counts.entries())
    .filter(([, n]) => n >= 2)
    .map(([ns]) => `${ns}.*`)
    .sort();
}

/** 事件模式的中文名（对齐 LangBot `eventPatternLabel`）。 */
export function eventPatternLabel(pattern: string): string {
  if (pattern === '*') return EVENT_WILDCARD_LABEL;
  if (pattern.endsWith('.*')) return pattern;
  return eventLabel(pattern);
}

/** 事件模式的说明（对齐 LangBot `eventPatternDescription`）。 */
export function eventPatternDescription(pattern: string): string {
  if (pattern === '*') return '匹配此适配器收到的全部事件。';
  if (pattern.endsWith('.*')) {
    const ns = pattern.slice(0, -2);
    const def = (EVENT_NAMESPACES as readonly { key: string; label: string; description: string }[])
      .find((n) => n.key === ns);
    return def?.description || `匹配所有${def?.label || ns}事件。`;
  }
  return eventDescription(pattern);
}

/**
 * 每个事件可用的路由过滤字段（对齐 LangBot `route_filter_fields`，裁剪到本项目白名单）。
 *
 * LangBot 依据各事件的 SDK 模型字段推导：消息类事件才带 message_chain，
 * 因此 message_text / message_element_types / is_at_bot 只有消息事件可用；
 * 带 group 的事件才能推出 chat_type。
 */
const EVENT_FILTER_FIELDS: Record<string, string[]> = {
  'message.received': ['chat_id', 'chat_type', 'is_at_bot', 'message_element_types', 'message_text'],
  'message.edited': ['chat_id', 'chat_type'],
  'message.deleted': ['chat_id', 'chat_type'],
  'message.reaction': ['chat_id', 'chat_type'],
  'group.member_joined': ['chat_type'],
  'group.member_left': ['chat_type'],
  'group.member_banned': ['chat_type'],
  'group.info_updated': ['chat_type'],
  'bot.invited_to_group': ['chat_type'],
  'bot.removed_from_group': ['chat_type'],
  'bot.muted': ['chat_type'],
  'bot.unmuted': ['chat_type'],
};

/**
 * 某事件模式可用的过滤字段（对齐 LangBot `route_filter_fields`）。
 *
 * 返回 null 表示没有任何标准事件命中该模式（此时不能判定未知字段）。
 */
export function routeFilterFields(eventPattern: string): string[] | null {
  const pattern = String(eventPattern || '');
  const fields = new Set<string>();
  let matched = false;
  for (const [eventType, list] of Object.entries(EVENT_FILTER_FIELDS)) {
    if (!eventPatternMatches(eventType, pattern)) continue;
    matched = true;
    for (const f of list) fields.add(f);
  }
  return matched ? Array.from(fields).sort() : null;
}

/**
 * 规则里用到的、该事件没有的过滤字段（对齐 LangBot `unknown_filter_fields`）。
 * 点分路径只看第一段。
 */
export function unknownFilterFields(
  binding: { event_pattern?: string; filters?: Array<{ field?: string; path?: string }> },
  eventType?: string,
): string[] {
  const available = routeFilterFields(eventType || binding.event_pattern || '');
  if (available === null || !Array.isArray(binding.filters)) return [];
  const out: string[] = [];
  for (const f of binding.filters) {
    // 兼容 field / path 两种写法（对齐 LangBot botmgr.py:360）。
    const field = String(f?.field || f?.path || '').trim();
    const head = field.split('.', 1)[0];
    if (head && !available.includes(head) && !out.includes(head)) out.push(head);
  }
  return out;
}

/**
 * 未知字段原因文案（对齐 LangBot `describe_unknown_filter_fields`）。
 *
 * 不只列出未知字段，还列出该事件可用的字段清单，便于前端/用户直接修正规则。
 */
export function describeUnknownFilterFields(unknown: string[], eventPattern: string): string {
  const available = routeFilterFields(eventPattern) || [];
  return (
    `Unknown route filter field(s) ${unknown.join(', ')} for ${eventPattern}. `
    + `Available fields: ${available.join(', ')}`
  );
}
