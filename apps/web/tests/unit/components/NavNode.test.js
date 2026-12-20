import { describe, it, expect, beforeEach } from 'vitest';
import { mount, flushPromises } from '@vue/test-utils';
import { createRouter, createMemoryHistory } from 'vue-router';
import { createPinia, setActivePinia } from 'pinia';
import NavNode from '../../../src/components/layout/NavNode.vue';
import { useAppStore } from '@shared/stores/app.js';

// 一级菜单（自带页面）+ 二级子菜单：与侧栏「Bot 管理」同构（kind+id 决定落地页）。
const BOT_PARENT = {
  type: 'parent', key: 'bot', name: 'Bot 管理', icon: 'Robot',
  kind: 'botcfg', id: 'manage',
  children: [
    { type: 'leaf', key: 'bot:schedules', kind: 'bot-schedules', id: '', name: '定时任务', icon: 'AlarmClock' },
    { type: 'leaf', key: 'bot:bots', kind: 'bot-accounts', id: '', name: '机器人', icon: 'Robot' },
  ],
};
const DASH_PARENT = {
  type: 'parent', key: 'dash', name: '实时监控', icon: 'DataLine',
  children: [
    { type: 'leaf', key: 'dash:serviceQuality', kind: 'serviceQuality', id: '', name: '服务质量', icon: 'DataLine' },
  ],
};

const Blank = { template: '<div />' };

async function mountNav(node, siblings = [], initialPath = '/') {
  const router = createRouter({
    history: createMemoryHistory(),
    routes: [
      { path: '/', component: Blank },
      { path: '/bot/manage', component: Blank, meta: { kind: 'botcfg', id: 'manage' } },
      { path: '/bot/schedules', component: Blank, meta: { kind: 'bot-schedules', id: '' } },
      { path: '/bot/bots', component: Blank, meta: { kind: 'bot-accounts', id: '' } },
      { path: '/service-quality', component: Blank, meta: { kind: 'serviceQuality', id: '' } },
    ],
  });
  const pinia = createPinia();
  setActivePinia(pinia);
  await router.push(initialPath);
  await router.isReady();
  const w = mount(NavNode, {
    props: { node, depth: 0, siblings },
    global: { plugins: [pinia, router] },
  });
  return { w, router, app: useAppStore() };
}

/**
 * 侧栏一级菜单交互回归：
 *   · 点击一级菜单 = 进入该一级页面 + 同时展开二级菜单（不再需要额外点箭头）
 *   · 箭头按钮仍是唯一的「收起」入口
 *   · 展开遵循手风琴互斥：同级其它父菜单收起
 */
describe('NavNode 一级菜单点击行为', () => {
  beforeEach(() => {
    localStorage.clear();
  });

  it('点击一级菜单：既跳转到一级页面，又展开二级菜单', async () => {
    const { w, router, app } = await mountNav(BOT_PARENT, ['bot', 'dash']);

    expect(w.find('.nv-main').exists()).toBe(true);
    expect(w.find('.nv-subs-wrap').classes()).not.toContain('open');

    await w.find('.nv-main').trigger('click');
    await flushPromises();

    // 落地一级页面
    expect(router.currentRoute.value.path).toBe('/bot/manage');
    // 二级菜单同时展开
    expect(app.navOpen.bot).toBe(true);
    expect(w.find('.nv-subs-wrap').classes()).toContain('open');
    // 二级菜单项确实渲染出来了
    expect(w.findAll('.nv-subs .nv').length).toBe(2);
  });

  it('箭头按钮单独控制展开/收起，且点击一级菜单不会把已展开的菜单收起', async () => {
    const { w, app } = await mountNav(BOT_PARENT, ['bot', 'dash']);

    await w.find('.nv-arrow-btn').trigger('click');
    expect(app.navOpen.bot).toBe(true);

    await w.find('.nv-arrow-btn').trigger('click');
    expect(app.navOpen.bot).toBe(false);

    // 一级链接只负责「展开」，收起交给箭头
    await w.find('.nv-main').trigger('click');
    expect(app.navOpen.bot).toBe(true);
  });

  it('展开一级菜单时收起同级其它父菜单（手风琴互斥）', async () => {
    const { w, app } = await mountNav(BOT_PARENT, ['bot', 'dash']);
    app.setNavOpen('dash', true);

    await w.find('.nv-main').trigger('click');

    expect(app.navOpen.bot).toBe(true);
    expect(app.navOpen.dash).toBe(false);
  });

  it('一级链接的高亮与落地页一致', async () => {
    const { w } = await mountNav(BOT_PARENT, ['bot'], '/bot/manage');
    expect(w.find('.nv-main').classes()).toContain('on');
  });
});
