/**
 * 平台事件调试（对齐 LangBot 的 AdapterEventDebugDialog）。
 *
 * 口径要点（与 LangBot 保持一致）：
 *  - 轮询间隔 1200ms，请求 { from_index: -1, max_count: 100 }；
 *  - 首轮只记基线（当前最大 seq_id），之后只取 seq_id 更大的日志；
 *  - 只认 metadata.kind === 'adapter_event_received' 的日志；
 *  - 最多保留 50 条，按 seq_id 降序；
 *  - 事件预览优先找 message_text / text / action；
 *  - 事件标签/说明复用 LangBot 的 eventPatternLabel/eventPatternDescription
 *    语义（中文文案取自 zh-Hans.ts 的 eventNames / eventDescriptions）。
 */

/** 轮询间隔（毫秒）。 */
export const POLL_INTERVAL_MS = 1200;

/** 弹窗内最多保留的事件条数。 */
export const MAX_VISIBLE_EVENTS = 50;

/** 适配器原始事件在 metadata 里的 kind 值（与后端一致）。 */
export const ADAPTER_EVENT_METADATA_KIND = 'adapter_event_received';

/** 事件组中文名（对齐 zh-Hans.ts bots.eventGroupNames）。 */
export const EVENT_GROUP_NAMES = {
  wecomcs: '企业微信客服',
  bot: '机器人状态',
  feedback: '反馈',
  friend: '好友',
  group: '群组',
  message: '消息',
  platform: '平台',
};

/** 事件名中文映射（对齐 zh-Hans.ts bots.eventNames，键为点号转下划线）。 */
export const EVENT_NAMES = {
  wecombot_enter_chat: '用户进入机器人会话',
  wecombot_template_card_event: '模板卡片交互',
  dingtalk_card_action: '钉钉卡片交互',
  wecomcs_enter_session: '客户进入会话',
  wecomcs_msg_send_fail: '客服消息发送失败',
  wecomcs_servicer_status_change: '接待人员状态变更',
  wecomcs_session_status_change: '客服会话状态变更',
  wecomcs_reject_customer_msg_switch_change: '拒收客户消息设置变更',
  message_received: '收到消息',
  message_edited: '消息被编辑',
  message_deleted: '消息被删除',
  message_reaction: '消息表态',
  feedback_received: '收到反馈',
  friend_request_received: '收到好友请求',
  friend_added: '好友添加成功',
  friend_removed: '好友被删除',
  group_member_joined: '成员加入群组',
  group_member_left: '成员离开群组',
  group_info_updated: '群信息更新',
  group_member_banned: '成员被封禁',
  bot_invited_to_group: '机器人被邀入群',
  bot_removed_from_group: '机器人被移出群',
  bot_muted: '机器人被禁言',
  bot_unmuted: '机器人被解除禁言',
  schedule_triggered: '定时任务触发',
  platform_specific: '平台特定事件',
};

/** 事件说明中文映射（对齐 zh-Hans.ts bots.eventDescriptions）。 */
export const EVENT_DESCRIPTIONS = {
  wecombot_enter_chat: '用户进入机器人会话，可用于欢迎和引导流程。',
  wecombot_template_card_event: '用户点击或提交模板卡片；已有交互表单的回调单独处理。',
  dingtalk_card_action: '用户点击或提交钉钉卡片；反馈和受管理的表单回调单独处理。',
  wecomcs_enter_session: '客户通过客服链接进入会话，可获取来源和欢迎语凭据。',
  wecomcs_msg_send_fail: '微信通知客服消息发送失败，包含消息 ID 和失败类型。',
  wecomcs_servicer_status_change: '接待人员开始、停止接待或暂时挂起。',
  wecomcs_session_status_change: '人工客服接入、转接、结束或重新接入会话。',
  wecomcs_reject_customer_msg_switch_change: '接待人员开启或取消拒收客户消息。',
  all: '匹配此适配器收到的全部事件。',
  namespace: '匹配所有{{group}}事件。',
  namespace_bot: '匹配机器人入群、退群、禁言和解除禁言等状态事件。',
  namespace_feedback: '匹配平台或用户反馈事件。',
  namespace_friend: '匹配好友请求、好友添加成功等好友关系事件。',
  namespace_group: '匹配群成员变动、群信息更新等群组事件。',
  namespace_message: '匹配消息接收、编辑、删除和表态事件。',
  namespace_platform: '匹配适配器提供的平台专属事件。',
  custom: '自定义或暂未提供说明的事件。',
  message_received: '用户或群组向机器人发送新消息。',
  message_edited: '平台通知已有消息内容发生变更。',
  message_deleted: '平台通知已有消息被删除。',
  message_reaction: '用户对消息添加或移除表态。',
  feedback_received: '收到来自平台或用户的反馈事件。',
  friend_request_received: '有人请求添加机器人为好友。',
  friend_added: '好友关系建立成功。',
  friend_removed: '好友关系被解除。',
  group_member_joined: '有成员加入机器人所在群组。',
  group_member_left: '有成员离开机器人所在群组。',
  group_info_updated: '群名称、群主等群资料发生变更。',
  group_member_banned: '群成员被封禁或移出。',
  bot_invited_to_group: '机器人被邀请加入群组。',
  bot_removed_from_group: '机器人被移出群组。',
  bot_muted: '机器人在群组中被禁言。',
  bot_unmuted: '机器人在群组中解除禁言。',
  schedule_triggered: '定时任务或会话提醒到点，机器人在会话里主动发言。',
  platform_specific: '适配器保留的平台专属事件。',
};

function isRecord(value) {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

/** 从一条日志里提取适配器原始事件；不是这类事件返回 null。 */
export function observedEventFromLog(log) {
  const metadata = log?.metadata;
  if (!isRecord(metadata) || metadata.kind !== ADAPTER_EVENT_METADATA_KIND) return null;
  const eventType = metadata.event_type;
  if (typeof eventType !== 'string' || !eventType) return null;
  return {
    // 直接读数值，不能用 Number(...) || 0 把合法的 0 吞掉。
    seqId: log.seq_id,
    timestamp: log.timestamp,
    eventType,
    eventData: isRecord(metadata.event_data) ? metadata.event_data : {},
  };
}

/** 日志列表里的最大 seq_id；空列表返回 -1。 */
export function latestSeqId(logs) {
  return (Array.isArray(logs) ? logs : []).reduce((max, log) => {
    const seq = Number(log?.seq_id);
    return Number.isFinite(seq) ? Math.max(max, seq) : max;
  }, -1);
}

/** 取基线之后新增的适配器事件。 */
export function selectNewAdapterEvents(logs, baseline) {
  return (Array.isArray(logs) ? logs : [])
    .filter((log) => log?.seq_id > baseline)
    .map(observedEventFromLog)
    .filter((event) => event !== null);
}

/** 合并新旧事件：按 seq_id 去重、降序、截断到上限。 */
export function mergeObservedEvents(current, newlyObserved) {
  const bySeqId = new Map(
    [...(newlyObserved || []), ...(current || [])].map((event) => [event.seqId, event]),
  );
  return Array.from(bySeqId.values())
    .sort((left, right) => right.seqId - left.seqId)
    .slice(0, MAX_VISIBLE_EVENTS);
}

/**
 * 从事件数据里找一句可读的预览（对齐 LangBot 的 findEventPreview）。
 *
 * 优先 message_text / text / action，其次递归进子对象；最多递归 4 层。
 */
export function findEventPreview(value, depth = 0) {
  if (depth > 4 || value === null || value === undefined) return null;
  if (Array.isArray(value)) {
    for (const item of value) {
      const preview = findEventPreview(item, depth + 1);
      if (preview) return preview;
    }
    return null;
  }
  if (!isRecord(value)) return null;
  for (const key of ['message_text', 'text', 'action']) {
    const candidate = value[key];
    if (typeof candidate === 'string' && candidate.trim()) {
      const trimmed = candidate.trim();
      return trimmed.length > 160 ? `${trimmed.slice(0, 160)}…` : trimmed;
    }
  }
  for (const child of Object.values(value)) {
    const preview = findEventPreview(child, depth + 1);
    if (preview) return preview;
  }
  return null;
}

/**
 * 事件名的中文标签（对齐 LangBot eventPatternLabel）。
 * - `*` → 全部事件
 * - `ns.*` → `ns.*`（zh-Hans 的 eventNamespaceWildcard 就是原样 namespace）
 * - 全量事件名按 eventNames 映射，未知事件回退原字符串
 */
export function eventPatternLabel(pattern) {
  const value = String(pattern || '');
  if (!value) return value;
  if (value === '*') return '全部事件';
  if (value.endsWith('.*')) return `${value.replace('.*', '')}.*`;
  return EVENT_NAMES[value.replace(/\./g, '_')] || value;
}

/**
 * 事件说明（对齐 LangBot eventPatternDescription）。
 * - `*` → all
 * - `ns.*` → namespace_<ns>，没有专用文案时回退「匹配所有{{group}}事件。」
 * - 全量事件按 eventDescriptions 映射，未知事件回退 custom
 */
export function eventPatternDescription(pattern) {
  const value = String(pattern || '');
  if (!value) return EVENT_DESCRIPTIONS.custom;
  if (value === '*') return EVENT_DESCRIPTIONS.all;
  if (value.endsWith('.*')) {
    const namespace = value.slice(0, -2);
    const key = `namespace_${namespace}`;
    return EVENT_DESCRIPTIONS[key]
      || EVENT_DESCRIPTIONS.namespace.replace('{{group}}', EVENT_GROUP_NAMES[namespace] || namespace);
  }
  return EVENT_DESCRIPTIONS[value.replace(/\./g, '_')] || EVENT_DESCRIPTIONS.custom;
}

// 兼容旧调用名；语义已切换为 eventPatternLabel/eventPatternDescription。
export const adapterEventLabel = eventPatternLabel;
export const adapterEventDescription = eventPatternDescription;
