import { describe, it, expect } from 'vitest';
import router from '../../src/router/index.js';

const routeByPath = (p) => router.getRoutes().find((r) => r.path === p);

/**
 * 安全设置是合并页（密码与登录保护 / 在线会话 / 登录审计）：
 * 三个页签各自是独立子路由，共享同一菜单入口（sys:security）与同一权限点（admin:policy）。
 * 这类「入口只有一个、页面有三个」的合并页最容易在改路由时断链，故固化成回归。
 */
describe('安全设置合并页路由', () => {
  it('入口默认落到密码策略页', () => {
    const parent = routeByPath('/settings/security');
    expect(parent.components.default).toBeTruthy();
    expect(parent.redirect.name).toBe('security-policy');
  });

  it('合并页声明三个 tab（壳按 meta.tabs 渲染）', () => {
    const parent = routeByPath('/settings/security');
    expect(parent.meta.tabs.map((t) => t.to)).toEqual([
      '/settings/security/policy',
      '/settings/security/sessions',
      '/settings/security/login-audit',
    ]);
  });

  it('三个页签各挂独立组件，且都带 admin:policy 与 sys:security 菜单 key', () => {
    const tabs = [
      ['/settings/security/policy', 'security-policy', '密码策略'],
      ['/settings/security/sessions', 'security-sessions', '在线会话'],
      ['/settings/security/login-audit', 'security-login-audit', '登录审计'],
    ];
    for (const [path, name, title] of tabs) {
      const r = routeByPath(path);
      expect(r, path).toBeTruthy();
      expect(r.name).toBe(name);
      expect(r.meta.title).toBe(title);
      expect(r.meta.perm).toBe('admin:policy');
      expect(r.meta.menuKey).toBe('sys:security');
      expect(r.components.default).toBeTruthy();
    }
  });

  it('旧 /settings/rbac/policy 深链仍重定向到安全设置首个页签', () => {
    const legacy = routeByPath('/settings/rbac/policy');
    expect(legacy.redirect.name).toBe('security-policy');
  });
});
