import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { flushPromises, mount } from '@vue/test-utils';
import { h } from 'vue';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, resolve } from 'node:path';

const here = dirname(fileURLToPath(import.meta.url));

const {
  fetchBotSessionsForMonitor, fetchSessionMessages, fetchSessionAnalysis, fetchBotFeedback,
  fetchPushWebhooks, createPushWebhook, updatePushWebhook, deletePushWebhook,
  rotatePushWebhook, testPushWebhook,
  fetchBotReminders, createBotReminder, cancelBotReminder, runBotReminder,
  resetSessionContext, ElMessage, writeText,
} = vi.hoisted(() => ({
  fetchBotSessionsForMonitor: vi.fn(),
  fetchSessionMessages: vi.fn(),
  fetchSessionAnalysis: vi.fn(),
  fetchBotFeedback: vi.fn(),
  fetchPushWebhooks: vi.fn(),
  createPushWebhook: vi.fn(),
  updatePushWebhook: vi.fn(),
  deletePushWebhook: vi.fn(),
  rotatePushWebhook: vi.fn(),
  testPushWebhook: vi.fn(),
  fetchBotReminders: vi.fn(),
  createBotReminder: vi.fn(),
  cancelBotReminder: vi.fn(),
  runBotReminder: vi.fn(),
  resetSessionContext: vi.fn(),
  ElMessage: { success: vi.fn(), error: vi.fn() },
  writeText: vi.fn(),
}));

vi.mock('../../src/features/bot-console/bot-api.js', () => ({
  fetchBotSessionsForMonitor,
  fetchSessionMessages,
  fetchSessionAnalysis,
  fetchBotFeedback,
  fetchPushWebhooks,
  createPushWebhook,
  updatePushWebhook,
  deletePushWebhook,
  rotatePushWebhook,
  testPushWebhook,
  fetchBotReminders,
  createBotReminder,
  cancelBotReminder,
  runBotReminder,
  resetSessionContext,
}));
vi.mock('element-plus', async (importOriginal) => {
  const actual = await importOriginal();
  return { ...actual, ElMessage };
});

const SESSIONS = () => ({
  ok: true,
  total: 1,
  sessions: [{
    session_id: 'group_g1', bot_id: 'bot-1', bot_name: '测试机器人',
    user_id: 'u1', user_name: '张三', pipeline_name: '默认流水线',
    message_count: 1, last_activity: new Date().toISOString(), is_active: true,
  }],
});
const MESSAGES = () => ({
  ok: true,
  total: 1,
  messages: [{
    id: 'm1', timestamp: new Date().toISOString(), role: 'user',
    message_content: '你好', status: 'success', level: 'info',
  }],
});

import BotSessionMonitorPanel from '../../src/features/bot-console/BotSessionMonitorPanel.vue';

let wrapper;
vi.stubGlobal('requestAnimationFrame', (cb) => cb());

beforeEach(() => {
  fetchBotSessionsForMonitor.mockReset();
  fetchSessionMessages.mockReset();
  fetchSessionAnalysis.mockReset();
  fetchBotFeedback.mockReset();
  fetchPushWebhooks.mockReset();
  createPushWebhook.mockReset();
  updatePushWebhook.mockReset();
  deletePushWebhook.mockReset();
  rotatePushWebhook.mockReset();
  testPushWebhook.mockReset();
  fetchBotReminders.mockReset();
  createBotReminder.mockReset();
  cancelBotReminder.mockReset();
  runBotReminder.mockReset();
  resetSessionContext.mockReset();
  ElMessage.success.mockReset();
  ElMessage.error.mockReset();
  writeText.mockReset();
  writeText.mockResolvedValue();
  Object.defineProperty(navigator, 'clipboard', { value: { writeText }, configurable: true });
  fetchBotSessionsForMonitor.mockResolvedValue(SESSIONS());
  fetchSessionMessages.mockResolvedValue(MESSAGES());
  fetchSessionAnalysis.mockResolvedValue({ ok: true, tool_calls: [], feedback: [], message_count: 1 });
  fetchBotFeedback.mockResolvedValue({ ok: true, feedback: [], total: 0 });
  fetchPushWebhooks.mockResolvedValue({ ok: true, items: [] });
  fetchBotReminders.mockResolvedValue({ ok: true, reminders: [], total: 0 });
  resetSessionContext.mockResolvedValue({ ok: true, reset: true });
});

afterEach(() => {
  wrapper?.unmount();
  wrapper = null;
});

// el-dialog 的 stub 需要渲染默认插槽，否则弹窗内的确认按钮测不到。
const DialogStub = {
  setup(_props, { slots }) {
    return () => h('div', [slots.default?.(), slots.footer?.()]);
  },
};

function mountPanel(props = {}) {
  return mount(BotSessionMonitorPanel, {
    props: { botId: 'bot-1', ...props },
    // renderStubDefaultSlot：让 el-button 的默认插槽（按钮文案）也渲染出来，便于断言按钮文字。
    // pinia 由 tests/unit/setup.js 全局提供（面板要读 auth store 判定推送链接可见性）。
    global: { stubs: { 'el-button': true, 'el-dialog': DialogStub }, renderStubDefaultSlot: true },
  });
}

function personSession(sessionId = 'person_u2') {
  return {
    ok: true,
    total: 1,
    sessions: [{
      session_id: sessionId,
      user_id: 'u2',
      user_name: '李四',
      last_activity: new Date().toISOString(),
      is_active: false,
    }],
  };
}

async function selectFirstSession() {
  await wrapper.find('.bsm-session').trigger('click');
  await flushPromises();
}

describe('BotSessionMonitorPanel', () => {
  it('按 bot 分页拉取会话并展示群会话', async () => {
    wrapper = mountPanel();
    await flushPromises();
    expect(fetchBotSessionsForMonitor).toHaveBeenCalledWith('bot-1', expect.objectContaining({
      limit: 20, offset: 0,
    }));
    expect(wrapper.text()).toContain('群 g1');
    expect(wrapper.text()).toContain('1 个会话');
    expect(wrapper.text()).toContain('<1m');
  });

  it('选中会话后加载消息时间线与会话分析', async () => {
    wrapper = mountPanel();
    await flushPromises();
    await selectFirstSession();
    expect(fetchSessionMessages).toHaveBeenCalledWith('group_g1', 50, 0, 'bot-1');
    expect(fetchSessionAnalysis).toHaveBeenCalledWith('bot-1', 'group_g1', expect.any(String), expect.any(String));
    expect(wrapper.text()).toContain('你好');
    expect(wrapper.text()).toContain('用户');
  });

  it('群会话详情头部显示群 ID 与最近发言，并可复制群 ID', async () => {
    wrapper = mountPanel();
    await flushPromises();
    await selectFirstSession();
    expect(wrapper.text()).toContain('群 ID');
    expect(wrapper.text()).toContain('最近发言');
    expect(wrapper.text()).not.toContain('用户：');
    const copyButtons = wrapper.findAll('.bsm-copy');
    expect(copyButtons.length).toBeGreaterThanOrEqual(2);
    await copyButtons[0].trigger('click');
    await flushPromises();
    expect(writeText).toHaveBeenCalledWith('g1');
    expect(ElMessage.success).toHaveBeenCalledWith('复制成功');
  });

  it('私聊详情头部用「用户 ID」标签', async () => {
    fetchBotSessionsForMonitor.mockResolvedValue({
      ok: true, total: 1,
      sessions: [{
        session_id: 'person_u2', user_id: 'u2', user_name: '李四',
        last_activity: new Date().toISOString(), is_active: false,
      }],
    });
    wrapper = mountPanel();
    await flushPromises();
    await selectFirstSession();
    expect(wrapper.text()).toContain('用户 ID');
    expect(wrapper.text()).not.toContain('用户：');
  });

  it('消息左右对齐：用户右、助手左，按 isUserMessage 判定', async () => {
    fetchSessionMessages.mockResolvedValue({
      ok: true, total: 2,
      messages: [
        { id: 'm1', timestamp: '2026-01-01T00:01:00Z', role: 'user', message_content: '用户消息' },
        { id: 'm2', timestamp: '2026-01-01T00:02:00Z', role: 'assistant', message_content: '助手消息' },
      ],
    });
    wrapper = mountPanel();
    await flushPromises();
    await selectFirstSession();
    const messages = wrapper.findAll('.bsm-message');
    expect(messages).toHaveLength(2);
    expect(messages[0].classes()).toContain('user');
    expect(messages[1].classes()).toContain('assistant');
  });

  it('气泡靠边方向与 LangBot 一致：用户右（flex-end）、助手左（flex-start）', () => {
    const src = readFileSync(resolve(here, '../../src/features/bot-console/BotSessionMonitorPanel.vue'), 'utf-8');
    const styleOf = (selector) => {
      const esc = selector.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
      const m = src.match(new RegExp(`${esc}\\s*\\{([^}]*)\\}`));
      return m ? m[1] : '';
    };
    // 气泡必须是列向 flex 容器的子项，align-self 才会把左右两侧撑开
    expect(styleOf('.bsm-messages')).toMatch(/display:\s*flex/);
    expect(styleOf('.bsm-messages')).toMatch(/flex-direction:\s*column/);
    // 上游 LangBot：isUser ? 'justify-end' : 'justify-start'（用户右、助手左）
    expect(styleOf('.bsm-message.user')).toMatch(/align-self:\s*flex-end/);
    expect(styleOf('.bsm-message.assistant')).toMatch(/align-self:\s*flex-start/);
    // 类名仍由 isUserMessage 判定，避免样式与角色判定脱钩
    expect(src).toMatch(/isUserMessage\(item\.message\)\s*\?\s*'user'\s*:\s*'assistant'/);
  });

  it('消息分页器只在多页时渲染，文案是「页码 · 总数」', async () => {
    wrapper = mountPanel();
    await flushPromises();
    await selectFirstSession();
    expect(wrapper.find('.bsm-detail .bsm-pager').exists()).toBe(false);

    fetchSessionMessages.mockResolvedValue({
      ok: true, total: 120,
      messages: [{ id: 'm1', timestamp: new Date().toISOString(), role: 'user', message_content: '你好' }],
    });
    await wrapper.find('.bsm-detail .bsm-session').exists();
    await wrapper.findAll('.bsm-session')[0].trigger('click');
    await flushPromises();
    expect(wrapper.find('.bsm-detail .bsm-pager').text()).toContain('1 / 3 · 120');
    expect(wrapper.find('.bsm-detail .bsm-pager').text()).not.toContain('条消息');
  });

  it('工具调用按 timestamp 混入消息时间线', async () => {
    fetchSessionMessages.mockResolvedValue({
      ok: true, total: 2,
      messages: [
        { id: 'm1', timestamp: '2026-01-01T00:00:00Z', role: 'user', message_content: '第一句' },
        { id: 'm2', timestamp: '2026-01-01T00:02:00Z', role: 'user', message_content: '第二句' },
      ],
    });
    fetchSessionAnalysis.mockResolvedValue({
      ok: true,
      tool_calls: [{
        id: 't1', timestamp: '2026-01-01T00:01:00Z', tool_name: '搜索',
        tool_source: 'plugin', status: 'success', duration: 500, arguments: '{"q":"x"}',
      }],
    });
    wrapper = mountPanel();
    await flushPromises();
    await selectFirstSession();
    const items = wrapper.findAll('.bsm-messages > *');
    const kinds = items.map((el) =>
      el.classes().includes('bsm-tool-call') ? 'tool' : 'message');
    expect(kinds).toEqual(['message', 'tool', 'message']);
    expect(wrapper.text()).toContain('查看详情');
  });

  it('群过滤 / launcherId / 活跃筛选传给后端', async () => {
    wrapper = mountPanel();
    await flushPromises();
    await wrapper.find('select').setValue('active');
    await flushPromises();
    expect(fetchBotSessionsForMonitor).toHaveBeenLastCalledWith('bot-1', expect.objectContaining({
      isActive: true,
    }));

    await wrapper.find('.bsm-launcher').setValue('g1');
    await wrapper.findAll('.bsm-btn').find((b) => b.text() === '筛选').trigger('click');
    await flushPromises();
    expect(fetchBotSessionsForMonitor).toHaveBeenLastCalledWith('bot-1', expect.objectContaining({
      launcherId: 'g1',
    }));
  });

  it('加载失败显示重试并可恢复', async () => {
    fetchBotSessionsForMonitor.mockRejectedValueOnce(new Error('boom'));
    wrapper = mountPanel();
    await flushPromises();
    expect(wrapper.text()).toContain('加载失败');
    const retry = wrapper.find('.bsm-error button');
    await retry.trigger('click');
    await flushPromises();
    expect(wrapper.text()).toContain('群 g1');
  });

  it('person 会话显示管理员按钮，群会话不显示', async () => {
    fetchBotSessionsForMonitor.mockResolvedValue(personSession());
    wrapper = mountPanel();
    await flushPromises();
    await selectFirstSession();
    expect(wrapper.find('.bsm-admin-toggle').exists()).toBe(true);
    // 文案对齐 LangBot 的 bots.admins.adminBadge（状态由图标/颜色/title 区分）
    expect(wrapper.find('.bsm-admin-toggle').text()).toBe('管理员');
    expect(wrapper.find('.bsm-admin-toggle').attributes('title')).toBe('设为管理员');
    wrapper.unmount();

    fetchBotSessionsForMonitor.mockResolvedValue(SESSIONS());
    wrapper = mountPanel();
    await flushPromises();
    await selectFirstSession();
    expect(wrapper.find('.bsm-admin-toggle').exists()).toBe(false);
  });

  it('点击设为管理员 emit toggle-admin 并本地乐观显示取消', async () => {
    fetchBotSessionsForMonitor.mockResolvedValue(personSession());
    wrapper = mountPanel();
    await flushPromises();
    await selectFirstSession();
    await wrapper.find('.bsm-admin-toggle').trigger('click');
    expect(wrapper.emitted('toggle-admin')).toEqual([[{ userId: 'u2', add: true }]]);
    expect(wrapper.find('.bsm-admin-toggle').text()).toBe('管理员');
    expect(wrapper.find('.bsm-admin-toggle').attributes('title')).toBe('移除管理员权限');
  });

  it('已管理员显示取消管理员，点击 emit add:false 并本地移除', async () => {
    fetchBotSessionsForMonitor.mockResolvedValue(personSession());
    wrapper = mountPanel({ admins: ['u2'] });
    await flushPromises();
    await selectFirstSession();
    expect(wrapper.find('.bsm-admin-toggle').text()).toBe('管理员');
    expect(wrapper.find('.bsm-admin-toggle').attributes('title')).toBe('移除管理员权限');
    await wrapper.find('.bsm-admin-toggle').trigger('click');
    expect(wrapper.emitted('toggle-admin')).toEqual([[{ userId: 'u2', add: false }]]);
    expect(wrapper.find('.bsm-admin-toggle').text()).toBe('管理员');
    expect(wrapper.find('.bsm-admin-toggle').attributes('title')).toBe('设为管理员');
  });

  it('重置成功后只 toast 并关闭弹窗，不重新拉取列表', async () => {
    wrapper = mountPanel();
    await flushPromises();
    await selectFirstSession();
    const callsBefore = fetchBotSessionsForMonitor.mock.calls.length;
    // 详情头部的「重置上下文」按钮（其后是弹窗里的取消/确认）
    const resetBtn = wrapper.findAll('el-button-stub').find((b) => b.text().includes('重置上下文'));
    expect(resetBtn).toBeTruthy();
    await resetBtn.trigger('click');
    await flushPromises();
    const afterOpen = wrapper.findAll('el-button-stub');
    const confirm = afterOpen[afterOpen.length - 1];
    await confirm.trigger('click');
    await flushPromises();
    expect(resetSessionContext).toHaveBeenCalledWith('bot-1', 'group_g1');
    expect(ElMessage.success).toHaveBeenCalledWith('上下文已重置，新消息将开启新的对话。');
    expect(fetchBotSessionsForMonitor).toHaveBeenCalledTimes(callsBefore);
    expect(wrapper.text()).not.toContain('会话：group_g1');
  });

  /* ── 配置管理员（对齐 LangBot 的 BotAdminsDialog） ── */

  it('左栏顶部有「配置管理员 (N)」入口，数量取自管理员列表', async () => {
    wrapper = mountPanel({ admins: ['u2', 'u9'] });
    await flushPromises();
    const entry = wrapper.find('.bsm-admins-btn');
    expect(entry.exists()).toBe(true);
    expect(entry.text()).toContain('配置管理员');
    expect(entry.text()).toContain('(2)');
    // 会话总数也放在左栏顶部（对齐 LangBot）
    expect(wrapper.find('.bsm-total-inline').text()).toBe('1 个会话');
  });

  it('配置管理员对话框列出已有管理员并可移除', async () => {
    wrapper = mountPanel({ admins: ['u2'] });
    await flushPromises();
    await wrapper.find('.bsm-admins-btn').trigger('click');
    await flushPromises();

    expect(wrapper.text()).toContain('拥有此机器人命令管理员权限的用户（按用户 ID 识别）');
    const rows = wrapper.findAll('.bsm-admins-row');
    expect(rows).toHaveLength(1);
    expect(rows[0].text()).toContain('u2');

    await rows[0].find('.bsm-admins-remove').trigger('click');
    await flushPromises();
    expect(wrapper.emitted('toggle-admin')).toEqual([[{ userId: 'u2', add: false }]]);
  });

  it('按用户搜索私聊会话并加入管理员（群会话不作候选）', async () => {
    wrapper = mountPanel();
    await flushPromises();
    await wrapper.find('.bsm-admins-btn').trigger('click');
    await flushPromises();

    fetchBotSessionsForMonitor.mockResolvedValue({
      ok: true, total: 2,
      sessions: [
        { session_id: 'person_u2', user_id: 'u2', user_name: '李四', last_activity: '', is_active: false },
        { session_id: 'group_g1', user_id: 'u1', user_name: '张三', last_activity: '', is_active: false },
      ],
    });
    await wrapper.find('.bsm-admins-query').setValue('李四');
    await wrapper.findAll('.bsm-btn').find((b) => b.text() === '添加管理员').trigger('click');
    await flushPromises();

    expect(fetchBotSessionsForMonitor).toHaveBeenLastCalledWith('bot-1', expect.objectContaining({
      userQuery: '李四',
    }));
    const candidates = wrapper.findAll('.bsm-admins-candidate');
    expect(candidates).toHaveLength(1);
    expect(candidates[0].text()).toContain('李四');

    await candidates[0].trigger('click');
    await flushPromises();
    expect(wrapper.emitted('toggle-admin')).toEqual([[{ userId: 'u2', add: true }]]);
  });

  it('重置上下文按会话形状给出作用域说明', async () => {
    // 整群会话：共享一段上下文
    wrapper = mountPanel();
    await flushPromises();
    await selectFirstSession();
    expect(wrapper.findAll('.bsm-reset-note')[1].text()).toContain('该群共享一段上下文');
    wrapper.unmount();

    // 按成员记录的群会话（groupmember_<群id长度>_<群id>_<成员id>）：只重置这位成员
    fetchBotSessionsForMonitor.mockResolvedValue({
      ok: true, total: 1,
      sessions: [{
        session_id: 'groupmember_2_g1_u2', bot_id: 'bot-1', bot_name: '测试机器人',
        user_id: 'u2', user_name: '李四', pipeline_name: '默认流水线',
        message_count: 1, last_activity: new Date().toISOString(), is_active: false,
      }],
    });
    wrapper = mountPanel();
    await flushPromises();
    await selectFirstSession();
    expect(wrapper.findAll('.bsm-reset-note')[1].text()).toContain('只会重置这位成员的上下文');
  });

  it('「为此群配置路由」emit configure-route，带上群 ID', async () => {
    wrapper = mountPanel();
    await flushPromises();
    await selectFirstSession();
    const link = wrapper.findAll('.bsm-link').find((b) => b.text() === '为此群配置路由');
    expect(link.exists()).toBe(true);
    expect(link.attributes('title')).toBe('新建一条路由规则，让这个群使用指定的处理器');

    await link.trigger('click');
    await flushPromises();
    expect(wrapper.emitted('configure-route')).toEqual([[{ groupId: 'g1' }]]);
  });

  /* ── LangBot UI 对齐：布局 / 消息形态 / 反馈 ─────────── */

  it('筛选区在左栏内（左栏头 → 筛选 → 列表 → 分页）', async () => {
    wrapper = mountPanel();
    await flushPromises();
    const list = wrapper.find('.bsm-list');
    expect(list.exists()).toBe(true);
    expect(list.find('.bsm-filters').exists()).toBe(true);
    expect(list.find('.bsm-filters .bsm-input').exists()).toBe(true);
    expect(list.find('.bsm-filters .bsm-filter-grid').exists()).toBe(true);
    expect(list.find('.bsm-list-scroll').exists()).toBe(true);
    expect(list.find('.bsm-pager-list').exists()).toBe(true);
    // 筛选不在右栏
    expect(wrapper.find('.bsm-detail .bsm-filters').exists()).toBe(false);
  });

  it('会话列表条目带群/个人图标', async () => {
    fetchBotSessionsForMonitor.mockResolvedValue({
      ok: true, total: 2,
      sessions: [
        { session_id: 'group_g1', user_id: 'u1', user_name: '张三', last_activity: new Date().toISOString(), is_active: true },
        { session_id: 'person_u2', user_id: 'u2', user_name: '李四', last_activity: new Date().toISOString(), is_active: false },
      ],
    });
    wrapper = mountPanel();
    await flushPromises();
    const items = wrapper.findAll('.bsm-session');
    expect(items).toHaveLength(2);
    expect(items[0].find('.bsm-session-icon').exists()).toBe(true);
    expect(items[1].find('.bsm-session-icon').exists()).toBe(true);
    // 活跃会话有小圆点
    expect(items[0].find('.bsm-dot').exists()).toBe(true);
    expect(items[1].find('.bsm-dot').exists()).toBe(false);
    // 副标题缩进与图标对齐（LangBot 的 pl-5）
    expect(items[0].find('.bsm-session-sub').text()).toBe('最近发言：张三');
  });

  it('消息元信息行显示角色、时间、已丢弃、流水线、执行器与 error', async () => {
    fetchSessionMessages.mockResolvedValue({
      ok: true, total: 3,
      messages: [
        { id: 'm1', timestamp: '2026-01-01T00:01:00Z', role: 'user', message_content: '被丢弃的消息', status: 'discarded' },
        { id: 'm2', timestamp: '2026-01-01T00:02:00Z', role: 'assistant', message_content: '带流水线的回复', pipeline_name: '默认流水线', runner_name: '主机器人' },
        { id: 'm3', timestamp: '2026-01-01T00:03:00Z', role: 'assistant', message_content: '出错了', status: 'error' },
      ],
    });
    wrapper = mountPanel();
    await flushPromises();
    await selectFirstSession();
    const messages = wrapper.findAll('.bsm-message');
    expect(messages).toHaveLength(3);

    // 已丢弃：红字 + 丢弃标记
    expect(messages[0].classes()).toContain('discarded');
    expect(messages[0].find('.bsm-message-flag.discarded').text()).toContain('已丢弃');

    // 流水线与执行器
    const flags = messages[1].findAll('.bsm-message-flag').map((el) => el.text());
    expect(flags.join('|')).toContain('默认流水线');
    expect(flags.join('|')).toContain('主机器人');

    // error 标记
    expect(messages[2].find('.bsm-message-flag.error').text()).toBe('error');

    // 元信息行含角色与时间
    expect(messages[1].find('.bsm-message-meta').text()).toContain('助手');
  });

  it('反馈走独立接口并内联到其后的助手消息上', async () => {
    fetchSessionMessages.mockResolvedValue({
      ok: true, total: 2,
      messages: [
        { id: 'm1', timestamp: '2026-01-01T00:01:00Z', role: 'user', message_content: '提问' },
        { id: 'm2', timestamp: '2026-01-01T00:02:00Z', role: 'assistant', message_content: '回答' },
      ],
    });
    fetchBotFeedback.mockResolvedValue({
      ok: true, total: 1,
      feedback: [{
        id: 'f1', feedback_id: 'f1', feedback_type: 1, feedback_content: '很准',
        message_id: 'm1', session_id: 'group_g1', timestamp: '2026-01-01T00:03:00Z',
      }],
    });
    wrapper = mountPanel();
    await flushPromises();
    await selectFirstSession();

    // 反馈来自 GET /bot/feedback（会话分析接口不返回反馈）
    expect(fetchBotFeedback).toHaveBeenCalledWith('bot-1', { sessionId: 'group_g1', limit: 200 });

    const messages = wrapper.findAll('.bsm-message');
    // 反馈挂在助手消息上，不挂用户消息
    expect(messages[0].find('.bsm-message-feedback').exists()).toBe(false);
    const indicator = messages[1].find('.bsm-message-feedback');
    expect(indicator.exists()).toBe(true);
    expect(indicator.classes()).toContain('like');
    expect(indicator.text()).toContain('点赞');
    // hover 浮层里是反馈原文
    expect(indicator.find('.bsm-feedback-popover').text()).toBe('很准');
  });

  it('点踩反馈显示点踩样式，失败时不阻断消息展示', async () => {
    fetchSessionMessages.mockResolvedValue({
      ok: true, total: 2,
      messages: [
        { id: 'm1', timestamp: '2026-01-01T00:01:00Z', role: 'user', message_content: '提问' },
        { id: 'm2', timestamp: '2026-01-01T00:02:00Z', role: 'assistant', message_content: '回答' },
      ],
    });
    fetchBotFeedback.mockResolvedValue({
      ok: true, total: 1,
      feedback: [{
        id: 'f2', feedback_id: 'f2', feedback_type: 2, message_id: 'm1', timestamp: '2026-01-01T00:03:00Z',
      }],
    });
    wrapper = mountPanel();
    await flushPromises();
    await selectFirstSession();
    const indicator = wrapper.findAll('.bsm-message')[1].find('.bsm-message-feedback');
    expect(indicator.classes()).toContain('dislike');
    expect(indicator.text()).toContain('点踩');

    wrapper.unmount();
    // 反馈接口失败时消息照常显示
    fetchBotFeedback.mockRejectedValue(new Error('boom'));
    wrapper = mountPanel();
    await flushPromises();
    await selectFirstSession();
    expect(wrapper.text()).toContain('回答');
    expect(wrapper.find('.bsm-message-feedback').exists()).toBe(false);
  });

  it('工具卡片带展开箭头、工具图标与底部说明行', async () => {
    fetchSessionMessages.mockResolvedValue({
      ok: true, total: 1,
      messages: [{ id: 'm1', timestamp: '2026-01-01T00:00:00Z', role: 'user', message_content: '查一下' }],
    });
    fetchSessionAnalysis.mockResolvedValue({
      ok: true,
      tool_calls: [{
        id: 't1', timestamp: '2026-01-01T00:01:00Z', tool_name: '搜索',
        tool_source: 'plugin', status: 'success', duration: 500, arguments: '{"q":"x"}',
      }],
    });
    wrapper = mountPanel();
    await flushPromises();
    await selectFirstSession();

    const card = wrapper.find('.bsm-tool-call');
    expect(card.exists()).toBe(true);
    expect(card.find('.bsm-tool-caret').exists()).toBe(true);
    expect(card.find('.bsm-tool-wrench').exists()).toBe(true);
    expect(card.find('.bsm-tool-status').classes()).toContain('ok');
    // 底部说明行：工具调用 · 时间 + 查看/隐藏详情
    expect(card.find('.bsm-tool-foot').text()).toContain('工具调用');
    expect(card.find('.bsm-tool-foot').text()).toContain('查看详情');

    // 展开后显示参数与「隐藏详情」
    await card.find('.bsm-tool-toggle').trigger('click');
    await flushPromises();
    expect(wrapper.find('.bsm-tool-details').text()).toContain('参数');
    expect(wrapper.find('.bsm-tool-foot').text()).toContain('隐藏详情');
  });

  it('头部有「推送链接」入口，带会话计数并按会话过滤', async () => {
    fetchPushWebhooks.mockResolvedValue({
      ok: true,
      items: [{ uuid: 'h1', name: '告警推送', target_type: 'group', target_id: 'g1' }],
    });
    wrapper = mountPanel();
    await flushPromises();
    await selectFirstSession();

    // 计数按当前会话拉取
    expect(fetchPushWebhooks).toHaveBeenCalledWith('bot-1', 'group_g1');
    const btn = wrapper.findAll('el-button-stub').find((b) => b.text().includes('推送链接'));
    expect(btn).toBeTruthy();
    expect(btn.text()).toContain('推送链接 · 1');
    // 弹窗说明文案对齐上游 sessionPush.description
    expect(wrapper.text()).toContain('让外部系统往这个会话推送消息，兼容飞书群机器人 Webhook。');
  });

  it('群成员会话在推送链接弹窗里提示会发到整群', async () => {
    fetchBotSessionsForMonitor.mockResolvedValue({
      ok: true, total: 1,
      sessions: [{
        session_id: 'groupmember_2_g1_u2', user_id: 'u2', user_name: '李四',
        last_activity: new Date().toISOString(), is_active: false,
      }],
    });
    wrapper = mountPanel();
    await flushPromises();
    await selectFirstSession();
    expect(wrapper.text()).toContain('消息会发到整个群，而不是单个成员。');
  });

  it('头部有提醒入口，按会话拉取提醒并显示条数', async () => {
    fetchBotReminders.mockResolvedValue({
      ok: true, total: 1,
      reminders: [{
        id: 'rm-1', name: '周会提醒', schedule_type: 'once',
        next_run_at: '2026-01-05T09:00:00.000Z', status: 'active',
      }],
    });
    wrapper = mountPanel();
    await flushPromises();
    await selectFirstSession();

    expect(fetchBotReminders).toHaveBeenCalledWith('bot-1', 'group_g1');
    const btn = wrapper.findAll('el-button-stub').find((b) => b.text().includes('条提醒'));
    expect(btn).toBeTruthy();
    expect(btn.text()).toContain('1 条提醒');
    // 弹窗里能看到提醒名
    expect(wrapper.text()).toContain('周会提醒');
  });
});
