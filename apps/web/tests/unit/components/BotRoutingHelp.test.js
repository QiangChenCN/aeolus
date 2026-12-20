import { beforeEach, describe, expect, it } from 'vitest';
import { mount } from '@vue/test-utils';
import BotRoutingHelp from '../../../src/features/bot-console/BotRoutingHelp.vue';

/**
 * 事件路由说明气泡（对齐 LangBot 的 EventRoutingHelp）。
 *
 * 触发按钮是标题旁的问号，点开后展示 LangBot 的 bots.routingHelp.* 文案
 * 与「事件 → Agent」三链路示意。
 */
describe('BotRoutingHelp 事件路由说明', () => {
  let wrapper;

  beforeEach(() => {
    document.body.innerHTML = '';
    wrapper = mount(BotRoutingHelp, { attachTo: document.body });
  });

  it('渲染一个可点击的问号入口', () => {
    const trigger = wrapper.find('.bl-hp-trigger');
    expect(trigger.exists()).toBe(true);
    expect(trigger.attributes('aria-label')).toBe('什么是事件路由？');
  });

  it('点开后展示 LangBot 的 routingHelp 文案与三条链路', async () => {
    await wrapper.find('.bl-hp-trigger').trigger('click');
    await new Promise((r) => setTimeout(r, 0));

    const text = document.body.textContent || '';
    expect(text).toContain('什么是事件路由？');
    expect(text).toContain('机器人不只会收到消息，也会收到好友请求、加入群聊等事件。');
    expect(text).toContain('机器人收到事件');
    expect(text).toContain('交给不同 Agent');
    expect(text).toContain('收到消息');
    expect(text).toContain('好友请求');
    expect(text).toContain('加入群聊');
    expect(text).toContain('问答 Agent → 回复');
    expect(text).toContain('审核 Agent → 处理申请');
    expect(text).toContain('欢迎 Agent → 打招呼');
    expect(text).toContain('按您设置的规则分配 · 示例');
    expect(text).toContain('Agent 按您的指令调用工具，完成回复、审核等操作。');
  });
});
