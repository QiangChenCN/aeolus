/**
 * 会话监控的纯展示逻辑（对齐 LangBot BotSessionMonitor）。
 *
 * 后端 Nest 接口返回 snake_case 字段；这里只做兼容归一化与时间/标题格式化，
 * 不在这里拼接假数据。中文文案取自 zh-Hans.ts 的 bots.sessionMonitor / monitoring.toolCalls。
 */

export const SESSION_PAGE_SIZE = 20;
export const MESSAGE_PAGE_SIZE = 50;

/** 群 ID 缩写：前 4..后 4（对齐 LangBot 的 abbreviateId）。 */
export function abbreviateId(id) {
  const value = String(id || '');
  if (value.length <= 10) return value;
  return `${value.slice(0, 4)}..${value.slice(-4)}`;
}

/** 群成员会话 ID（groupmember_<len>_<group>_<member>）。 */
export function isGroupMemberSession(sessionId) {
  return String(sessionId || '').startsWith('groupmember_');
}

/**
 * 可授予管理员权限的会话：仅 person 会话（对齐 LangBot 的 adminLauncherType）。
 * 群会话（group_ / groupmember_）永远不能映射成管理员，与后端只接受 person 一致。
 */
export function isPersonSession(session) {
  if (!session) return false;
  const chatType = String(session.chatType ?? session.chat_type ?? session.launcher_type ?? '').toLowerCase();
  return chatType === 'person' || String(session.session_id ?? session.id ?? '').startsWith('person_');
}

/** admins（command_settings.admins）里可能是用户 id 字符串，也可能是 LangBot 的 {launcher_id}。 */
export function adminUserId(admin) {
  if (admin && typeof admin === 'object') {
    return String(admin.launcher_id ?? admin.user_id ?? '').trim();
  }
  return String(admin ?? '').trim();
}

/** 该会话用户是否已是管理员（对齐 LangBot 的 isSessionAdmin）。 */
export function isSessionAdmin(session, admins) {
  if (!isPersonSession(session)) return false;
  const userId = String(session?.user_id ?? '').trim();
  if (!userId) return false;
  return (Array.isArray(admins) ? admins : []).some((a) => adminUserId(a) === userId);
}

/** 会话所属的群 ID：兼容整群 group_<id> 与按成员的 groupmember_ 记录。 */
export function sessionGroupId(sessionId) {
  const id = String(sessionId || '');
  if (id.startsWith('groupmember_')) {
    const rest = id.slice('groupmember_'.length);
    const separator = rest.indexOf('_');
    if (separator <= 0) return null;
    const length = Number(rest.slice(0, separator));
    const chars = Array.from(rest.slice(separator + 1));
    if (!Number.isInteger(length) || chars[length] !== '_') return null;
    return chars.slice(0, length).join('');
  }
  const match = /^group_(.+)$/i.exec(id);
  return match && !match[1].includes('#') ? match[1] : null;
}

/**
 * 会话 → 投递目标（对齐 LangBot 的 sessionTarget）。
 *
 * - groupmember_<len>_<群id>_<成员id> → 群（目标 id 取群 id，所以推送会落到整群）
 * - group_<id> → 群
 * - person_<id> → 人
 * 识别不出来时返回 null（不做兜底猜测）。
 */
export function sessionTarget(sessionId) {
  const id = String(sessionId || '');
  // 群成员会话用项目自己的群 id 解析，避免与筛选芯片的群 id 判定不一致。
  if (id.startsWith('groupmember_')) {
    const groupId = sessionGroupId(id);
    return groupId ? { target_type: 'group', target_id: groupId } : null;
  }
  const plain = /^(group|person)_(.+)$/.exec(id);
  return plain ? { target_type: plain[1], target_id: plain[2] } : null;
}

/** 后端时间可能没有时区；按 LangBot 的 parseTimestamp 规则补 Z 后按本地时区展示。 */
export function parseSessionTimestamp(value) {
  if (value === null || value === undefined || value === '') return new Date(0);
  if (typeof value === 'number') return new Date(value);
  const text = String(value);
  const hasTimezone = text.endsWith('Z') || /[+-]\d{2}:?\d{2}$/.test(text);
  return new Date(hasTimezone ? text : `${text}Z`);
}

/** 会话列表相对时间：<1m / 5m / 2h / 3d（对齐 formatRelativeTime）。 */
export function formatRelativeTime(value) {
  if (!value) return '';
  const date = parseSessionTimestamp(value);
  if (Number.isNaN(date.getTime())) return '';
  const diffMs = Date.now() - date.getTime();
  const diffMins = Math.floor(diffMs / 60000);
  const diffHours = Math.floor(diffMs / 3600000);
  const diffDays = Math.floor(diffMs / 86400000);
  if (diffMins < 1) return '<1m';
  if (diffMins < 60) return `${diffMins}m`;
  if (diffHours < 24) return `${diffHours}h`;
  return `${diffDays}d`;
}

/** 消息/工具调用时间：HH:mm（对齐 formatTime）。 */
export function formatMessageTime(value) {
  if (!value) return '';
  const date = parseSessionTimestamp(value);
  if (Number.isNaN(date.getTime())) return '';
  const p = (n) => String(n).padStart(2, '0');
  return `${p(date.getHours())}:${p(date.getMinutes())}`;
}

/** 工具耗时：<1s 显示 ms，否则保留两位小数秒（对齐 formatDuration）。 */
export function formatDuration(durationMs) {
  const n = Number(durationMs) || 0;
  if (!n) return '0ms';
  if (n < 1000) return `${n}ms`;
  return `${(n / 1000).toFixed(2)}s`;
}

/** 工具详情过长时截断（对齐 truncateToolDetail）。 */
export function truncateToolDetail(value) {
  if (!value) return '';
  const text = String(value);
  return text.length > 600 ? `${text.slice(0, 600)}...` : text;
}

/**
 * 角色判定（对齐 LangBot isUserMessage）：
 * assistant 否、user 是、其余看 !runner_name；
 * status==='error' 且内容以 'Error: ' 开头判否。
 */
export function isUserMessage(message) {
  if (!message) return false;
  if (message.status === 'error' && String(message.message_content ?? message.content ?? '').startsWith('Error: ')) {
    return false;
  }
  if (message.role === 'assistant') return false;
  if (message.role === 'user') return true;
  return !message.runner_name;
}

/** 把后端会话行归一成监控页直接可用的形状。 */
export function normalizeSessions(sessions) {
  return (Array.isArray(sessions) ? sessions : []).map((s, i) => {
    const id = String(s?.session_id ?? s?.id ?? '');
    const groupId = sessionGroupId(id);
    return {
      ...s,
      session_id: id,
      id,
      group_id: groupId,
      is_group_member: isGroupMemberSession(id),
      type: groupId ? 'group' : 'person',
      bot_id: String(s?.bot_id ?? ''),
      bot_name: String(s?.bot_name ?? ''),
      pipeline_id: String(s?.pipeline_id ?? ''),
      pipeline_name: String(s?.pipeline_name ?? ''),
      message_count: Number(s?.message_count ?? s?.turns ?? 0),
      start_time: s?.start_time || '',
      last_activity: s?.last_activity || '',
      is_active: Boolean(s?.is_active ?? s?.active ?? false),
      platform: String(s?.platform ?? ''),
      user_id: String(s?.user_id ?? s?.userId ?? (groupId ? '' : id.slice('person_'.length))),
      user_name: String(s?.user_name ?? s?.userName ?? ''),
      _order: i,
    };
  });
}

/** 把后端消息归一成 LangBot SessionMessage 的形状。 */
export function normalizeSessionMessages(messages) {
  return (Array.isArray(messages) ? messages : []).map((m, i) => {
    const ts = m?.timestamp
      ? Date.parse(m.timestamp)
      : Number(m?.ts ?? Date.now());
    return {
      ...m,
      id: String(m?.id ?? `msg-${i}`),
      timestamp: m?.timestamp || new Date(Number.isFinite(ts) ? ts : Date.now()).toISOString(),
      message_content: String(m?.message_content ?? m?.content ?? ''),
      content: String(m?.message_content ?? m?.content ?? ''),
      role: String(m?.role || 'user'),
      status: String(m?.status || 'success'),
      level: String(m?.level || 'info'),
      user_id: String(m?.user_id ?? ''),
      user_name: String(m?.user_name ?? ''),
      runner_name: m?.runner_name ?? null,
      ts: Number.isFinite(ts) ? ts : Date.now(),
    };
  }).sort((a, b) => a.ts - b.ts);
}

/** 工具调用归一；空数据保持真实空态，不伪造内容。 */
export function normalizeSessionToolCalls(toolCalls) {
  return (Array.isArray(toolCalls) ? toolCalls : []).map((c, i) => ({
    ...c,
    id: String(c?.id ?? `tool-${i}`),
    timestamp: c?.timestamp || '',
    tool_name: String(c?.tool_name ?? ''),
    tool_source: String(c?.tool_source ?? ''),
    status: String(c?.status ?? ''),
    duration: Number(c?.duration ?? 0),
    arguments: c?.arguments ? String(c.arguments) : null,
    result: c?.result ? String(c.result) : null,
    error_message: c?.error_message ? String(c.error_message) : null,
  }));
}

/**
 * 反馈归一（对齐 LangBot 的 FeedbackRecord：type 1=赞 2=踩）。
 * 空数据保持真实空态，不伪造反馈。
 */
export function normalizeSessionFeedback(records) {
  return (Array.isArray(records) ? records : []).map((r, i) => ({
    id: String(r?.id ?? r?.feedback_id ?? `feedback-${i}`),
    timestamp: r?.timestamp || '',
    feedback_id: String(r?.feedback_id ?? ''),
    feedback_type: Number(r?.feedback_type ?? 0),
    feedback_content: r?.feedback_content ?? null,
    inaccurate_reasons: Array.isArray(r?.inaccurate_reasons) ? r.inaccurate_reasons : null,
    bot_id: r?.bot_id ?? null,
    bot_name: r?.bot_name ?? null,
    session_id: r?.session_id ?? null,
    message_id: r?.message_id ?? null,
    /** 上游用 stream_id 关联消息，本项目同时落 message_id。 */
    stream_id: r?.stream_id ?? null,
    user_id: r?.user_id ?? null,
    platform: r?.platform ?? null,
  }));
}

/** 反馈统计归一（对齐 LangBot 的 FeedbackStats）。 */
export function normalizeFeedbackStats(stats) {
  const s = stats || {};
  return {
    total_feedback: Number(s.total_feedback ?? s.totalFeedback ?? 0),
    total_likes: Number(s.total_likes ?? s.totalLikes ?? 0),
    total_dislikes: Number(s.total_dislikes ?? s.totalDislikes ?? 0),
    satisfaction_rate: Number(s.satisfaction_rate ?? s.satisfactionRate ?? 0),
  };
}

/**
 * 反馈类型的中文标签（逐字对齐 LangBot zh-Hans.ts 的 monitoring.feedback.like / dislike）。
 */
export function feedbackTypeLabel(type) {
  return Number(type) === 1 ? '点赞' : Number(type) === 2 ? '点踩' : '未知';
}

/**
 * 反馈挂在哪条消息上（对齐 LangBot 的 feedbackByMessageId）。
 *
 * 反馈是对「某条用户消息 + 它的回复」的评价：LangBot 的口径是
 * 用户消息的反馈映射到它之后的第一条非用户消息（助手回复）。
 * 这里用同样的规则，输入是归一后的消息与反馈记录。
 */
export function feedbackByMessageId(messages, feedback) {
  const map = {};
  const list = Array.isArray(messages) ? messages : [];
  const records = Array.isArray(feedback) ? feedback : [];
  // 反馈先按被评价的消息 id 建索引（上游用 stream_id，本项目的反馈同时落 message_id）。
  const byMessageId = new Map();
  for (const fb of records) {
    const key = String(fb?.stream_id || fb?.message_id || '');
    if (!key) continue;
    if (!byMessageId.has(key)) byMessageId.set(key, fb);
  }
  for (let index = 0; index < list.length; index++) {
    const msg = list[index];
    if (!msg || isUserMessage(msg)) continue;
    // 向前找最近的一条用户消息，它的反馈记在这条助手消息上。
    for (let prev = index - 1; prev >= 0; prev--) {
      const previous = list[prev];
      if (!previous || !isUserMessage(previous)) continue;
      const fb = byMessageId.get(String(previous.id));
      if (fb) map[String(msg.id)] = fb;
      break;
    }
  }
  return map;
}

/**
 * 消息是否已被丢弃（对齐 LangBot 的 isDiscarded）。
 *
 * LangBot 有两个判定：消息状态是 discarded，或它落在「丢弃」伪流水线上
 * （PIPELINE_DISCARD = '__discard__'，见上游 EventBindingsEditor.tsx）。
 */
export function isDiscardedMessage(message) {
  if (!message) return false;
  return message.status === 'discarded' || message.pipeline_id === '__discard__';
}

/**
 * 按反馈记录算统计（口径与后端 BotFeedbackService.stats 一致）：
 * 总数 = 赞 + 踩，满意度 = 赞 / 总数。
 */
export function feedbackStatsOf(records) {
  const list = Array.isArray(records) ? records : [];
  const totalLikes = list.filter((r) => Number(r?.feedback_type) === 1).length;
  const totalDislikes = list.filter((r) => Number(r?.feedback_type) === 2).length;
  const totalFeedback = totalLikes + totalDislikes;
  return {
    total_feedback: totalFeedback,
    total_likes: totalLikes,
    total_dislikes: totalDislikes,
    satisfaction_rate: totalFeedback ? totalLikes / totalFeedback : 0,
  };
}

/**
 * 消息与工具调用按 timestamp 合并成时间线（对齐 LangBot SessionTimelineItem）。
 * 同时间戳时消息在前、工具调用在后，各自保持原顺序。
 */
export function buildTimeline(messages, toolCalls) {
  const messageItems = (Array.isArray(messages) ? messages : []).map((message, index) => ({
    id: `message-${message.id}`,
    type: 'message',
    timestamp: parseSessionTimestamp(message.timestamp).getTime(),
    order: index * 2,
    message,
  }));
  const toolItems = (Array.isArray(toolCalls) ? toolCalls : []).map((toolCall, index) => ({
    id: `tool-${toolCall.id}`,
    type: 'tool',
    timestamp: parseSessionTimestamp(toolCall.timestamp).getTime(),
    order: index * 2 + 1,
    toolCall,
  }));
  return [...messageItems, ...toolItems].sort(
    (a, b) => a.timestamp - b.timestamp || a.order - b.order,
  );
}

/** 群会话标题优先展示群（缩写 ID），私聊展示用户名或 id。 */
export function sessionTitle(session) {
  if (!session) return '';
  const id = String(session.session_id || '');
  const group = session.group_id || sessionGroupId(id);
  if (group) return `群 ${abbreviateId(group)}`;
  return session.user_name || session.user_id || id;
}

/**
 * 会话副标题：
 * - 群聊按成员会话/整群会话区分「成员：{{name}}」与「最近发言：{{name}}」；
 * - 私聊有 id+name 时显示缩写 ID，否则「私聊」。
 */
export function sessionSubtitle(session) {
  if (!session) return '';
  const id = String(session.session_id || '');
  const group = session.group_id || sessionGroupId(id);
  const person = session.user_name || session.user_id || '';
  if (!group) {
    return session.user_id && session.user_name ? abbreviateId(session.user_id) : '私聊';
  }
  if (!person) return '群聊';
  return isGroupMemberSession(id) ? `成员：${person}` : `最近发言：${person}`;
}

/** 本地日期输入 → ISO 时间；start 取 00:00:00.000，end 取 23:59:59.999。 */
export function localDateBoundary(value, endOfDay = false) {
  if (!value) return '';
  const [year, month, day] = String(value).split('-').map(Number);
  if (!year || !month || !day) return '';
  return new Date(
    year,
    month - 1,
    day,
    endOfDay ? 23 : 0,
    endOfDay ? 59 : 0,
    endOfDay ? 59 : 0,
    endOfDay ? 999 : 0,
  ).toISOString();
}

/** 消息角色文案（对齐 LangBot 的 userMessage / botMessage）。 */
export function messageRoleLabel(roleOrMessage) {
  if (roleOrMessage && typeof roleOrMessage === 'object') {
    return isUserMessage(roleOrMessage) ? '用户' : '助手';
  }
  return roleOrMessage === 'assistant' ? '助手' : '用户';
}

// 兼容旧调用名；会话列表改用 formatRelativeTime，消息时间改用 formatMessageTime。
export const formatSessionTime = formatMessageTime;
