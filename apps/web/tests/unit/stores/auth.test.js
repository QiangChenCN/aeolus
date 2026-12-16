import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { setActivePinia, createPinia } from 'pinia';
import { useAuthStore, setLoginRedirector } from '@shared/stores/auth.js';
import { setBearerToken, getBearerToken } from '@shared/api/request.js';

function jsonResponse(data) {
  return {
    ok: true,
    status: 200,
    headers: { get: () => 'application/json' },
    json: async () => data,
  };
}

// 401 清态链路是「cookie 过期但页面不刷新」时最容易回归的地方：
// 旧的 requireLogin 只跳转不清 user，路由守卫会把 /login 弹回首页。
describe('auth store 401 失效处理', () => {
  beforeEach(async () => {
    setActivePinia(createPinia());
    sessionStorage.clear();
    setBearerToken(null);
    globalThis.fetch = vi.fn(async () => jsonResponse({
      authenticated: true,
      user: 'alice',
      role: 'admin',
      perms: ['view'],
      perms_sig: 'sig',
    }));
    // 建立有效会话，同时重置 401 去重标记
    await useAuthStore().bootstrap();
  });

  afterEach(() => setLoginRedirector(null));

  it('401 清空缓存登录态并重定向到登录页', () => {
    const s = useAuthStore();
    expect(s.authenticated).toBe(true);
    const redirect = vi.fn();
    setLoginRedirector(redirect);
    setBearerToken('tk');

    s.handleUnauthorized();

    expect(s.authenticated).toBe(false);
    expect(s.user).toBeNull();
    expect(s.role).toBeNull();
    expect(s.perms).toEqual([]);
    expect(s.permsSig).toBe('');
    expect(s.booted).toBe(false);
    expect(getBearerToken()).toBeNull();
    expect(redirect).toHaveBeenCalledTimes(1);
  });

  it('并发 401 只重定向一次', () => {
    const redirect = vi.fn();
    setLoginRedirector(redirect);
    const s = useAuthStore();

    s.handleUnauthorized();
    s.handleUnauthorized();
    s.handleUnauthorized();

    expect(redirect).toHaveBeenCalledTimes(1);
  });

  it('hasMenu 按后端下发的菜单 key 判定，admin 直通', () => {
    const s = useAuthStore();
    s.role = 'viewer';
    s.menus = ['home', 'dash:timeout'];
    expect(s.hasMenu('home')).toBe(true);
    expect(s.hasMenu('dash:timeout')).toBe(true);
    expect(s.hasMenu('sys:rbac')).toBe(false);
    s.role = 'admin';
    expect(s.hasMenu('sys:rbac')).toBe(true);
  });

  it('401 后重新 bootstrap 不会被旧用户态复活', async () => {
    const s = useAuthStore();
    setLoginRedirector(vi.fn());
    s.handleUnauthorized();

    // 过期 cookie 下 /auth/me 返回 200 + authenticated:false
    globalThis.fetch = vi.fn(async () => jsonResponse({ authenticated: false }));
    await s.bootstrap();

    expect(s.authenticated).toBe(false);
  });
});
