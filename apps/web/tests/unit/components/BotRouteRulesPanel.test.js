import { describe, it, expect, afterEach } from 'vitest';
import { mount, flushPromises } from '@vue/test-utils';
import BotRouteRulesPanel from '../../../src/features/bot-console/BotRouteRulesPanel.vue';

/**
 * 事件路由规则面板（对齐 LangBot 的 EventBindingsEditor）。
 *
 * 面板负责：列出规则、展示覆盖冲突、编辑事件/条件/目标/备注、
 * 以及从「添加行为」菜单套用常用场景模板。
 */
const EVENTS = [
  'message.received',
  'group.member_joined',
  'group.member_left',
  'friend.request_received',
  'group.member_banned',
  'group.info_updated',
];

const EVENT_CATALOG = [
  { key: 'message.received', label: '收到消息', description: '用户或群组向机器人发送新消息。', namespace: 'message' },
  { key: 'group.member_joined', label: '成员加入群组', description: '有成员加入机器人所在群组。', namespace: 'group' },
  { key: 'group.member_left', label: '成员离开群组', description: '有成员离开机器人所在群组。', namespace: 'group' },
  { key: 'friend.request_received', label: '收到好友请求', description: '有人请求添加机器人为好友。', namespace: 'friend' },
  { key: 'group.member_banned', label: '成员被封禁', description: '群成员被封禁或移出。', namespace: 'group' },
  { key: 'group.info_updated', label: '群信息更新', description: '群名称、群主等群资料发生变更。', namespace: 'group' },
];

const NAMESPACES = [
  { key: 'message', label: '消息', description: '匹配消息接收、编辑、删除和表态事件。' },
  { key: 'group', label: '群组', description: '匹配群成员变动、群信息更新等群组事件。' },
  { key: 'friend', label: '好友', description: '匹配好友请求、好友添加成功等好友关系事件。' },
];

const FILTER_FIELDS = [
  { key: 'is_at_bot', label: '是否 @ 本机器人', valueType: 'boolean', defaultValue: true, operators: ['eq', 'neq'] },
  {
    key: 'chat_type',
    label: '会话类型',
    valueType: 'enum',
    defaultValue: 'person',
    options: [{ key: 'person', label: '私聊' }, { key: 'group', label: '群聊' }],
    operators: ['eq', 'neq'],
  },
];

const OPERATORS = [{ key: 'eq', label: '等于' }, { key: 'neq', label: '不等于' }];

const TARGETS = [{ id: 'p1', name: '客服机器人' }];

const rule = (over = {}) => ({
  id: 'r1',
  event_pattern: 'message.received',
  target_type: 'processor',
  target_uuid: 'p1',
  target_name: '客服机器人',
  filters: [],
  priority: 0,
  enabled: true,
  description: '',
  order: 0,
  ...over,
});

const mountPanel = (props = {}, options = {}) => mount(BotRouteRulesPanel, {
  props: {
    rules: [],
    events: EVENTS,
    eventCatalog: EVENT_CATALOG,
    namespaces: NAMESPACES,
    filterFields: FILTER_FIELDS,
    operators: OPERATORS,
    targets: TARGETS,
    ...props,
  },
  ...options,
});

describe('BotRouteRulesPanel 路由规则面板', () => {
  // el-dropdown 的菜单挂在 body 上（teleport），各用例之间需清干净，避免互相串味
  afterEach(() => {
    document.body.innerHTML = '';
  });

  it('空列表给出空态', () => {
    const w = mountPanel();
    expect(w.find('.bl-route-empty').exists()).toBe(true);
    expect(w.findAll('.bl-rule')).toHaveLength(0);
  });

  it('列出规则并显示中文事件名', () => {
    const w = mountPanel({ rules: [rule()] });
    expect(w.findAll('.bl-rule')).toHaveLength(1);
    expect(w.text()).toContain('收到消息');
  });

  it('近 24h 统计展示真实的 AI / 命令 / 插件 / 拦截计数', () => {
    const w = mountPanel({
      rules: [rule()],
      matchStats: {
        r1: { counts_24h: { ai: 2, command: 1, plugin: 0, policy: 3 } },
      },
    });
    const meta = w.find('.bl-rule-meta').text();
    expect(meta).toContain('近 24 小时');
    expect(meta).toContain('AI 2');
    expect(meta).toContain('命令 1');
    expect(meta).toContain('拦截 3');
    expect(meta).not.toContain('插件 0'); // 只显示有计数的类别
  });

  it('事件模式为「*」且无条件的规则标记为兜底路由', () => {
    const w = mountPanel({ rules: [rule({ event_pattern: '*' })] });
    expect(w.text()).toContain('兜底路由');
  });

  it('普通无条件规则不是兜底路由（LangBot 口径：只有「*」才是）', () => {
    const w = mountPanel({ rules: [rule()] });
    expect(w.text()).not.toContain('兜底路由');
  });

  it('带条件的规则摘要显示「条件 → 目标」', () => {
    const w = mountPanel({
      rules: [rule({ filters: [{ field: 'chat_type', operator: 'eq', value: 'group' }] })],
    });
    const desc = w.find('.bl-rule-desc').text();
    expect(desc).toContain('会话类型');
    expect(desc).toContain('群聊');
    expect(desc).toContain('客服机器人');
  });

  it('覆盖冲突时给出告警并指出被覆盖的序号', () => {
    const w = mountPanel({
      rules: [
        rule({ id: 'a', filters: [{ field: 'chat_type', operator: 'eq', value: 'person' }] }),
        rule({
          id: 'b',
          filters: [
            { field: 'chat_type', operator: 'eq', value: 'person' },
            { field: 'is_at_bot', operator: 'eq', value: true },
          ],
        }),
      ],
      conflicts: [{ covers: 0, shadowed: 1 }],
    });
    expect(w.find('.bl-route-alert').exists()).toBe(true);
    expect(w.find('.bl-route-conflict').text()).toContain('第 2 条路由');
    expect(w.find('.bl-route-conflict').text()).toContain('第 1 条路由');
  });

  it('整行摘要可点展开（不必点图标）', async () => {
    const w = mountPanel({ rules: [rule()] });
    expect(w.find('.bl-rule-edit').exists()).toBe(false);
    await w.find('.bl-rule-summary').trigger('click');
    expect(w.find('.bl-rule-edit').exists()).toBe(true);

    w.vm.patch(w.props('rules')[0], { description: '客服群专用' });
    await w.vm.$nextTick();
    expect(w.emitted('update:rules').at(-1)[0][0].description).toBe('客服群专用');
  });

  it('拖拽排序会重排并重写 order', () => {
    const w = mountPanel({
      rules: [rule({ id: 'a', order: 0 }), rule({ id: 'b', order: 1 })],
    });
    w.vm.reorder('b', 'a');
    const next = w.emitted('update:rules').at(-1)[0];
    expect(next.map((r) => r.id)).toEqual(['b', 'a']);
    expect(next.map((r) => r.order)).toEqual([0, 1]);
  });

  it('拖拽只在启用的规则之间重排，停用的留在末尾', () => {
    const w = mountPanel({
      rules: [
        rule({ id: 'a', order: 0 }),
        rule({ id: 'b', order: 1 }),
        rule({ id: 'c', order: 2, enabled: false }),
      ],
    });
    w.vm.reorder('b', 'a');
    const next = w.emitted('update:rules').at(-1)[0];
    expect(next.map((r) => r.id)).toEqual(['b', 'a', 'c']);
    expect(next.map((r) => r.order)).toEqual([0, 1, 2]);
  });

  it('只有启用的规则带拖拽手柄', () => {
    const w = mountPanel({
      rules: [rule({ id: 'a' }), rule({ id: 'b', enabled: false })],
    });
    expect(w.findAll('.bl-rule-grip[draggable="true"]')).toHaveLength(1);
  });

  it('拖到未知规则时不发事件', () => {
    const w = mountPanel({ rules: [rule({ id: 'a' })] });
    w.vm.reorder('a', 'zzz');
    expect(w.emitted('update:rules')).toBeFalsy();
  });

  it('事件下拉按命名空间分组（含全部事件与命名空间通配）', () => {
    const w = mountPanel({ rules: [rule()] });
    const groups = w.vm.eventGroups;
    expect(groups.map((g) => g.label)).toEqual(['全部事件', '好友', '群组', '消息']);
    expect(groups[0].items).toEqual(['*']);
    // group 命名空间有 4 个事件 → 提供 group.* 通配，组内按字典序
    const group = groups.find((g) => g.key === 'group');
    expect(group.items).toEqual([
      'group.*', 'group.info_updated', 'group.member_banned', 'group.member_joined', 'group.member_left',
    ]);
  });

  it('选择目标处理器时同步写入目标名', () => {
    const w = mountPanel({ rules: [rule()] });
    w.vm.patchTarget(w.props('rules')[0], 'p2');
    const next = w.emitted('update:rules').at(-1)[0][0];
    expect(next.target_uuid).toBe('p2');
    // 目标不在候选列表里时名称清空
    expect(next.target_name).toBe('');
  });

  it('开关规则会更新 enabled', () => {
    const w = mountPanel({ rules: [rule()] });
    w.vm.patch(w.props('rules')[0], { enabled: false });
    expect(w.emitted('update:rules').at(-1)[0][0].enabled).toBe(false);
  });

  it('删除规则时向外抛事件', async () => {
    const w = mountPanel({ rules: [rule()] });
    // 规则头部最后一个按钮是删除
    const delBtn = w.findAll('.bl-rule-head .el-button').at(-1);
    await delBtn.trigger('click');
    expect(w.emitted('remove')).toBeTruthy();
    expect(w.emitted('remove')[0][0].id).toBe('r1');
  });

  it('工具条按钮分别抛对应事件', async () => {
    const w = mountPanel({ rules: [rule()] });
    const btns = w.findAll('.bl-route-tools .el-button');
    await btns[0].trigger('click');
    await btns[1].trigger('click');
    await btns[2].trigger('click');

    expect(w.emitted('open-events')).toBeTruthy();
    expect(w.emitted('check-routes')).toBeTruthy();
    expect(w.emitted('open-matches')).toBeTruthy();
  });

  it('显示当前适配器支持的事件数量', () => {
    const w = mountPanel();
    expect(w.find('.bl-route-events').text()).toContain('6');
  });

  it('套用模板时按目标与已有条数追加规则', () => {
    const w = mountPanel({ rules: [rule({ id: 'a', order: 0 })] });
    w.vm.addTemplate('welcome');

    const next = w.emitted('update:rules').at(-1)[0];
    expect(next).toHaveLength(2);
    expect(next[1]).toMatchObject({
      event_pattern: 'group.member_joined',
      target_type: 'processor',
      target_uuid: 'p1',
      target_name: '客服机器人',
      enabled: true,
      order: 1,
    });
    expect(next[1].id).toMatch(/^route-/);
  });

  it('套用「回复收到的消息」模板生成两条规则', () => {
    const w = mountPanel();
    w.vm.addTemplate('reply');

    const next = w.emitted('update:rules').at(-1)[0];
    expect(next).toHaveLength(2);
    expect(next.map((r) => r.description)).toEqual(['私聊消息', '群聊中 @ 机器人的消息']);
  });

  it('未知模板不产生规则', () => {
    const w = mountPanel();
    w.vm.addTemplate('nope');
    expect(w.emitted('update:rules')).toBeFalsy();
  });

  it('「添加行为」菜单只列出适配器支持的事件（常用场景）', async () => {
    const w = mountPanel({ events: ['message.received'] }, { attachTo: document.body });
    await w.find('.bl-add').trigger('click');
    await flushPromises();

    // el-dropdown 的菜单挂在 body 上（teleport），需从 document 查
    const items = Array.from(document.querySelectorAll('.el-dropdown-menu__item'));
    const texts = items.map((i) => i.textContent);
    // 「常用场景」标题 + 「回复收到的消息」（其余预设依赖群/好友事件，不列出）
    expect(texts[0]).toContain('常用场景');
    expect(items[0].classList.contains('is-disabled')).toBe(true);
    expect(texts[1]).toContain('回复收到的消息');
    expect(items[1].classList.contains('is-disabled')).toBe(false);
    // 其余项是「配置其他事件」：全部事件通配
    expect(texts.some((t) => t.includes('配置其他事件'))).toBe(true);
    expect(texts.some((t) => t.includes('全部事件'))).toBe(true);

    w.unmount();
    document.body.innerHTML = '';
  });

  it('「添加行为」菜单列出全部五个常用场景并带说明', async () => {
    const w = mountPanel({}, { attachTo: document.body });
    await w.find('.bl-add').trigger('click');
    await flushPromises();

    const items = Array.from(document.querySelectorAll('.el-dropdown-menu__item'));
    const presets = items.filter((i) => !i.classList.contains('is-disabled'));
    // 前五项是常用场景（其余是「配置其他事件」里的事件）
    expect(presets.slice(0, 5).map((i) => i.textContent)).toEqual([
      expect.stringContaining('回复收到的消息'),
      expect.stringContaining('欢迎新成员'),
      expect.stringContaining('处理成员离群'),
      expect.stringContaining('审核好友请求'),
      expect.stringContaining('处理群管理事件'),
    ]);
    expect(presets[0].textContent).toContain('私聊直接处理');

    w.unmount();
    document.body.innerHTML = '';
  });

  it('「配置其他事件」列出预设之外的事件', async () => {
    const w = mountPanel({}, { attachTo: document.body });
    await w.find('.bl-add').trigger('click');
    await flushPromises();

    const items = Array.from(document.querySelectorAll('.el-dropdown-menu__item'));
    const texts = items.map((i) => i.textContent);
    expect(texts.some((t) => t.includes('配置其他事件'))).toBe(true);
    expect(texts.some((t) => t.includes('群信息更新'))).toBe(true);

    w.unmount();
    document.body.innerHTML = '';
  });
});
