import { describe, it, expect } from 'vitest';
import { mount } from '@vue/test-utils';
import BotEventFilterEditor from '../../../src/features/bot-console/BotEventFilterEditor.vue';

/**
 * 路由触发条件构建器（对齐 LangBot 的条件列表）。
 *
 * 字段与操作符的合法组合由后端目录给出：
 *   GET api/bot/events → filterFields / filterOperators
 * 切换字段时操作符自动回落到该字段支持的首个，避免提交非法组合。
 */
const FILTER_FIELDS = [
  {
    key: 'is_at_bot',
    label: '是否 @ 本机器人',
    valueType: 'boolean',
    defaultValue: true,
    operators: ['eq', 'neq'],
  },
  {
    key: 'chat_type',
    label: '会话类型',
    valueType: 'enum',
    defaultValue: 'person',
    options: [{ key: 'person', label: '私聊' }, { key: 'group', label: '群聊' }],
    operators: ['eq', 'neq'],
  },
  {
    key: 'message_text',
    label: '消息文本',
    valueType: 'string',
    defaultValue: '',
    operators: ['contains', 'not_contains', 'eq', 'neq', 'starts_with', 'regex'],
  },
  {
    key: 'message_element_types',
    label: '消息元素',
    valueType: 'enum_multi',
    defaultValue: [],
    options: [{ key: 'Image', label: '图片' }, { key: 'At', label: '@某人' }],
    operators: ['contains', 'not_contains'],
  },
];

const OPERATORS = [
  { key: 'eq', label: '等于' },
  { key: 'neq', label: '不等于' },
  { key: 'contains', label: '包含' },
  { key: 'not_contains', label: '不包含' },
  { key: 'starts_with', label: '前缀匹配' },
  { key: 'regex', label: '正则匹配' },
];

const mountEditor = (modelValue = [], props = {}) => mount(BotEventFilterEditor, {
  props: { modelValue, filterFields: FILTER_FIELDS, operators: OPERATORS, ...props },
});

describe('BotEventFilterEditor 触发条件编辑', () => {
  it('无条件时提示「无条件，始终触发」', () => {
    const w = mountEditor([]);
    expect(w.find('.bl-cond-empty').text()).toContain('无条件');
    expect(w.findAll('.bl-cond-row')).toHaveLength(0);
  });

  it('按条件条数渲染行', () => {
    const w = mountEditor([
      { field: 'chat_type', operator: 'eq', value: 'group' },
      { field: 'is_at_bot', operator: 'eq', value: true },
    ]);
    expect(w.findAll('.bl-cond-row')).toHaveLength(2);
    expect(w.find('.bl-cond-empty').exists()).toBe(false);
  });

  it('布尔字段渲染成开关，文本字段渲染成输入框', () => {
    const w = mountEditor([
      { field: 'is_at_bot', operator: 'eq', value: true },
      { field: 'message_text', operator: 'contains', value: 'hi' },
    ]);
    // 第一行是开关，第二行是文本输入
    expect(w.findAll('.el-switch')).toHaveLength(1);
    expect(w.findAll('.bl-cond-value input')).toHaveLength(1);
  });

  it('枚举字段渲染成下拉，枚举多选渲染成 multiple 下拉', () => {
    const w = mountEditor([
      { field: 'chat_type', operator: 'eq', value: 'person' },
      { field: 'message_element_types', operator: 'contains', value: 'Image' },
    ]);
    const selects = w.findAll('.bl-cond-value');
    expect(selects).toHaveLength(2);
    // 枚举多选带 multiple 属性
    expect(selects[1].find('input').exists()).toBe(true);
  });

  it('添加条件时用首个字段的默认组合', async () => {
    const w = mountEditor([]);
    await w.find('.bl-cond-add').trigger('click');

    const emitted = w.emitted('update:modelValue');
    expect(emitted).toBeTruthy();
    expect(emitted.at(-1)[0]).toEqual([
      { field: 'is_at_bot', operator: 'eq', value: true },
    ]);
  });

  it('删除条件时移除对应行', async () => {
    const w = mountEditor([
      { field: 'chat_type', operator: 'eq', value: 'group' },
      { field: 'message_text', operator: 'contains', value: 'hi' },
    ]);
    const delBtns = w.findAll('.bl-cond-row .el-button');
    await delBtns[0].trigger('click');

    expect(w.emitted('update:modelValue').at(-1)[0]).toEqual([
      { field: 'message_text', operator: 'contains', value: 'hi' },
    ]);
  });

  it('切换字段时操作符回落到该字段支持的首个，值重置为默认值', async () => {
    const w = mountEditor([{ field: 'message_text', operator: 'regex', value: '.*' }]);
    // message_element_types 只允许 contains / not_contains，首个是 contains，默认值为 []
    w.vm.update(0, { field: 'message_element_types' });
    await w.vm.$nextTick();

    expect(w.emitted('update:modelValue').at(-1)[0]).toEqual([
      { field: 'message_element_types', operator: 'contains', value: [] },
    ]);
  });

  it('只改值时保留原有字段与操作符', async () => {
    const w = mountEditor([{ field: 'message_text', operator: 'contains', value: 'hi' }]);
    w.vm.update(0, { value: 'hello' });
    await w.vm.$nextTick();

    expect(w.emitted('update:modelValue').at(-1)[0]).toEqual([
      { field: 'message_text', operator: 'contains', value: 'hello' },
    ]);
  });

  it('没有过滤字段目录时不加条件', async () => {
    const w = mountEditor([], { filterFields: [] });
    await w.find('.bl-cond-add').trigger('click');
    expect(w.emitted('update:modelValue')).toBeFalsy();
  });
});
