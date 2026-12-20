import { describe, it, expect } from 'vitest';
import { mount } from '@vue/test-utils';
import BotSupportedEventsDialog from '../../../src/features/bot-console/BotSupportedEventsDialog.vue';

/**
 * 「支持的事件」弹窗（对齐 LangBot 的支持事件对话框）。
 *
 * 数据来自两处：
 *  - 当前适配器支持哪些事件：渠道清单的 supportedEvents；
 *  - 事件叫什么、描述是什么：后端事件目录（GET api/bot/events）。
 *
 * el-dialog 的内容渲染依赖「先关后开」的过渡流程（Element Plus 在 mounted 时
 * 只渲染遮罩，open 后才渲染 body），所以这里统一先以关闭态挂载再打开。
 */
const CATALOG = [
  { key: 'message.received', label: '收到消息', description: '用户或群组向机器人发送新消息。', namespace: 'message' },
  { key: 'group.member_joined', label: '成员加入群组', description: '有成员加入机器人所在群组。', namespace: 'group' },
  { key: 'friend.request_received', label: '收到好友请求', description: '有人请求添加机器人为好友。', namespace: 'friend' },
];

/** 命名空间目录（后端唯一来源）。 */
const NAMESPACES = [
  { key: 'message', label: '消息', description: '匹配消息接收、编辑、删除和表态事件。' },
  { key: 'group', label: '群组', description: '匹配群成员变动、群信息更新等群组事件。' },
  { key: 'friend', label: '好友', description: '匹配好友请求、好友添加成功等好友关系事件。' },
];

const mountDialog = async (props = {}) => {
  const w = mount(BotSupportedEventsDialog, {
    props: { modelValue: false, events: [], catalog: [], namespaces: NAMESPACES, ...props },
  });
  await w.setProps({ modelValue: true });
  return w;
};

describe('BotSupportedEventsDialog 支持的事件', () => {
  it('显示可选模式总数（含全部事件通配）', async () => {
    const w = await mountDialog({
      events: ['message.received', 'group.member_joined', 'friend.request_received'],
      catalog: CATALOG,
    });
    expect(w.text()).toContain('共 4 类');
  });

  it('按 groupEventPatterns 分组，全部事件排最前', async () => {
    const w = await mountDialog({
      events: ['message.received', 'group.member_joined', 'friend.request_received'],
      catalog: CATALOG,
    });
    const groups = w.findAll('.bl-ev-group');
    expect(groups).toHaveLength(4);
    expect(groups[0].find('.bl-ev-group-title').text()).toBe('全部事件');
    expect(groups[1].find('.bl-ev-group-title').text()).toBe('好友');
    expect(groups[2].find('.bl-ev-group-title').text()).toBe('群组');
    expect(groups[3].find('.bl-ev-group-title').text()).toBe('消息');
  });

  it('展示全部事件通配与事件组 Badge、事件说明', async () => {
    const w = await mountDialog({
      events: ['message.received'],
      catalog: CATALOG,
    });
    const wildcard = w.findAll('.bl-ev-item')[0];
    expect(wildcard.text()).toContain('全部事件');
    expect(wildcard.text()).toContain('匹配此适配器收到的全部事件。');
    const concrete = w.findAll('.bl-ev-item')[1];
    expect(concrete.text()).toContain('收到消息');
    expect(concrete.find('.bl-ev-raw').text()).toBe('message.received');
    expect(concrete.text()).toContain('用户或群组向机器人发送新消息。');
  });

  it('同一命名空间 2 个以上事件时展示 ns.* 并带「事件组」Badge', async () => {
    const w = await mountDialog({
      events: ['group.member_joined', 'group.member_left'],
      catalog: [
        ...CATALOG,
        { key: 'group.member_left', label: '成员离开群组', description: '有成员离开机器人所在群组。', namespace: 'group' },
      ],
    });
    expect(w.text()).toContain('group.*');
    expect(w.text()).toContain('事件组');
    expect(w.text()).toContain('匹配群成员变动、群信息更新等群组事件。');
  });

  it('目录里没有的自定义事件归到「自定义」分组', async () => {
    const w = await mountDialog({ events: ['custom.thing'], catalog: [] });
    const groups = w.findAll('.bl-ev-group');
    expect(groups).toHaveLength(2);
    expect(groups.map((g) => g.find('.bl-ev-group-title').text())).toEqual(['全部事件', '自定义']);
    expect(groups[1].text()).toContain('custom.thing');
  });

  it('关闭时把 modelValue 置回 false', async () => {
    const w = await mountDialog({ events: ['message.received'], catalog: CATALOG });
    const close = w.findAll('.el-dialog__footer button').at(-1);
    await close.trigger('click');
    expect(w.emitted('update:modelValue').at(-1)).toEqual([false]);
  });
});
