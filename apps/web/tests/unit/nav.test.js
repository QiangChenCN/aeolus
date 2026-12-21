import { describe, it, expect, beforeEach } from 'vitest';
import { createPinia, setActivePinia } from 'pinia';
import { navTo, openActiveAncestors } from '@shared/utils/nav.js';
import { useAppStore } from '@shared/stores/app.js';

// navTo 是纯函数（不依赖 useRoute），映射任务中心侧栏 kind -> 路由路径。
// 这是前端路由导航的核心映射，回归它会直接暴露「点了菜单跳错页」。
describe('navTo', () => {
  const cases = [
    ['home', '/'],
    ['tasks', '/tasks'],
    ['history', '/history'],
    ['standard', '/standard'],
    ['attendPeriod', '/attend-period'],
    ['realtimeMonitor', '/service-quality'], // 旧 kind 兼容：原实时监控已重命名为服务质量
    ['serviceQuality', '/service-quality'],
    ['serviceQualityHistory', '/service-quality-history'],
    ['timeout', '/timeout'],
    ['imContact', '/im-contact'],
    ['unsatisfied', '/unsatisfied'],
    ['cron', '/schedules'],
    ['assessService', '/assess/service'],
    ['assessStandard', '/assess/standard'],
    ['rbac-users', '/settings/rbac/users'],
    ['rbac-roles', '/settings/rbac/roles'],
    ['security-policy', '/settings/security/policy'],
    ['security', '/settings/security'],
    ['rbac', '/settings/rbac'],
    ['profile', '/settings/profile'],
    ['sys-integrations', '/settings/integrations'],
    ['sys-credentials', '/settings/credentials'],
    ['hr-org', '/hr/org'],
    ['hr-org-positions', '/hr/positions'],
    ['photoRectify', '/common-tools/photo-rectify'],
  ];

  it.each(cases)('kind=%s -> %s', (kind, expected) => {
    expect(navTo({ kind })).toBe(expected);
  });

  it('botcfg 带 id 拼接路径', () => {
    expect(navTo({ kind: 'botcfg', id: '42' })).toBe('/bot/42');
  });

  it('botcfg 无 id 回落到实例管理页', () => {
    expect(navTo({ kind: 'botcfg' })).toBe('/bot/instances');
  });

  it('未知 kind 回落到首页', () => {
    expect(navTo({ kind: 'something-else' })).toBe('/');
  });
});

/**
 * 路由切换时的展开行为（主流后台做法：展开状态跟随当前路由）：
 *   · 命中二级子项 / 父级自身的一级页面 → 展开所属父级
 *   · 未命中任何分组（如首页 /）→ 收起所有父级，避免离开后仍停留在展开态
 */
describe('openActiveAncestors', () => {
  const TREE = [
    {
      type: 'parent', key: 'bot', name: 'Bot 管理', kind: 'botcfg', id: 'manage',
      children: [
        { type: 'leaf', key: 'bot:bots', kind: 'bot-accounts', id: '', name: '机器人' },
      ],
    },
    {
      type: 'parent', key: 'dash', name: '实时监控',
      children: [
        { type: 'leaf', key: 'dash:serviceQuality', kind: 'serviceQuality', id: '', name: '服务质量' },
      ],
    },
  ];

  beforeEach(() => {
    localStorage.clear();
    setActivePinia(createPinia());
  });

  it('命中二级子项时展开所属父级，并收起未命中的父级', () => {
    const app = useAppStore();
    openActiveAncestors(TREE, { meta: { kind: 'bot-accounts', id: '' }, params: {} });
    expect(app.navOpen.bot).toBe(true);
    expect(app.navOpen.dash).toBe(false);
  });

  it('命中父级自身的一级页面时也展开该父级', () => {
    const app = useAppStore();
    openActiveAncestors(TREE, { meta: { kind: 'botcfg', id: 'manage' }, params: {} });
    expect(app.navOpen.bot).toBe(true);
  });

  it('未命中任何分组（如首页）时收起所有父级', () => {
    const app = useAppStore();
    app.setNavOpen('bot', true);
    app.setNavOpen('dash', true);
    openActiveAncestors(TREE, { meta: { kind: 'home', id: '' }, params: {} });
    expect(app.navOpen.bot).toBe(false);
    expect(app.navOpen.dash).toBe(false);
  });
});
