import { describe, it, expect } from 'vitest';
import { mount, flushPromises } from '@vue/test-utils';
import { createRouter, createMemoryHistory } from 'vue-router';
import { createPinia } from 'pinia';
import SettingsTabShell from '../../src/features/system-settings/SettingsTabShell.vue';

/* 三方集成 tab 壳的渲染与联动回归（不依赖浏览器，覆盖 Playwright 不可用时也能验证）。 */
const tabs = [
  { label: '钉钉', to: '/settings/integrations/dingtalk' },
  { label: '企业微信', to: '/settings/integrations/wecom' },
];
const stub = { render: () => null };
const makeRouter = () => createRouter({
  history: createMemoryHistory(),
  routes: [{
    path: '/settings/integrations',
    redirect: '/settings/integrations/dingtalk',
    meta: { tabs },
    children: tabs.map((t) => ({ path: t.to.split('/').pop(), component: stub })),
  }],
});

describe('三方集成 tab 壳', () => {
  it('两个 tab 正确回显，点击与外部导航都能切换', async () => {
    const router = makeRouter();
    await router.push('/settings/integrations/dingtalk');
    await router.isReady();
    const wrapper = mount(SettingsTabShell, {
      global: { plugins: [router, createPinia()] },
    });
    await flushPromises();

    const items = wrapper.findAll('.el-tabs__item');
    expect(items.map((i) => i.text())).toEqual(['钉钉', '企业微信']);
    expect(wrapper.find('.el-tabs__item.is-active').text()).toBe('钉钉');

    await items[1].trigger('click');
    await flushPromises();
    expect(router.currentRoute.value.path).toBe('/settings/integrations/wecom');
    expect(wrapper.find('.el-tabs__item.is-active').text()).toBe('企业微信');

    await router.push('/settings/integrations/dingtalk');
    await flushPromises();
    expect(wrapper.find('.el-tabs__item.is-active').text()).toBe('钉钉');
  });
});
