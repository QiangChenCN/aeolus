import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { flushPromises, mount } from '@vue/test-utils';
import { nextTick } from 'vue';

const { fetchBotLogs, ElMessage, writeText } = vi.hoisted(() => ({
  fetchBotLogs: vi.fn(),
  ElMessage: { success: vi.fn(), error: vi.fn() },
  writeText: vi.fn(),
}));

vi.mock('../../src/features/bot-console/bot-api.js', () => ({ fetchBotLogs }));
vi.mock('element-plus', async (importOriginal) => {
  const actual = await importOriginal();
  return { ...actual, ElMessage };
});

const TWO_LOGS = () => ({
  ok: true,
  total_count: 2,
  logs: [
    { seq_id: 1, timestamp: Math.floor(Date.now() / 1000), level: 'info', text: '第一条', message_session_id: 'person_u1', images: [], metadata: null },
    { seq_id: 2, timestamp: Math.floor(Date.now() / 1000), level: 'error', text: '第二条', message_session_id: '', images: [], metadata: null },
  ],
});

import BotLogPanel from '../../src/features/bot-console/BotLogPanel.vue';

let wrapper;

beforeEach(() => {
  fetchBotLogs.mockReset();
  fetchBotLogs.mockResolvedValue(TWO_LOGS());
  ElMessage.success.mockReset();
  ElMessage.error.mockReset();
  writeText.mockReset();
  writeText.mockResolvedValue();
  Object.defineProperty(navigator, 'clipboard', {
    value: { writeText },
    configurable: true,
  });
});

afterEach(() => {
  vi.useRealTimers();
  wrapper?.unmount();
  wrapper = null;
});

function mountPanel() {
  return mount(BotLogPanel, {
    props: { botId: 'bot-1' },
    global: {
      stubs: {
        'el-switch': true, 'el-popover': true, 'el-button': true,
        'el-icon': true, 'el-checkbox-group': true, 'el-checkbox': true,
      },
    },
  });
}

function setViewport(el, { scrollTop, clientHeight, scrollHeight }) {
  Object.defineProperty(el, 'scrollTop', { value: scrollTop, writable: true, configurable: true });
  Object.defineProperty(el, 'clientHeight', { value: clientHeight, configurable: true });
  Object.defineProperty(el, 'scrollHeight', { value: scrollHeight, configurable: true });
}

describe('BotLogPanel', () => {
  it('按 LangBot 的 from_index/max_count 拉取日志并以卡片展示', async () => {
    wrapper = mountPanel();
    await flushPromises();
    expect(fetchBotLogs).toHaveBeenCalledWith('bot-1', { from_index: -1, max_count: 10 });
    expect(wrapper.findAll('.bl-log-card')).toHaveLength(2);
    expect(wrapper.text()).toContain('第一条');
    expect(wrapper.text()).toContain('第二条');
    expect(wrapper.text()).toContain('INFO');
    expect(wrapper.text()).toContain('ERROR');
  });

  it('默认不显示 debug 级日志', async () => {
    fetchBotLogs.mockResolvedValueOnce({
      ok: true,
      total_count: 1,
      logs: [{ seq_id: 1, timestamp: 1, level: 'debug', text: '调试信息', message_session_id: '', images: [], metadata: null }],
    });
    wrapper = mountPanel();
    await flushPromises();
    expect(wrapper.text()).toContain('暂无日志');
    expect(wrapper.text()).not.toContain('调试信息');
  });

  it('工具栏用「开启自动刷新」且不显示「共 N 条」', async () => {
    wrapper = mountPanel();
    await flushPromises();
    expect(wrapper.text()).toContain('开启自动刷新');
    expect(wrapper.text()).not.toContain('共 2 条');
  });

  it('工具栏提供「查看详细日志」链接，指向当前 bot 的详情页', async () => {
    wrapper = mountPanel();
    await flushPromises();
    const link = wrapper.find('a.bl-log-detail-link');
    expect(link.exists()).toBe(true);
    expect(link.text()).toContain('查看详细日志');
    expect(link.attributes('href')).toBe('/bot/bots?botId=bot-1');
    expect(link.attributes('title')).toBe('跳转到机器人详情的日志与会话监控');
  });

  it('复制会话 ID 后 toast「复制成功」且图标切换为 Check 两秒', async () => {
    vi.useFakeTimers();
    wrapper = mountPanel();
    await flushPromises();
    await wrapper.find('.bl-log-session').trigger('click');
    await flushPromises();
    expect(writeText).toHaveBeenCalledWith('person_u1');
    expect(ElMessage.success).toHaveBeenCalledWith('复制成功');
    expect(wrapper.find('.bl-log-session').classes()).toContain('bl-log-copied');
    vi.advanceTimersByTime(2000);
    await nextTick();
    expect(wrapper.find('.bl-log-session').classes()).not.toContain('bl-log-copied');
  });

  it('滚到底部关闭自动刷新并加载更多，300ms 防抖', async () => {
    vi.useFakeTimers();
    wrapper = mountPanel();
    await flushPromises();
    const el = wrapper.find('.bl-log-list').element;
    setViewport(el, { scrollTop: 400, clientHeight: 100, scrollHeight: 500 });
    await wrapper.find('.bl-log-list').trigger('scroll');
    await wrapper.find('.bl-log-list').trigger('scroll');
    vi.advanceTimersByTime(100);
    expect(fetchBotLogs).toHaveBeenCalledTimes(1);
    vi.advanceTimersByTime(200);
    await flushPromises();
    expect(fetchBotLogs).toHaveBeenCalledWith('bot-1', { from_index: 0, max_count: 10 });
    expect(wrapper.vm.autoRefresh).toBe(false);
  });

  it('回到顶部恢复自动刷新，停在中间关闭自动刷新', async () => {
    vi.useFakeTimers();
    wrapper = mountPanel();
    await flushPromises();
    const list = wrapper.find('.bl-log-list');
    setViewport(list.element, { scrollTop: 100, clientHeight: 100, scrollHeight: 500 });
    await list.trigger('scroll');
    vi.advanceTimersByTime(300);
    expect(wrapper.vm.autoRefresh).toBe(false);

    setViewport(list.element, { scrollTop: 0, clientHeight: 100, scrollHeight: 500 });
    await list.trigger('scroll');
    vi.advanceTimersByTime(300);
    expect(wrapper.vm.autoRefresh).toBe(true);
  });
});
