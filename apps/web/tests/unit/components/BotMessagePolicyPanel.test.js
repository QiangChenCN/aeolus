import { describe, it, expect } from 'vitest';
import { mount } from '@vue/test-utils';
import BotMessagePolicyPanel from '../../../src/features/bot-console/BotMessagePolicyPanel.vue';
import { normalizePolicy } from '@shared/utils/message-policy.js';

/**
 * 消息策略面板（对齐 LangBot 的 PolicySettings）。
 *
 * 面板只做「编辑 + 摘要」，判定全在后端；这里验证：
 *  - 五组分组与折叠行按 LangBot 结构渲染；
 *  - 每次编辑都写回三段结构（trigger / safety / output），不破坏其他块；
 *  - 访问名单备注与敏感词表走各自的事件。
 */
const mountPanel = (props = {}) => mount(BotMessagePolicyPanel, {
  props: {
    modelValue: normalizePolicy(null),
    sensitiveWords: [],
    ...props,
  },
});

/** 取最近一次 update:modelValue 事件里的策略。 */
const lastPolicy = (w) => w.emitted('update:modelValue').at(-1)[0];

/**
 * 触发 Element Plus 单选/多选控件的选中动作。
 *
 * 这些控件的真实交互入口是内部 input 的 change 事件
 * （radio / segmented 用内部 radio input、checkbox 用 vModelCheckbox、switch 用 onChange），
 * 直接点根节点不会改值。
 */
const pick = async (control) => {
  await control.find('input').trigger('change');
};

/** 勾选型控件：先翻转 DOM 选中态，再触发 change（vModelCheckbox 取的是 el.checked）。 */
const check = async (control) => {
  const input = control.find('input');
  input.element.checked = true;
  await input.trigger('change');
};

describe('BotMessagePolicyPanel 五组消息策略', () => {
  it('渲染 LangBot 的五组分组', () => {
    const w = mountPanel();
    const titles = w.findAll('.bl-mp-group-title').map((n) => n.text());
    expect(titles).toEqual(['谁能触发回复', '怎么读取消息', '安全与限流', '怎么回复', '出错时']);
  });

  it('折叠行默认收起，展开后才显示编辑区', async () => {
    const w = mountPanel();
    const rows = w.findAll('.bl-mp-row');
    expect(rows.length).toBe(11);
    // 默认收起：v-show 写入 display:none
    expect(rows[0].find('.bl-mp-row-body').attributes('style')).toContain('display: none');

    await rows[0].find('.bl-mp-row-head').trigger('click');
    expect(rows[0].find('.bl-mp-row-body').attributes('style') || '').not.toContain('display: none');
  });

  it('中性策略下提示「不拦截任何消息」', () => {
    const w = mountPanel();
    expect(w.find('.bl-mp-hint').text()).toContain('当前默认策略不拦截任何消息');
  });

  it('群聊回复条件：切到「满足条件时才回复」写回 trigger 段', async () => {
    const w = mountPanel();
    await w.findAll('.bl-mp-row')[0].find('.bl-mp-row-head').trigger('click');
    const radios = w.findAll('.bl-mp-row')[0].findAll('.el-segmented__item');
    await pick(radios[1]);

    const p = lastPolicy(w);
    expect(p.trigger['group-respond-rules'].enabled).toBe(true);
    // 其他块不受影响
    expect(p.safety['rate-limit'].enabled).toBe(false);
    expect(p.output['force-delay']).toEqual({ min: 0, max: 0 });
  });

  it('群聊回复条件：勾选「被 @ 机器人时」写回 at', async () => {
    const policy = normalizePolicy({ trigger: { 'group-respond-rules': { enabled: true } } });
    const w = mountPanel({ modelValue: policy });
    await w.findAll('.bl-mp-row')[0].find('.bl-mp-row-head').trigger('click');

    const checkbox = w.findAll('.bl-mp-row')[0].find('.el-checkbox');
    await check(checkbox);

    expect(lastPolicy(w).trigger['group-respond-rules'].at).toBe(true);
  });

  it('群聊回复条件：摘要随条件变化', async () => {
    const w = mountPanel();
    const sum = () => w.findAll('.bl-mp-row')[0].find('.bl-mp-row-sum').text();
    expect(sum()).toBe('回复所有群消息');

    const policy = normalizePolicy({ trigger: { 'group-respond-rules': { enabled: true, at: true } } });
    const w2 = mountPanel({ modelValue: policy });
    expect(w2.findAll('.bl-mp-row')[0].find('.bl-mp-row-sum').text()).toBe('满足任一条件时回复：被 @');
  });

  it('访问控制：切到白名单只改 mode，另一份名单保留（对齐 LangBot）', async () => {
    const policy = normalizePolicy({
      trigger: { 'access-control': { mode: 'blacklist', blacklist: ['person_1'] } },
    });
    const w = mountPanel({ modelValue: policy });
    await w.findAll('.bl-mp-row')[1].find('.bl-mp-row-head').trigger('click');

    const radios = w.findAll('.bl-mp-row')[1].findAll('.el-segmented__item');
    await pick(radios[2]);

    const access = lastPolicy(w).trigger['access-control'];
    expect(access.mode).toBe('whitelist');
    // 切到白名单不清黑名单：两份名单在存储里并存，界面上只显示当前模式那份
    expect(access.blacklist).toEqual(['person_1']);
  });

  it('访问控制：切到「所有人」清空黑名单与备注', async () => {
    const policy = normalizePolicy({
      trigger: {
        'access-control': {
          mode: 'blacklist',
          blacklist: ['person_1'],
          'blacklist-notes': [{ entry: 'person_1', note: '客服工作号' }],
        },
      },
    });
    const w = mountPanel({ modelValue: policy });
    await w.findAll('.bl-mp-row')[1].find('.bl-mp-row-head').trigger('click');

    const radios = w.findAll('.bl-mp-row')[1].findAll('.el-segmented__item');
    await pick(radios[0]);

    const access = lastPolicy(w).trigger['access-control'];
    expect(access.mode).toBe('blacklist');
    expect(access.blacklist).toEqual([]);
    expect(access['blacklist-notes']).toEqual([]);
  });

  it('访问控制：备注按会话逐条保存', async () => {
    const policy = normalizePolicy({
      trigger: { 'access-control': { mode: 'blacklist', blacklist: ['person_1', 'group_2'] } },
    });
    const w = mountPanel({ modelValue: policy });
    await w.findAll('.bl-mp-row')[1].find('.bl-mp-row-head').trigger('click');

    const noteInputs = w.findAll('.bl-mp-row')[1].findAll('.bl-mp-note-row .el-input__inner');
    expect(noteInputs.length).toBe(2);
    await noteInputs[0].setValue('客服工作号');
    await w.vm.$nextTick();

    const notes = lastPolicy(w).trigger['access-control']['blacklist-notes'];
    expect(notes).toEqual([{ entry: 'person_1', note: '客服工作号' }]);
  });

  it('限流：打开开关并设置窗口与条数', async () => {
    const w = mountPanel();
    const row = w.findAll('.bl-mp-row')[6];
    await row.find('.bl-mp-row-head').trigger('click');
    await pick(row.find('.el-switch'));

    const rate = lastPolicy(w).safety['rate-limit'];
    expect(rate.enabled).toBe(true);
    expect(rate['window-length']).toBe(60);
    expect(rate.strategy).toBe('drop');
  });

  it('回复延迟：min 不得大于 max', async () => {
    const w = mountPanel();
    const row = w.findAll('.bl-mp-row')[8];
    await row.find('.bl-mp-row-head').trigger('click');
    w.vm.writeDelay(9, 3);
    await w.vm.$nextTick();

    expect(lastPolicy(w).output['force-delay']).toEqual({ min: 9, max: 9 });
  });

  it('出错提示：切换模式写回 output.misc', async () => {
    const w = mountPanel();
    const row = w.findAll('.bl-mp-row')[10];
    await row.find('.bl-mp-row-head').trigger('click');
    const radios = row.findAll('.el-segmented__item');
    await pick(radios[2]);

    expect(lastPolicy(w).output.misc['exception-handling']).toBe('hide');
  });

  it('敏感词表走 update:sensitiveWords 事件', async () => {
    const w = mountPanel();
    const row = w.findAll('.bl-mp-row')[5];
    await row.find('.bl-mp-row-head').trigger('click');
    // 列表输入：回车（或失焦）才把草稿提交进列表（对齐 LangBot 的 ListInput）
    await row.find('.el-input__inner').setValue('违禁词, 另一个');
    await row.find('.el-input__inner').trigger('keydown.enter');

    expect(w.emitted('update:sensitiveWords').at(-1)[0]).toEqual(['违禁词', '另一个']);
    // 敏感词表不写进策略三段结构
    expect(w.emitted('update:modelValue')).toBeFalsy();
  });
});

/**
 * 路由级策略覆盖（对齐 LangBot 的 PolicyScopeSelect / BotMessagePolicyPanel）。
 *
 * 机器人默认策略写在 bot.message_policy 上；单条路由可以叠一层自己的覆盖
 * （EventBinding.policy），并在「沿用默认 / 自定义」之间切换。
 */
describe('BotMessagePolicyPanel 路由级策略', () => {
  const bindings = [
    {
      id: 'route-private', event_pattern: 'message.received', target_type: 'processor',
      target_uuid: 'b1', target_name: '处理器', filters: [], priority: 0, enabled: true,
      description: '私聊直答', order: 0, policy: null,
    },
    {
      id: 'route-group', event_pattern: 'message.received', target_type: 'processor',
      target_uuid: 'b1', target_name: '处理器', filters: [], priority: 0, enabled: true,
      description: '群聊回复', order: 1,
      policy: { trigger: { 'ignore-rules': { prefix: ['广告'] } } },
    },
  ];

  it('作用域选择器列出「收到消息」的路由，并标出沿用默认 / 自定义', () => {
    const w = mountPanel({ bindings });
    expect(w.vm.routes.map((r) => r.key)).toEqual(['route-private', 'route-group']);
    expect(w.vm.routes[0].custom).toBe(false);
    expect(w.vm.routes[1].custom).toBe(true);
    // 默认作用域是机器人默认
    expect(w.vm.effectiveScope).toBe('bot');
  });

  it('沿用默认的路由不可编辑，切到「自定义」后写回该路由的覆盖', async () => {
    const w = mountPanel({ bindings });
    w.vm.onScopeChange('route-private');
    await w.vm.$nextTick();
    expect(w.vm.editable).toBe(false);

    w.vm.setRouteMode('custom');
    await w.vm.$nextTick();
    const next = w.emitted('update:bindings').at(-1)[0];
    expect(next[0].policy).toBeTruthy();
    // 机器人默认策略不受影响
    expect(w.emitted('update:modelValue')).toBeFalsy();
  });

  it('路由作用域下编辑写回该路由的覆盖，不动机器人默认策略', async () => {
    const w = mountPanel({ bindings });
    w.vm.onScopeChange('route-group');
    w.vm.write('trigger', 'group-respond-rules', { enabled: true });
    await w.vm.$nextTick();

    const next = w.emitted('update:bindings').at(-1)[0];
    expect(next[1].policy.trigger['group-respond-rules'].enabled).toBe(true);
    expect(w.emitted('update:modelValue')).toBeFalsy();
  });

  it('「提升为机器人默认」把路由生效的策略写成默认，并清掉等价的路由覆盖', async () => {
    const w = mountPanel({ bindings });
    w.vm.onScopeChange('route-group');
    w.vm.promoteToDefault();
    await w.vm.$nextTick();

    const policy = w.emitted('update:modelValue').at(-1)[0];
    expect(policy.trigger['ignore-rules'].prefix).toEqual(['广告']);
    // 与新默认等价的路由覆盖被清掉（改为沿用默认）
    const next = w.emitted('update:bindings').at(-1)[0];
    expect(next[1].policy).toBeNull();
    // 本身没有覆盖的路由不受影响
    expect(next[0].policy).toBeNull();
  });

  it('切回「沿用默认」会清掉该路由的覆盖', async () => {
    const w = mountPanel({ bindings });
    w.vm.onScopeChange('route-group');
    w.vm.setRouteMode('inherit');
    await w.vm.$nextTick();

    const next = w.emitted('update:bindings').at(-1)[0];
    expect(next[1].policy).toBeNull();
  });
});
