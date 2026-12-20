import { beforeEach, describe, expect, it, vi } from 'vitest';
import { flushPromises, mount } from '@vue/test-utils';

const { fetchPushWebhooks, testPushWebhook, createPushWebhook, updatePushWebhook, ElMessage } = vi.hoisted(() => ({
  fetchPushWebhooks: vi.fn(),
  testPushWebhook: vi.fn(),
  createPushWebhook: vi.fn(),
  updatePushWebhook: vi.fn(),
  ElMessage: { success: vi.fn(), error: vi.fn(), warning: vi.fn() },
}));

vi.mock('../../src/features/bot-console/bot-api.js', () => ({
  fetchPushWebhooks,
  testPushWebhook,
  createPushWebhook,
  updatePushWebhook,
  deletePushWebhook: vi.fn(),
  rotatePushWebhook: vi.fn(),
}));
vi.mock('element-plus', async (importOriginal) => {
  const actual = await importOriginal();
  return { ...actual, ElMessage };
});

import BotPushWebhookPanel from '../../src/features/bot-console/BotPushWebhookPanel.vue';

const HOOK = {
  uuid: 'hook-1', name: '运营告警', target_type: 'person', target_id: 'u1001',
  keywords: [], enabled: true, secret: '', url: '/open-apis/bot/v2/hook/tok',
  last_used_at: 0, last_error: '',
};

const mountPanel = (props = {}) => mount(BotPushWebhookPanel, { props: { botId: 'bot-1', ...props } });

/** 找到文本完全匹配的操作按钮。 */
const buttonByText = (w, text) => w.findAll('.el-button').filter((b) => b.text() === text)[0];

/** 是否存在文本完全匹配的操作按钮。 */
const hasButton = (w, text) => w.findAll('.el-button').some((b) => b.text() === text);

beforeEach(() => {
  fetchPushWebhooks.mockReset();
  fetchPushWebhooks.mockResolvedValue({ items: [HOOK] });
  testPushWebhook.mockReset();
  createPushWebhook.mockReset();
  createPushWebhook.mockResolvedValue({ ok: true, item: { ...HOOK, uuid: 'hook-2' } });
  updatePushWebhook.mockReset();
  updatePushWebhook.mockResolvedValue({ ok: true, item: HOOK });
  ElMessage.success.mockReset();
  ElMessage.error.mockReset();
});

describe('BotPushWebhookPanel 推送链接', () => {
  it('发送测试按钮走真实测试端点，成功时提示已发送', async () => {
    testPushWebhook.mockResolvedValue({ ok: true, reply: '收到' });
    const w = mountPanel({ sessionId: 'person_u1001' });
    await flushPromises();

    await buttonByText(w, '发送测试').trigger('click');
    await flushPromises();

    expect(testPushWebhook).toHaveBeenCalledWith('bot-1', 'hook-1');
    expect(ElMessage.success).toHaveBeenCalled();
  });

  it('测试失败时如实提示错误，不伪装成功', async () => {
    testPushWebhook.mockResolvedValue({ ok: false, error: 'Webhook disabled' });
    const w = mountPanel({ sessionId: 'person_u1001' });
    await flushPromises();

    await buttonByText(w, '发送测试').trigger('click');
    await flushPromises();

    expect(ElMessage.error).toHaveBeenCalledWith('Webhook disabled');
    expect(ElMessage.success).not.toHaveBeenCalled();
  });

  it('测试抛异常时提示异常信息', async () => {
    testPushWebhook.mockRejectedValue(new Error('网络不通'));
    const w = mountPanel({ sessionId: 'person_u1001' });
    await flushPromises();

    await buttonByText(w, '发送测试').trigger('click');
    await flushPromises();

    expect(ElMessage.error).toHaveBeenCalledWith('网络不通');
  });

  it('会话级推送链接：列表按会话过滤，新建时带上 session_id 与会话推导出的目标', async () => {
    const w = mountPanel({ sessionId: 'groupmember_2_g1_u2' });
    await flushPromises();

    expect(fetchPushWebhooks).toHaveBeenCalledWith('bot-1', 'groupmember_2_g1_u2');

    await buttonByText(w, '新建推送链接').trigger('click');
    await flushPromises();

    // 目标由会话推导（对齐 LangBot 的 sessionTarget），表单里不再手填。
    const nameInput = w.findAll('input').find((i) => i.attributes('placeholder') === '例如：告警推送');
    await nameInput.setValue('告警推送');
    await buttonByText(w, '创建').trigger('click');
    await flushPromises();

    expect(createPushWebhook).toHaveBeenCalledWith('bot-1', expect.objectContaining({
      session_id: 'groupmember_2_g1_u2',
      target_type: 'group',
      target_id: 'g1',
      name: '告警推送',
    }));
  });

  it('未绑定会话时不渲染面板（对齐上游：推不出目标就不展示）', async () => {
    const w = mountPanel();
    await flushPromises();

    expect(w.find('.bl-pw').exists()).toBe(false);
  });

  it('编辑推送链接只提交名称、关键词与签名开关', async () => {
    const w = mountPanel({ sessionId: 'person_u1001' });
    await flushPromises();

    await buttonByText(w, '编辑').trigger('click');
    await flushPromises();

    const nameInput = w.findAll('input').find((i) => i.attributes('placeholder') === '例如：告警推送');
    expect(nameInput.element.value).toBe('运营告警');
    await nameInput.setValue('改名后');
    await buttonByText(w, '保存').trigger('click');
    await flushPromises();

    expect(updatePushWebhook).toHaveBeenCalledWith('bot-1', 'hook-1', {
      name: '改名后',
      keywords: [],
      secret_enabled: false,
    });
  });

  it('非管理员看不到链接、密钥与管理操作', async () => {
    fetchPushWebhooks.mockResolvedValue({
      items: [{ ...HOOK, secret: 'sk-1234' }],
    });
    const w = mountPanel({ sessionId: 'person_u1001', canManage: false });
    await flushPromises();

    // 地址与密钥在展开行里，先展开再断言。
    await w.find('.el-table__expand-icon').trigger('click');
    await flushPromises();

    expect(w.text()).toContain('仅管理员可以查看和复制链接。');
    expect(w.text()).not.toContain('/open-apis/bot/v2/hook/tok');
    expect(w.text()).not.toContain('sk-1234');
    expect(hasButton(w, '新建推送链接')).toBe(false);
    expect(hasButton(w, '删除')).toBe(false);
    expect(hasButton(w, '发送测试')).toBe(false);
  });
});
