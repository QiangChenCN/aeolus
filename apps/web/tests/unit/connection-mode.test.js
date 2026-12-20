import { describe, it, expect } from 'vitest';
import {
  applyConnectionMode, connectionModeControllerNames, detectConnectionMode, findWebhookField,
  supportedConnectionModes,
} from '../../src/features/bot-console/connection-mode.js';

/**
 * 接入方式（对齐 LangBot BotForm.tsx 的 connectionMode ToggleGroup）。
 *
 * 接入方式不落库：它是 webhook 地址字段 show_if 所指控制字段的友好入口。
 */
const FIELDS = [
  { key: 'enable-webhook', label: '启用Webhook模式', type: 'boolean', default: false },
  {
    key: 'webhook_url',
    label: 'Webhook 回调地址',
    type: 'webhook-url',
    showIf: { field: 'enable-webhook', operator: 'eq', value: true },
  },
];

describe('接入方式 connection mode', () => {
  it('找到 webhook 地址字段', () => {
    expect(findWebhookField(FIELDS)?.key).toBe('webhook_url');
    expect(findWebhookField([{ key: 'token', type: 'string' }])).toBeNull();
  });

  it('没有 webhook 地址字段时只支持长连接', () => {
    expect(supportedConnectionModes([{ key: 'token', type: 'string' }])).toEqual(['persistent']);
    expect(detectConnectionMode([{ key: 'token', type: 'string' }], {})).toBe('persistent');
  });

  it('webhook 地址字段没有条件时只支持 Webhook', () => {
    const fields = [{ key: 'webhook_url', type: 'webhook-url' }];
    expect(supportedConnectionModes(fields)).toEqual(['webhook']);
    expect(detectConnectionMode(fields, {})).toBe('webhook');
  });

  it('带条件时两种接法都支持，当前模式由控制字段的值决定', () => {
    expect(supportedConnectionModes(FIELDS)).toEqual(['webhook', 'persistent']);
    expect(detectConnectionMode(FIELDS, { 'enable-webhook': true })).toBe('webhook');
    expect(detectConnectionMode(FIELDS, { 'enable-webhook': false })).toBe('persistent');
  });

  it('控制字段没值时用它的默认值推导', () => {
    expect(detectConnectionMode(FIELDS, {})).toBe('persistent');
  });

  it('切到 Webhook 会把控制字段写成命中条件的值', () => {
    const next = applyConnectionMode(FIELDS, { 'enable-webhook': false }, 'webhook');
    expect(next['enable-webhook']).toBe(true);
  });

  it('切到长连接会把控制字段写成不命中条件的值', () => {
    const next = applyConnectionMode(FIELDS, { 'enable-webhook': true }, 'persistent');
    expect(next['enable-webhook']).toBe(false);
  });

  it('没有 show_if 时不改写任何值', () => {
    const fields = [{ key: 'webhook_url', type: 'webhook-url' }];
    const values = { a: '1' };
    expect(applyConnectionMode(fields, values, 'persistent')).toEqual(values);
  });

  it('列出接入方式切换后要隐藏的控制字段', () => {
    expect(connectionModeControllerNames(FIELDS)).toEqual(['enable-webhook']);
    expect(connectionModeControllerNames([{ key: 'token', type: 'string' }])).toEqual([]);
  });
});
