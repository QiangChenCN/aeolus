import { describe, it, expect, vi, beforeEach } from 'vitest';
import { mount, flushPromises } from '@vue/test-utils';
import { createPinia } from 'pinia';
import WecomSettingsView from '../../src/features/wecom-settings/WecomSettingsView.vue';
import { wecomConfig, wecomStatus, wecomUpdateStatus } from '@shared/api/wecom.js';

/* 授权状态与扫码/安装按钮的联动回归。每个用例显式重置默认 mock，避免 once 队列跨用例污染。 */
vi.mock('@shared/api/wecom.js', () => ({
  wecomConfig: vi.fn(async () => ({ ok: true, binPath: 'wecom-cli', configDir: '/tmp/wecom', timeoutSec: 60, binFound: true })),
  saveWecomConfig: vi.fn(async () => ({ ok: true })),
  wecomStatus: vi.fn(async () => ({ ok: true, authorized: false, raw: 'unauthorized' })),
  wecomVersion: vi.fn(async () => ({ ok: true, version: 'wecom-cli 1.3.4' })),
  wecomSchema: vi.fn(async () => ({ ok: true, stdout: '' })),
  wecomInvoke: vi.fn(async () => ({ ok: true })),
  wecomAuthInit: vi.fn(async () => ({ ok: true })),
  wecomAuthCancel: vi.fn(async () => ({ ok: true })),
  wecomQrcode: vi.fn(async () => ({ ok: true, ready: false })),
  wecomAuthLog: vi.fn(async () => ({ ok: true, log: '' })),
  wecomUpdateCheck: vi.fn(async () => ({ ok: true, current: '1.3.4', latest: '9.9.9', needsUpdate: true })),
  wecomUpdateStatus: vi.fn(async () => ({ running: false, phase: 'idle', detail: '', percent: 0, error: null })),
  wecomUpdateStart: vi.fn(async () => ({ running: true, phase: 'checking', detail: '检查版本', percent: 1, error: null })),
  wecomInstall: vi.fn(async () => ({ kind: 'install', running: true, phase: 'install', detail: '安装中', percent: 1, error: null })),
}));

const mountView = () => mount(WecomSettingsView, {
  global: { plugins: [createPinia()], directives: { perm: {} } },
});

beforeEach(() => {
  vi.clearAllMocks();
  vi.mocked(wecomConfig).mockReset().mockResolvedValue({
    ok: true, binPath: 'wecom-cli', configDir: '/tmp/wecom', timeoutSec: 60, binFound: true, npmBin: 'npm',
  });
  vi.mocked(wecomStatus).mockReset().mockResolvedValue({ ok: true, authorized: false, raw: 'unauthorized' });
  vi.mocked(wecomUpdateStatus).mockReset().mockResolvedValue({
    running: false, phase: 'idle', detail: '', percent: 0, error: null,
  });
});

describe('企业微信授权按钮状态', () => {
  it('已授权时隐藏扫码授权，只显示已授权提示', async () => {
    vi.mocked(wecomStatus).mockResolvedValue({ ok: true, authorized: true, raw: 'authorized' });
    const wrapper = mountView();
    await flushPromises();
    expect(wrapper.text()).not.toContain('扫码授权');
    expect(wrapper.text()).toContain('已授权，无需扫码');
  });

  it('未授权时显示扫码授权入口', async () => {
    const wrapper = mountView();
    await flushPromises();
    expect(wrapper.text()).toContain('扫码授权');
    expect(wrapper.text()).not.toContain('已授权，无需扫码');
  });

  it('未检测到 CLI 时显示安装按钮', async () => {
    vi.mocked(wecomConfig).mockResolvedValue({
      ok: true, binPath: 'wecom-cli', configDir: '/tmp/wecom', timeoutSec: 60, binFound: false, npmBin: 'npm',
    });
    const wrapper = mountView();
    await flushPromises();
    expect(wrapper.text()).toContain('未检测到 wecom-cli');
    expect(wrapper.findAll('button').some((b) => b.text().trim() === '安装 CLI')).toBe(true);
  });

  it('页面加载时不显示上次已结束的升级失败状态', async () => {
    vi.mocked(wecomUpdateStatus).mockResolvedValue({
      running: false, phase: 'error', detail: '更新失败', percent: 50, error: 'npm ERR! mock failure',
    });
    const wrapper = mountView();
    await flushPromises();
    expect(wrapper.text()).not.toContain('npm ERR! mock failure');
    expect(wrapper.text()).not.toContain('更新失败');
  });

  it('检查更新后，存在新版本时出现更新按钮', async () => {
    const wrapper = mountView();
    await flushPromises();
    const checkBtn = wrapper.findAll('button').find((b) => b.text().trim() === '检查更新');
    expect(checkBtn).toBeTruthy();
    await checkBtn.trigger('click');
    await flushPromises();
    expect(wrapper.text()).toContain('最新版本：9.9.9');
    expect(wrapper.findAll('button').some((b) => b.text().trim() === '更新')).toBe(true);
  });
});
