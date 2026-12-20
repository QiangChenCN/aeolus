import { describe, expect, it } from 'vitest';
import { mount } from '@vue/test-utils';
import ProactiveNotice from '../../../src/features/bot-console/ProactiveNotice.vue';

/**
 * 主动消息能力提示（对齐 LangBot 的 ProactiveNotice）。
 *
 * level=yes 显示「这个平台允许机器人主动发消息。」+ 问号详情气泡；
 * level=limited 显示限制说明；unknown / 缺失不显示。
 * 文案逐字对齐 LangBot zh-Hans.ts 的 proactive.*。
 */
const YES_INFO = {
  level: 'yes',
  notes: ['机器人需要已安装到组织并开启单聊能力。', '群自定义机器人（Webhook）：每分钟最多 20 条，超出后限流 10 分钟。'],
  source: 'https://open.dingtalk.com/document/orgapp/custom-robots-send-group-messages',
  checked: '2026-12-02',
};

describe('ProactiveNotice 主动消息提示', () => {
  it('level=yes 显示「允许」文案与问号入口', () => {
    const w = mount(ProactiveNotice, { props: { info: YES_INFO } });
    expect(w.text()).toContain('这个平台允许机器人主动发消息。');
    expect(w.find('.bl-hp-trigger').exists()).toBe(true);
  });

  it('问号气泡展示 LangBot 的限制说明与核对日期', async () => {
    document.body.innerHTML = '';
    const w = mount(ProactiveNotice, { props: { info: YES_INFO }, attachTo: document.body });
    await w.find('.bl-hp-trigger').trigger('click');
    await new Promise((r) => setTimeout(r, 0));
    const text = document.body.textContent || '';
    expect(text).toContain('机器人需要已安装到组织并开启单聊能力。');
    expect(text).toContain('核对于 2026-12-02');
    expect(text).toContain('官方规则');
  });

  it('level=limited 直接显示限制说明列表', () => {
    const w = mount(ProactiveNotice, {
      props: {
        info: { level: 'limited', notes: ['收到消息后 60 分钟内可以回复（私聊最多 4 条，群聊 5 条）。'], checked: '2026-12-02' },
      },
    });
    expect(w.text()).toContain('这个平台限制机器人主动发消息（定时任务、提醒）：');
    expect(w.text()).toContain('收到消息后 60 分钟内可以回复');
  });

  it('unknown / 无 info 时不渲染', () => {
    expect(mount(ProactiveNotice, { props: { info: null } }).find('.pn-wrap').exists()).toBe(false);
    expect(mount(ProactiveNotice, { props: { info: { level: 'unknown', notes: [] } } }).find('.pn-wrap').exists()).toBe(false);
  });
});
