import { beforeEach, describe, expect, it } from 'vitest';
import { mount } from '@vue/test-utils';
import BotLegacyAdapterHelp from '../../../src/features/bot-console/BotLegacyAdapterHelp.vue';

/**
 * 旧版适配器说明气泡（对齐 LangBot 的 LegacyAdapterHelp）。
 *
 * 原文很长，LangBot 放在问号 Popover 里，本项目同样点开才看。
 * 文案必须与 zh-Hans.ts 的 bots.legacyAdaptersHint 逐字一致。
 */
describe('BotLegacyAdapterHelp 旧版适配器说明', () => {
  let wrapper;

  beforeEach(() => {
    document.body.innerHTML = '';
    wrapper = mount(BotLegacyAdapterHelp, { attachTo: document.body });
  });

  it('渲染一个可点击的问号入口', () => {
    const trigger = wrapper.find('.bl-hp-trigger');
    expect(trigger.exists()).toBe(true);
    expect(trigger.attributes('aria-label')).toBe('旧版适配器');
  });

  it('点开后展示 LangBot 的 legacyAdaptersHint 全文', async () => {
    await wrapper.find('.bl-hp-trigger').trigger('click');
    await new Promise((r) => setTimeout(r, 0));

    const text = document.body.textContent || '';
    expect(text).toContain('旧版适配器');
    expect(text).toContain('旧版主要用于消息收发，保留用于兼容已有机器人配置。');
    expect(text).toContain('新版是同一平台的事件驱动接入，除消息外，还可处理该平台支持的好友请求、群成员变化等事件，并通过事件路由交给处理器。');
    expect(text).toContain('新建机器人优先选择新版。已有机器人可继续使用旧版；切换时请按新版接入要求重新检查连接参数和事件路由，并非直接升级平台账号。');
  });
});
