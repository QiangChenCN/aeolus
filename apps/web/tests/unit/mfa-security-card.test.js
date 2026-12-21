import { describe, it, expect, vi, beforeEach } from 'vitest';
import { mount, flushPromises } from '@vue/test-utils';

// 个人中心的双因子绑定卡片：状态展示、绑定流程、恢复码一次性展示、关闭需确认。

const api = vi.hoisted(() => ({
  fetchMfaStatus: vi.fn(),
  setupMfa: vi.fn(),
  enableMfa: vi.fn(),
  disableMfa: vi.fn(),
  regenerateMfaRecoveryCodes: vi.fn(),
}));

vi.mock('@shared/api/auth.js', () => api);
vi.mock('qrcode', () => ({
  default: { toDataURL: vi.fn(async () => 'data:image/png;base64,AAA') },
}));

import MfaSecurityCard from '../../src/features/profile-info/MfaSecurityCard.vue';

function mountCard() {
  return mount(MfaSecurityCard, { global: { directives: { perm: {} } } });
}

describe('个人中心 · 双因子认证卡片', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    api.fetchMfaStatus.mockResolvedValue({ ok: true, enabled: false, required: false, recoveryLeft: 0 });
  });

  it('未启用时展示引导文案与「启用」入口', async () => {
    const w = mountCard();
    await flushPromises();
    expect(w.text()).toContain('双因子认证');
    expect(w.text()).toContain('绑定验证器 App');
    expect(w.findAll('button').some((b) => b.text().includes('启用'))).toBe(true);
  });

  it('管理员强制时提示「请立即完成绑定」', async () => {
    api.fetchMfaStatus.mockResolvedValue({ ok: true, enabled: false, required: true, recoveryLeft: 0 });
    const w = mountCard();
    await flushPromises();
    expect(w.text()).toContain('请立即完成绑定');
  });

  it('已启用时展示状态与剩余恢复码数，并提供关闭入口', async () => {
    api.fetchMfaStatus.mockResolvedValue({ ok: true, enabled: true, required: false, recoveryLeft: 5 });
    const w = mountCard();
    await flushPromises();
    expect(w.text()).toContain('已启用');
    expect(w.text()).toContain('剩余 5 个恢复码');
    expect(w.findAll('button').some((b) => b.text().includes('关闭'))).toBe(true);
  });

  it('绑定流程：生成密钥 → 输入动态码 → 启用并展示一次性恢复码', async () => {
    api.setupMfa.mockResolvedValue({ ok: true, secret: 'SECRETKEY', uri: 'otpauth://totp/Aeolus:u?secret=SECRETKEY' });
    api.enableMfa.mockResolvedValue({ ok: true, recovery_codes: ['AAAA-BBBB', 'CCCC-DDDD'] });
    const w = mountCard();
    await flushPromises();
    await w.findAll('button').find((b) => b.text().includes('启用')).trigger('click');
    await flushPromises();
    expect(api.setupMfa).toHaveBeenCalled();
    expect(w.find('img.mfa-qr').exists()).toBe(true);
    const codeInput = w.find('input[placeholder="请输入动态码"]');
    await codeInput.setValue('123456');
    await w.findAll('button').find((b) => b.text().includes('确认启用')).trigger('click');
    await flushPromises();
    expect(api.enableMfa).toHaveBeenCalledWith('123456');
    expect(w.text()).toContain('AAAA-BBBB');
    expect(w.text()).toContain('请立即保存恢复码');
  });

  it('关闭双因子必须提供动态码或恢复码', async () => {
    api.fetchMfaStatus.mockResolvedValue({ ok: true, enabled: true, required: false, recoveryLeft: 3 });
    api.disableMfa.mockResolvedValue({ ok: true });
    const w = mountCard();
    await flushPromises();
    await w.findAll('button').find((b) => b.text().includes('关闭')).trigger('click');
    await flushPromises();
    await w.find('input[placeholder="请输入动态码或恢复码"]').setValue('123456');
    await w.findAll('button').find((b) => b.text().includes('关闭双因子')).trigger('click');
    await flushPromises();
    expect(api.disableMfa).toHaveBeenCalledWith('123456');
  });
});
