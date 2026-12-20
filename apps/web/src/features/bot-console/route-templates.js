/**
 * 路由规则的「添加行为」常用场景模板（对齐 LangBot 的 BEHAVIOR_PRESETS）。
 *
 * LangBot 的 5 个预设与事件一一对应：
 *   回复收到的消息 → message.received
 *   欢迎新成员     → group.member_joined
 *   处理成员离群   → group.member_left
 *   审核好友请求   → friend.request_received
 *   处理群管理事件 → group.member_banned
 *
 * 模板可能一次生成多条规则：LangBot 的「回复收到的消息」= 私聊直接处理 +
 * 群聊仅在 @ 本机器人时处理，与本项目的默认两条规则一致。
 */

/**
 * 模板定义。rules() 返回的是「规则骨架」（不含 id / target / order），
 * 由 buildTemplateRules 补齐，避免把目标处理器写死在模板里。
 */
export const ROUTE_TEMPLATES = [
  {
    key: 'reply',
    label: '回复收到的消息',
    description: '私聊直接处理；群聊仅处理 @ 本机器人的消息。',
    event: 'message.received',
    rules: () => ([
      {
        event_pattern: 'message.received',
        filters: [{ field: 'chat_type', operator: 'eq', value: 'person' }],
        description: '私聊消息',
      },
      {
        event_pattern: 'message.received',
        filters: [
          { field: 'chat_type', operator: 'eq', value: 'group' },
          { field: 'is_at_bot', operator: 'eq', value: true },
        ],
        description: '群聊中 @ 机器人的消息',
      },
    ]),
  },
  {
    key: 'welcome',
    label: '欢迎新成员',
    description: '有人加入群组时运行处理器。',
    event: 'group.member_joined',
    rules: () => ([{
      event_pattern: 'group.member_joined',
      filters: [],
      description: '欢迎新成员',
    }]),
  },
  {
    key: 'leave',
    label: '处理成员离群',
    description: '有人离开或被移出群组时运行处理器。',
    event: 'group.member_left',
    rules: () => ([{
      event_pattern: 'group.member_left',
      filters: [],
      description: '处理成员离群',
    }]),
  },
  {
    key: 'friend',
    label: '审核好友请求',
    description: '把新的好友请求交给处理器。',
    event: 'friend.request_received',
    rules: () => ([{
      event_pattern: 'friend.request_received',
      filters: [],
      description: '审核好友请求',
    }]),
  },
  {
    key: 'group-admin',
    label: '处理群管理事件',
    description: '群成员受到限制时运行处理器。',
    event: 'group.member_banned',
    rules: () => ([{
      event_pattern: 'group.member_banned',
      filters: [],
      description: '处理群管理事件',
    }]),
  },
];

/**
 * 模板所需事件是否都被当前适配器支持。
 * @param {string} key 模板 key
 * @param {string[]} events 当前适配器支持的事件
 */
export function templateAvailable(key, events = []) {
  const t = ROUTE_TEMPLATES.find((x) => x.key === key);
  if (!t) return false;
  return t.rules().every((r) => events.includes(r.event_pattern));
}

/**
 * 把模板展开成完整规则（补 id / 目标 / 排序）。
 * @param {string} key 模板 key
 * @param {{targets?: Array<{id: string, name: string}>, baseOrder?: number, idPrefix?: string}} opts
 */
export function buildTemplateRules(key, opts = {}) {
  const t = ROUTE_TEMPLATES.find((x) => x.key === key);
  if (!t) return [];
  const targets = opts.targets || [];
  const baseOrder = Number.isFinite(opts.baseOrder) ? opts.baseOrder : 0;
  const prefix = opts.idPrefix || `route-${Date.now()}`;
  return t.rules().map((r, i) => ({
    id: `${prefix}-${i}`,
    event_pattern: r.event_pattern,
    target_type: 'processor',
    target_uuid: targets[0]?.id || '',
    target_name: targets[0]?.name || '',
    filters: r.filters,
    priority: 0,
    enabled: true,
    description: r.description,
    order: baseOrder + i,
  }));
}
