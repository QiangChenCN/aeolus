import { describe, it, expect, vi, beforeEach } from 'vitest';
import { mount, flushPromises } from '@vue/test-utils';

// 受限角色（只有 admin:sso、没有 admin:bot）的页面行为：
// 机器人区块不渲染、不请求机器人接口；SSO 区块渲染并只请求 SSO 配置接口。
// 后端端点级隔离已实测（/api/auth/dingtalk/sso-config 200，/api/ding/* 403），
// 这里补前端分块渲染的回归测试。

vi.mock('@shared/stores/auth.js', () => ({
  useAuthStore: () => ({ hasPerm: (p) => perms.includes(p) }),
}));
vi.mock('@shared/stores/app.js', () => ({
  useAppStore: () => ({ confirmDialog: vi.fn(async () => true) }),
}));

vi.mock('@shared/api/dashboards.js', () => ({
  dingAuthStart: vi.fn(async () => ({ ok: true })),
  dingAuthStatus: vi.fn(async () => ({ ok: true, loggedIn: false })),
  dingAuthLogout: vi.fn(async () => ({ ok: true })),
  dingConfig: vi.fn(async () => ({ ok: true, config: { enabled: true, corpId: 'c' } })),
  saveDingConfig: vi.fn(async () => ({ ok: true })),
  dingVersion: vi.fn(async () => ({ ok: true, version: 'v1' })),
  dingUpgradeCheck: vi.fn(async () => ({ ok: true })),
  dingUpgrade: vi.fn(async () => ({ ok: true })),
  dingUpgradeStatus: vi.fn(async () => ({ ok: true })),
  getDingSendSettings: vi.fn(async () => ({ ok: true, settings: { aiTag: false } })),
  saveDingSendSettings: vi.fn(async () => ({ ok: true })),
  getSsoConfig: vi.fn(async () => ({
    ok: true,
    config: { enabled: true, active: true, appKey: 'dingxxx', corpId: 'c', oauthRedirectUri: 'https://x/cb' },
  })),
  saveSsoConfig: vi.fn(async () => ({ ok: true })),
}));

import {
  dingConfig, dingAuthStatus, getDingSendSettings, getSsoConfig,
} from '@shared/api/dashboards.js';
import DingtalkSettingsView from '../../src/features/dingtalk-settings/DingtalkSettingsView.vue';

let perms = [];

const DIRECTIVES = { perm: {} };

function mountView() {
  return mount(DingtalkSettingsView, { global: { directives: DIRECTIVES } });
}

describe('钉钉集成页 · 权限分块渲染', () => {
  beforeEach(() => {
    perms = [];
    vi.clearAllMocks();
  });

  it('只有 admin:sso 时：渲染 SSO 区块，不渲染机器人区块', async () => {
    perms = ['admin:sso'];
    const w = mountView();
    await flushPromises();
    const text = w.text();
    expect(text).toContain('钉钉单点登录 (SSO) 配置');
    expect(text).not.toContain('钉钉 DWS');
  });

  it('只有 admin:sso 时：不请求机器人接口，只请求 SSO 配置', async () => {
    perms = ['admin:sso'];
    mountView();
    await flushPromises();
    expect(getSsoConfig).toHaveBeenCalled();
    expect(dingConfig).not.toHaveBeenCalled();
    expect(dingAuthStatus).not.toHaveBeenCalled();
    expect(getDingSendSettings).not.toHaveBeenCalled();
  });

  it('只有 admin:bot 时：渲染机器人区块，不请求 SSO 配置', async () => {
    perms = ['admin:bot'];
    const w = mountView();
    await flushPromises();
    expect(w.text()).toContain('钉钉 DWS');
    expect(w.text()).not.toContain('钉钉单点登录 (SSO) 配置');
    expect(dingConfig).toHaveBeenCalled();
    expect(getSsoConfig).not.toHaveBeenCalled();
  });

  it('两者都有时：两个区块都渲染', async () => {
    perms = ['admin:bot', 'admin:sso'];
    const w = mountView();
    await flushPromises();
    expect(w.text()).toContain('钉钉 DWS');
    expect(w.text()).toContain('钉钉单点登录 (SSO) 配置');
  });
});
