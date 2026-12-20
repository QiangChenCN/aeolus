import { describe, expect, it } from 'vitest';
import {
  abbreviateId, buildTimeline, feedbackByMessageId, feedbackStatsOf, formatDuration,
  formatMessageTime, formatRelativeTime, isDiscardedMessage, isUserMessage, localDateBoundary,
  messageRoleLabel, normalizeSessions, normalizeSessionMessages, normalizeSessionToolCalls,
  sessionSubtitle, sessionTarget, sessionTitle, truncateToolDetail,
} from '../../src/features/bot-console/session-monitor.js';

describe('会话监控展示逻辑', () => {
  it('归一后端会话并兼容旧字段', () => {
    const [group, person] = normalizeSessions([
      { session_id: 'group_g1', user_name: '张三', last_activity: '2026-01-01T00:00:00Z' },
      { id: 'person_u2', userId: 'u2', active: true },
    ]);
    expect(group.type).toBe('group');
    expect(group.user_name).toBe('张三');
    expect(group.group_id).toBe('g1');
    expect(person.session_id).toBe('person_u2');
    expect(person.user_id).toBe('u2');
    expect(person.is_active).toBe(true);
  });

  it('消息归一后按时间升序并保留 LangBot 字段', () => {
    const rows = normalizeSessionMessages([
      { id: 'm2', timestamp: '2026-01-01T00:02:00Z', message_content: '第二句' },
      { id: 'm1', timestamp: '2026-01-01T00:01:00Z', content: '第一句', role: 'assistant' },
    ]);
    expect(rows.map((m) => m.id)).toEqual(['m1', 'm2']);
    expect(rows[0].message_content).toBe('第一句');
    expect(rows[0].role).toBe('assistant');
  });

  it('群/私聊标题与副标题按 LangBot 口径', () => {
    const group = normalizeSessions([{ session_id: 'group_g1', user_name: '张三' }])[0];
    const member = normalizeSessions([{ session_id: 'groupmember_2_g1_u1', user_name: '张三' }])[0];
    const person = normalizeSessions([{ session_id: 'person_u2', user_name: '李四', user_id: 'u2' }])[0];
    const anonymous = normalizeSessions([{ session_id: 'person_u2' }])[0];
    expect(sessionTitle(group)).toBe('群 g1');
    expect(sessionSubtitle(group)).toBe('最近发言：张三');
    expect(sessionSubtitle(member)).toBe('成员：张三');
    expect(sessionTitle(person)).toBe('李四');
    expect(sessionSubtitle(person)).toBe('u2');
    expect(sessionSubtitle(anonymous)).toBe('私聊');
  });

  it('长 ID 缩写为前 4..后 4', () => {
    expect(abbreviateId('abcdefgh')).toBe('abcdefgh');
    expect(abbreviateId('abcdefghijklmnop')).toBe('abcd..mnop');
  });

  it('会话列表相对时间用 <1m / 5m / 2h / 3d', () => {
    const ago = (ms) => new Date(Date.now() - ms).toISOString();
    expect(formatRelativeTime(ago(30 * 1000))).toBe('<1m');
    expect(formatRelativeTime(ago(5 * 60 * 1000))).toBe('5m');
    expect(formatRelativeTime(ago(2 * 60 * 60 * 1000))).toBe('2h');
    expect(formatRelativeTime(ago(3 * 24 * 60 * 60 * 1000))).toBe('3d');
  });

  it('消息时间只显示 HH:mm', () => {
    const now = new Date();
    const expected = `${String(now.getHours()).padStart(2, '0')}:${String(now.getMinutes()).padStart(2, '0')}`;
    expect(formatMessageTime(now.toISOString())).toBe(expected);
  });

  it('角色判定遵循 isUserMessage', () => {
    expect(isUserMessage({ role: 'assistant' })).toBe(false);
    expect(isUserMessage({ role: 'user' })).toBe(true);
    expect(isUserMessage({ role: '', runner_name: null })).toBe(true);
    expect(isUserMessage({ role: '', runner_name: 'agent' })).toBe(false);
    expect(isUserMessage({ status: 'error', message_content: 'Error: 处理失败', role: 'user' })).toBe(false);
    expect(messageRoleLabel({ role: 'user' })).toBe('用户');
    expect(messageRoleLabel({ role: 'assistant' })).toBe('助手');
    expect(messageRoleLabel('assistant')).toBe('助手');
  });

  it('工具调用按 timestamp 混入消息时间线', () => {
    const messages = normalizeSessionMessages([
      { id: 'm1', timestamp: '2026-01-01T00:00:00Z', message_content: '第一句' },
      { id: 'm2', timestamp: '2026-01-01T00:02:00Z', message_content: '第二句' },
    ]);
    const tools = normalizeSessionToolCalls([
      { id: 't1', timestamp: '2026-01-01T00:01:00Z', tool_name: '搜索', status: 'success' },
    ]);
    const timeline = buildTimeline(messages, tools);
    expect(timeline.map((item) => item.id)).toEqual(['message-m1', 'tool-t1', 'message-m2']);
  });

  it('工具耗时与详情截断对齐 LangBot', () => {
    expect(formatDuration(0)).toBe('0ms');
    expect(formatDuration(500)).toBe('500ms');
    expect(formatDuration(1500)).toBe('1.50s');
    expect(truncateToolDetail('x'.repeat(601)).endsWith('...')).toBe(true);
    expect(truncateToolDetail(null)).toBe('');
  });

  it('日期边界按本地日终/日初生成 ISO', () => {
    const start = new Date(localDateBoundary('2026-01-01', false));
    const end = new Date(localDateBoundary('2026-01-01', true));
    expect([start.getFullYear(), start.getMonth(), start.getDate()]).toEqual([2026, 0, 1]);
    expect([start.getHours(), start.getMinutes(), start.getSeconds(), start.getMilliseconds()]).toEqual([0, 0, 0, 0]);
    expect([end.getHours(), end.getMinutes(), end.getSeconds(), end.getMilliseconds()]).toEqual([23, 59, 59, 999]);
  });

  it('反馈映射到其后第一条助手消息（对齐 LangBot feedbackByMessageId）', () => {
    const messages = normalizeSessionMessages([
      { id: 'm1', timestamp: '2026-01-01T00:01:00Z', role: 'user', message_content: '提问' },
      { id: 'm2', timestamp: '2026-01-01T00:02:00Z', role: 'assistant', message_content: '回答' },
      { id: 'm3', timestamp: '2026-01-01T00:03:00Z', role: 'user', message_content: '再问' },
      { id: 'm4', timestamp: '2026-01-01T00:04:00Z', role: 'assistant', message_content: '再答' },
    ]);
    const map = feedbackByMessageId(messages, [
      { message_id: 'm1', feedback_type: 1, feedback_content: '很准' },
    ]);
    expect(Object.keys(map)).toEqual(['m2']);
    expect(map.m2.feedback_content).toBe('很准');
    // 没有反馈的助手消息不会有条目
    expect(map.m4).toBeUndefined();
  });

  it('反馈优先按 stream_id 关联，退化到 message_id', () => {
    const messages = normalizeSessionMessages([
      { id: 'm1', timestamp: '2026-01-01T00:01:00Z', role: 'user', message_content: '提问' },
      { id: 'm2', timestamp: '2026-01-01T00:02:00Z', role: 'assistant', message_content: '回答' },
    ]);
    const byStream = feedbackByMessageId(messages, [{ stream_id: 'm1', feedback_type: 2 }]);
    expect(byStream.m2.feedback_type).toBe(2);
    const byMessage = feedbackByMessageId(messages, [{ message_id: 'm1', feedback_type: 1 }]);
    expect(byMessage.m2.feedback_type).toBe(1);
    // 无关联键的反馈不挂到任何消息上
    expect(feedbackByMessageId(messages, [{ feedback_type: 1 }])).toEqual({});
  });

  it('已丢弃消息按状态或丢弃流水线判定', () => {
    expect(isDiscardedMessage({ status: 'discarded' })).toBe(true);
    expect(isDiscardedMessage({ status: 'success', pipeline_id: '__discard__' })).toBe(true);
    expect(isDiscardedMessage({ status: 'success', pipeline_id: 'default' })).toBe(false);
    expect(isDiscardedMessage(null)).toBe(false);
  });

  it('反馈统计口径与后端一致：总数 = 赞 + 踩，满意度 = 赞 / 总数', () => {
    const stats = feedbackStatsOf([
      { feedback_type: 1 }, { feedback_type: 1 }, { feedback_type: 1 },
      { feedback_type: 2 },
    ]);
    expect(stats.total_feedback).toBe(4);
    expect(stats.total_likes).toBe(3);
    expect(stats.total_dislikes).toBe(1);
    expect(stats.satisfaction_rate).toBe(0.75);
    expect(feedbackStatsOf([]).total_feedback).toBe(0);
    expect(feedbackStatsOf([]).satisfaction_rate).toBe(0);
  });

  it('会话 → 投递目标（对齐 LangBot sessionTarget）', () => {
    expect(sessionTarget('group_g1')).toEqual({ target_type: 'group', target_id: 'g1' });
    expect(sessionTarget('person_u2')).toEqual({ target_type: 'person', target_id: 'u2' });
    // 群成员会话的目标是整群
    expect(sessionTarget('groupmember_2_g1_u2')).toEqual({ target_type: 'group', target_id: 'g1' });
    // 识别不出来时不做兜底猜测
    expect(sessionTarget('')).toBeNull();
    expect(sessionTarget('weird_id')).toBeNull();
    expect(sessionTarget('groupmember_2_g1')).toBeNull();
  });
});
