import { describe, it, expect } from 'vitest';
import {
  coerceExtra, coerceFieldValue, defaultFieldValue, fieldDisabledState, fieldVisible,
  isDisplayField, isSystemField, matchesCondition, normalizeFieldType, serializeFieldValue,
} from '@shared/utils/dynamic-form.js';

/**
 * 动态表单纯逻辑（移植自 LangBot 的 DynamicFormConditions / DynamicFormItemComponent）。
 * 这里锁住三条最容易出错的语义：条件求值、类型还原、展示型字段识别。
 */
describe('动态表单条件求值', () => {
  it('eq / neq / in 按值比较，布尔与字符串等价', () => {
    const values = { mode: 'reverse_ws', flag: true, count: 3 };
    expect(matchesCondition({ field: 'mode', operator: 'eq', value: 'reverse_ws' }, values)).toBe(true);
    expect(matchesCondition({ field: 'mode', operator: 'neq', value: 'forward_ws' }, values)).toBe(true);
    // 旧写法 ne 与 LangBot 的 neq 等价
    expect(matchesCondition({ field: 'mode', operator: 'ne', value: 'forward_ws' }, values)).toBe(true);
    expect(matchesCondition({ field: 'mode', operator: 'in', value: ['reverse_ws', 'x'] }, values)).toBe(true);
    expect(matchesCondition({ field: 'mode', operator: 'in', value: ['x'] }, values)).toBe(false);
    // 布尔字段存成 'true' 字符串也要能命中条件
    expect(matchesCondition({ field: 'flag', operator: 'eq', value: true }, values)).toBe(true);
    expect(matchesCondition({ field: 'flag', operator: 'eq', value: 'true' }, values)).toBe(true);
    expect(matchesCondition({ field: 'count', operator: 'eq', value: 3 }, values)).toBe(true);
  });

  it('show_if 决定字段显隐', () => {
    const field = { key: 'ws_url', showIf: { field: 'connection_mode', operator: 'eq', value: 'forward_ws' } };
    expect(fieldVisible(field, { connection_mode: 'forward_ws' })).toBe(true);
    expect(fieldVisible(field, { connection_mode: 'reverse_ws' })).toBe(false);
    // 没有条件：恒显示
    expect(fieldVisible({ key: 'x' }, {})).toBe(true);
  });

  it('disable_if 命中时禁用并给出原因', () => {
    const field = {
      key: 'x',
      disableIf: { field: 'locked', operator: 'eq', value: true },
      disabledTooltip: '沙箱模式已开启，该字段不可编辑',
    };
    expect(fieldDisabledState(field, { locked: true })).toEqual({
      disabled: true,
      tooltip: '沙箱模式已开启，该字段不可编辑',
    });
    expect(fieldDisabledState(field, { locked: false })).toEqual({ disabled: false, tooltip: '' });
    expect(fieldDisabledState({ key: 'y' }, {})).toEqual({ disabled: false, tooltip: '' });
  });

  it('系统字段的值走 systemContext，不取表单值', () => {
    const values = { '__system.onebot_ws_url': '不该被采用' };
    const ctx = { onebot_ws_url: 'ws://127.0.0.1:8080' };
    expect(matchesCondition({ field: '__system.onebot_ws_url', operator: 'eq', value: 'ws://127.0.0.1:8080' }, values, ctx)).toBe(true);
  });
});

describe('动态表单类型还原', () => {
  it('历史类型映射到 LangBot 原生语义', () => {
    expect(normalizeFieldType({ type: 'password' })).toBe('secret');
    expect(normalizeFieldType({ type: 'textarea' })).toBe('text');
    expect(normalizeFieldType({ type: 'webhook' })).toBe('webhook-url');
    expect(normalizeFieldType({ type: 'array' })).toBe('array[string]');
    expect(normalizeFieldType({ type: 'string' })).toBe('string');
  });

  it('布尔开关不被字符串 "false" 误判为真', () => {
    const field = { key: 'markdown_card', type: 'boolean' };
    expect(coerceFieldValue(field, 'false')).toBe(false);
    expect(coerceFieldValue(field, 'true')).toBe(true);
    expect(coerceFieldValue(field, false)).toBe(false);
    expect(coerceFieldValue(field, '1')).toBe(true);
  });

  it('数值与字符串数组按类型还原', () => {
    expect(coerceFieldValue({ type: 'integer' }, '42')).toBe(42);
    expect(coerceFieldValue({ type: 'integer' }, 'abc')).toBe(0);
    expect(coerceFieldValue({ type: 'array[string]' }, 'a, b ,c')).toEqual(['a', 'b', 'c']);
    expect(coerceFieldValue({ type: 'array[string]' }, ['a', 'b'])).toEqual(['a', 'b']);
  });

  it('序列化回配置格式：布尔转字符串，数组逗号拼接', () => {
    expect(serializeFieldValue({ type: 'boolean' }, false)).toBe('false');
    expect(serializeFieldValue({ type: 'boolean' }, true)).toBe('true');
    expect(serializeFieldValue({ type: 'array[string]' }, ['a', 'b'])).toBe('a,b');
    expect(serializeFieldValue({ type: 'string' }, 'x')).toBe('x');
    expect(serializeFieldValue({ type: 'string' }, undefined)).toBe('');
  });

  it('默认值按类型兜底', () => {
    expect(defaultFieldValue({ type: 'boolean' })).toBe(false);
    expect(defaultFieldValue({ type: 'array[string]' })).toEqual([]);
    expect(defaultFieldValue({ type: 'select', default: 'reverse_ws' })).toBe('reverse_ws');
    expect(defaultFieldValue({ type: 'string' })).toBe('');
  });

  it('coerceExtra 逐字段还原，清单外的键原样保留', () => {
    const fields = [{ key: 'flag', type: 'boolean' }, { key: 'port', type: 'integer' }];
    const out = coerceExtra({ flag: 'true', port: '80', other: 'x' }, fields);
    expect(out).toEqual({ flag: true, port: 80, other: 'x' });
  });
});

describe('展示型字段识别', () => {
  it('扫码入口 / webhook 地址 / 只读系统项都不进配置', () => {
    expect(isDisplayField({ type: 'qr-code-login' })).toBe(true);
    expect(isDisplayField({ type: 'webhook-url' })).toBe(true);
    expect(isDisplayField({ type: 'embed-code' })).toBe(true);
    expect(isDisplayField({ type: 'info' })).toBe(true);
    expect(isDisplayField({ key: '__system.onebot_ws_url', type: 'string', readonly: true })).toBe(true);
    expect(isDisplayField({ type: 'string' })).toBe(false);
    expect(isDisplayField({ type: 'secret' })).toBe(false);
  });

  it('识别 LangBot 的系统字段命名空间', () => {
    expect(isSystemField({ key: '__system.onebot_ws_url' })).toBe(true);
    expect(isSystemField({ key: 'ws_url' })).toBe(false);
  });
});
