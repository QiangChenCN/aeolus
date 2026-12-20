import { beforeEach, describe, expect, it, vi } from 'vitest';
import { flushPromises, mount } from '@vue/test-utils';

const {
  fetchBotReminders, createBotReminder, cancelBotReminder, runBotReminder, ElMessage,
} = vi.hoisted(() => ({
  fetchBotReminders: vi.fn(),
  createBotReminder: vi.fn(),
  cancelBotReminder: vi.fn(),
  runBotReminder: vi.fn(),
  ElMessage: { success: vi.fn(), error: vi.fn() },
}));

vi.mock('../../../src/features/bot-console/bot-api.js', () => ({
  fetchBotReminders,
  createBotReminder,
  cancelBotReminder,
  runBotReminder,
}));
vi.mock('element-plus', async (importOriginal) => {
  const actual = await importOriginal();
  return { ...actual, ElMessage };
});

import BotSessionReminders from '../../../src/features/bot-console/BotSessionReminders.vue';

const REMINDERS = [
  {
    id: 'rm-1', name: '周会提醒', message: '周会马上开始。',
    schedule_type: 'once', run_at: '2026-01-05T01:00:00.000Z',
    next_run_at: '2026-01-05T01:00:00.000Z', status: 'active',
  },
  {
    id: 'rm-2', name: '每 30 分钟', message: '巡检一下。',
    schedule_type: 'interval', interval_seconds: 1800,
    next_run_at: '2026-01-05T01:30:00.000Z', status: 'active',
    last_run_status: 'sent', last_run_detail: '已通过钉钉主动发送接口投递',
  },
];

function mountPanel() {
  return mount(BotSessionReminders, {
    props: { botId: 'bot-1', sessionId: 'group_g1' },
    global: { stubs: { 'el-date-picker': true, 'el-time-picker': true } },
  });
}

const btn = (w, text) => w.findAll('button').find((b) => b.text() === text);

beforeEach(() => {
  fetchBotReminders.mockReset();
  fetchBotReminders.mockResolvedValue({ ok: true, reminders: REMINDERS, total: 2 });
  createBotReminder.mockReset();
  createBotReminder.mockResolvedValue({ ok: true });
  cancelBotReminder.mockReset();
  cancelBotReminder.mockResolvedValue({ ok: true });
  runBotReminder.mockReset();
  runBotReminder.mockResolvedValue({ ok: true, status: 'sent', detail: '已发送' });
  ElMessage.success.mockReset();
  ElMessage.error.mockReset();
});

describe('BotSessionReminders 会话提醒', () => {
  it('按会话拉取并展示提醒，含频率说明与上次执行结果', async () => {
    const w = mountPanel();
    await flushPromises();

    expect(fetchBotReminders).toHaveBeenCalledWith('bot-1', 'group_g1');
    expect(w.text()).toContain('周会提醒');
    expect(w.text()).toContain('仅一次');
    expect(w.text()).toContain('每 30 分钟');
    expect(w.text()).toContain('每隔 30 分钟');
    expect(w.text()).toContain('已送达');
  });

  it('没有提醒时显示空态', async () => {
    fetchBotReminders.mockResolvedValue({ ok: true, reminders: [], total: 0 });
    const w = mountPanel();
    await flushPromises();
    expect(w.text()).toContain('这个会话还没有提醒。');
  });

  it('每天频率转换成 cron 表达式', async () => {
    const w = mountPanel();
    await flushPromises();
    w.vm.form.name = '早间简报';
    w.vm.form.message = '总结一下今天的事。';
    w.vm.form.frequency = 'daily';
    w.vm.form.time = '08:30';

    await btn(w, '创建').trigger('click');
    await flushPromises();

    expect(createBotReminder).toHaveBeenCalledWith('bot-1', expect.objectContaining({
      session_id: 'group_g1',
      schedule_type: 'cron',
      cron_expression: '30 8 * * *',
      name: '早间简报',
    }));
  });

  it('每周频率带上星期', async () => {
    const w = mountPanel();
    await flushPromises();
    w.vm.form.name = '周报';
    w.vm.form.message = '该写周报了。';
    w.vm.form.frequency = 'weekly';
    w.vm.form.time = '17:00';
    w.vm.form.weekday = 5;

    await btn(w, '创建').trigger('click');
    await flushPromises();

    expect(createBotReminder).toHaveBeenCalledWith('bot-1', expect.objectContaining({
      schedule_type: 'cron',
      cron_expression: '0 17 * * 5',
    }));
  });

  it('间隔重复按分钟换算成秒；仅一次给出 ISO 时间', async () => {
    const w = mountPanel();
    await flushPromises();
    w.vm.form.name = '巡检';
    w.vm.form.message = '看看状态。';
    w.vm.form.frequency = 'interval';
    w.vm.form.intervalValue = 15;
    w.vm.form.intervalUnit = 'minutes';

    await btn(w, '创建').trigger('click');
    await flushPromises();
    expect(createBotReminder).toHaveBeenCalledWith('bot-1', expect.objectContaining({
      schedule_type: 'interval',
      interval_seconds: 900,
    }));

    w.vm.form.frequency = 'once';
    w.vm.form.name = '一次性提醒';
    w.vm.form.message = '内容';
    w.vm.form.runAt = '2026-01-05T09:00:00.000Z';
    await btn(w, '创建').trigger('click');
    await flushPromises();
    expect(createBotReminder).toHaveBeenLastCalledWith('bot-1', expect.objectContaining({
      schedule_type: 'once',
      run_at: '2026-01-05T09:00:00.000Z',
    }));
  });

  it('创建时带上浏览器时区，提醒按当地墙上时间触发', async () => {
    const w = mountPanel();
    await flushPromises();
    w.vm.form.name = '时区提醒';
    w.vm.form.message = '内容';
    w.vm.form.frequency = 'daily';
    w.vm.form.time = '08:30';

    await btn(w, '创建').trigger('click');
    await flushPromises();

    const expected = Intl.DateTimeFormat().resolvedOptions().timeZone || 'Asia/Shanghai';
    expect(createBotReminder).toHaveBeenCalledWith('bot-1', expect.objectContaining({
      schedule_type: 'cron',
      cron_expression: '30 8 * * *',
      timezone: expected,
    }));
  });

  it('名称或内容为空时拒绝创建并给出提示', async () => {
    const w = mountPanel();
    await flushPromises();
    await btn(w, '创建').trigger('click');
    await flushPromises();
    expect(createBotReminder).not.toHaveBeenCalled();
    expect(w.text()).toContain('请填写名称。');

    w.vm.form.name = '有名字';
    await btn(w, '创建').trigger('click');
    await flushPromises();
    expect(createBotReminder).not.toHaveBeenCalled();
    expect(w.text()).toContain('请填写提醒内容。');
  });

  it('取消提醒走取消接口并刷新列表', async () => {
    const w = mountPanel();
    await flushPromises();
    await btn(w, '取消提醒').trigger('click');
    await flushPromises();
    expect(cancelBotReminder).toHaveBeenCalledWith('bot-1', 'rm-1');
    expect(ElMessage.success).toHaveBeenCalledWith('提醒已取消');
  });

  it('立即执行走执行接口', async () => {
    const w = mountPanel();
    await flushPromises();
    await btn(w, '立即执行').trigger('click');
    await flushPromises();
    expect(runBotReminder).toHaveBeenCalledWith('bot-1', 'rm-1');
    expect(ElMessage.success).toHaveBeenCalledWith('提醒已送达');
  });

  it('后端报错时如实提示，不吞错误', async () => {
    createBotReminder.mockResolvedValue({ ok: false, error: '无法计算下次运行时间，请检查时间设置' });
    const w = mountPanel();
    await flushPromises();
    w.vm.form.name = '坏提醒';
    w.vm.form.message = '内容';
    await btn(w, '创建').trigger('click');
    await flushPromises();
    expect(w.text()).toContain('无法计算下次运行时间');
    expect(ElMessage.error).toHaveBeenCalled();
  });
});
