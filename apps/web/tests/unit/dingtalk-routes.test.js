import { describe, it, expect } from 'vitest';
import router from '../../src/router/index.js';

// 路由结构回归：三方集成（钉钉授权/SSO/DWS）留在系统设置；机器人一级模块仅含凭证/实例；旧地址全部兼容。
const routeByPath = (p) => router.getRoutes().find((r) => r.path === p);

describe('机器人与三方集成路由结构', () => {
  it('钉钉授权/SSO/DWS 仍在系统设置下（入口名为三方集成）', () => {
    const r = routeByPath('/settings/integrations');
    expect(r).toBeTruthy();
    expect(r.name).toBe('integrations-settings');
    // 网页标题（meta.title → document.title）为三方集成，子页标题为钉钉集成
    expect(r.meta.title).toBe('三方集成');
    expect(r.meta.kind).toBe('sys-integrations');
    // 钉钉 SSO 已从 admin:bot 拆出独立权限点 admin:sso：入口对两者取并集
    expect(r.meta.perm).toBeUndefined();
    expect(r.meta.perms).toEqual(['admin:bot', 'admin:sso']);
    // 菜单级权限：路由集中映射必须挂上 menuKey，否则菜单守卫拦不住手输 URL
    expect(r.meta.menuKey).toBe('sys:integrations');
    // 旧钉钉地址仅作兼容重定向
    expect(routeByPath('/settings/dingtalk').redirect.name).toBe('integrations-settings');
  });

  it('三方集成为 TabShell 合并页：钉钉/企业微信两个 tab，父 name 与旧重定向保持', () => {
    const parent = routeByPath('/settings/integrations');
    expect(parent.redirect.name).toBe('integrations-dingtalk');
    expect(parent.meta.tabs.map((t) => t.to)).toEqual([
      '/settings/integrations/dingtalk',
      '/settings/integrations/wecom',
    ]);
    // 钉钉页承载机器人授权（admin:bot）+ 钉钉 SSO（admin:sso）；企业微信仍只认 admin:bot
    const ding = routeByPath('/settings/integrations/dingtalk');
    expect(ding.meta.perms).toEqual(['admin:bot', 'admin:sso']);
    const wecom = routeByPath('/settings/integrations/wecom');
    expect(wecom.meta.perm).toBe('admin:bot');
  });

  it('机器人分组为纯分组路由：无 component、无 meta.tabs，避免侧栏与 Tab 双重入口', () => {
    const parent = routeByPath('/bot');
    expect(parent).toBeTruthy();
    expect(parent.component).toBeUndefined();
    expect(parent.meta.tabs).toBeUndefined();
    // 旧路径仅作为兼容重定向保留，不再是机器人模块的页面
    expect(routeByPath('/bot/dingtalk').redirect.name).toBe('integrations-settings');
  });

  it('统一入口是默认落地页，旧子页保留兼容', () => {
    const parent = routeByPath('/bot');
    expect(parent.redirect.name).toBe('bot-manage');
    const manage = routeByPath('/bot/manage');
    expect(manage.name).toBe('bot-manage');
    expect(manage.meta.title).toBe('Bot 管理');
    expect(manage.meta.menuKey).toBe('bot:manage');
  });

  it('统一入口与兼容子页均为 admin:bot 保护的 botcfg 页面', () => {
    for (const p of ['/bot/manage', '/bot/credentials', '/bot/instances', '/bot/assembly']) {
      const r = routeByPath(p);
      expect(r, p).toBeTruthy();
      expect(r.meta.perm, p).toBe('admin:bot');
      expect(r.meta.kind, p).toBe('botcfg');
      expect(r.meta.menuKey, p).toBe('bot:manage');
    }
    expect(routeByPath('/bot/assembly').meta.title).toBe('全局配置');
  });

  it('旧地址重定向到正确归属', () => {
    const cases = [
      ['/settings/dingtalk/auth', 'integrations-settings'],
      ['/bot/dingtalk', 'integrations-settings'],
      ['/settings/dingtalk/credentials', 'bot-credentials'],
      ['/settings/dingtalk/robot', 'bot-credentials'],
      ['/settings/dingtalk/global', 'bot-instances'],
      ['/settings/dingtalk/instance', 'bot-instances'],
      ['/settings/dingtalk/instances', 'bot-instances'],
      ['/bot/global', 'bot-instances'],
      ['/bot/robot', 'bot-credentials'],
      ['/bot/instance', 'bot-instances'],
    ];
    for (const [path, name] of cases) {
      expect(routeByPath(path).redirect.name, path).toBe(name);
    }
  });
});
