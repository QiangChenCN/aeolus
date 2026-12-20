import { describe, it, expect } from 'vitest';
import {
  ROUTE_TEMPLATES,
  buildTemplateRules,
  templateAvailable,
} from '../../src/features/bot-console/route-templates.js';

/**
 * 路由「添加行为」模板（对齐 LangBot 的 message-routing-template.ts）。
 *
 * 模板只描述「事件 + 条件」骨架，目标处理器由调用方注入，
 * 避免模板把某个具体机器人绑死。
 */
const ALL_EVENTS = [
  'message.received',
  'group.member_joined',
  'group.member_left',
  'friend.request_received',
  'group.info_updated',
];

describe('ROUTE_TEMPLATES 模板清单', () => {
  it('包含五个常用场景且 key 唯一', () => {
    const keys = ROUTE_TEMPLATES.map((t) => t.key);
    expect(keys).toEqual(['reply', 'welcome', 'leave', 'friend', 'group-admin']);
    expect(new Set(keys).size).toBe(keys.length);
  });

  it('每个模板都有中文标题与规则生成函数', () => {
    for (const t of ROUTE_TEMPLATES) {
      expect(typeof t.label).toBe('string');
      expect(t.label.length).toBeGreaterThan(0);
      expect(Array.isArray(t.rules())).toBe(true);
      expect(t.rules().length).toBeGreaterThan(0);
    }
  });

  it('模板规则都带事件名与条件数组', () => {
    for (const t of ROUTE_TEMPLATES) {
      for (const r of t.rules()) {
        expect(typeof r.event_pattern).toBe('string');
        expect(r.event_pattern.length).toBeGreaterThan(0);
        expect(Array.isArray(r.filters)).toBe(true);
      }
    }
  });
});

describe('templateAvailable 模板可用性', () => {
  it('事件齐备时模板可用', () => {
    expect(templateAvailable('welcome', ALL_EVENTS)).toBe(true);
  });

  it('缺少任一所需事件则不可用', () => {
    expect(templateAvailable('welcome', ['message.received'])).toBe(false);
  });

  it('「回复收到的消息」需要 message.received', () => {
    expect(templateAvailable('reply', ['message.received'])).toBe(true);
    expect(templateAvailable('reply', ['group.member_joined'])).toBe(false);
  });

  it('未知模板 key 视为不可用', () => {
    expect(templateAvailable('nope', ALL_EVENTS)).toBe(false);
  });

  it('事件列表为空时一律不可用', () => {
    expect(templateAvailable('reply', [])).toBe(false);
    expect(templateAvailable('reply')).toBe(false);
  });
});

describe('buildTemplateRules 模板展开', () => {
  it('补齐 id / 目标 / 排序等字段', () => {
    const rules = buildTemplateRules('welcome', {
      targets: [{ id: 'p1', name: '客服机器人' }],
      baseOrder: 3,
      idPrefix: 'route-123',
    });

    expect(rules).toHaveLength(1);
    expect(rules[0]).toMatchObject({
      id: 'route-123-0',
      event_pattern: 'group.member_joined',
      target_type: 'processor',
      target_uuid: 'p1',
      target_name: '客服机器人',
      priority: 0,
      enabled: true,
      description: '欢迎新成员',
      order: 3,
    });
    expect(rules[0].filters).toEqual([]);
  });

  it('「回复收到的消息」展开为私聊 + 群聊 @ 两条规则', () => {
    const rules = buildTemplateRules('reply', {
      targets: [{ id: 'p1', name: '客服机器人' }],
      baseOrder: 0,
      idPrefix: 'route-1',
    });

    expect(rules).toHaveLength(2);
    expect(rules.map((r) => r.description)).toEqual(['私聊消息', '群聊中 @ 机器人的消息']);
    expect(rules.map((r) => r.order)).toEqual([0, 1]);
    expect(rules[0].filters).toEqual([{ field: 'chat_type', operator: 'eq', value: 'person' }]);
    expect(rules[1].filters).toHaveLength(2);
  });

  it('没有可用处理器时目标留空而不是写死', () => {
    const rules = buildTemplateRules('leave', { targets: [] });
    expect(rules[0].target_uuid).toBe('');
    expect(rules[0].target_name).toBe('');
  });

  it('未知模板 key 返回空数组', () => {
    expect(buildTemplateRules('nope', { targets: [{ id: 'p1', name: 'x' }] })).toEqual([]);
  });

  it('未传 baseOrder 时从 0 开始编号', () => {
    const rules = buildTemplateRules('welcome', { idPrefix: 'route-9' });
    expect(rules[0].order).toBe(0);
  });
});
