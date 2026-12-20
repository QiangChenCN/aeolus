import { describe, it, expect } from 'vitest';
import {
  eventNamespaces, eventPatternCovers, findRouteConflicts, groupEventPatterns,
} from '../../src/features/bot-console/route-rules.js';

/**
 * 路由覆盖冲突检测与事件模式工具（前端版）。
 *
 * 与后端 apps/api/src/modules/bots/bot-config.normalize.ts 同口径，
 * 也与 LangBot 的 event-pattern-groups.ts / EventBindingsEditor 对齐：
 * 先按 (priority 大, order 小) 定胜者，胜者事件模式覆盖落败者，
 * 且胜者无条件或条件完全相同时，落败者永远轮不到。
 */
const rule = (over = {}) => ({
  id: 'r1',
  event_pattern: 'message.received',
  target_type: 'processor',
  target_uuid: 'p1',
  filters: [],
  enabled: true,
  priority: 0,
  order: 0,
  ...over,
});

describe('findRouteConflicts 路由覆盖冲突', () => {
  it('无条件规则会覆盖同事件的后续规则', () => {
    const rules = [
      rule({ id: 'a', filters: [] }),
      rule({ id: 'b', filters: [{ field: 'chat_type', operator: 'eq', value: 'group' }] }),
    ];
    expect(findRouteConflicts(rules)).toEqual([{ covers: 0, shadowed: 1 }]);
  });

  it('条件完全相同的后一条被覆盖', () => {
    const rules = [
      rule({ id: 'a', filters: [{ field: 'chat_type', operator: 'eq', value: 'person' }] }),
      rule({ id: 'b', filters: [{ field: 'chat_type', operator: 'eq', value: 'person' }] }),
    ];
    expect(findRouteConflicts(rules)).toEqual([{ covers: 0, shadowed: 1 }]);
  });

  it('事件模式不覆盖不算冲突', () => {
    const rules = [
      rule({ id: 'a', event_pattern: 'message.received' }),
      rule({ id: 'b', event_pattern: 'group.member_joined' }),
    ];
    expect(findRouteConflicts(rules)).toEqual([]);
  });

  it('命名空间通配覆盖同命名空间的具体事件', () => {
    const rules = [
      rule({ id: 'a', event_pattern: 'message.*' }),
      rule({ id: 'b', event_pattern: 'message.received' }),
    ];
    expect(findRouteConflicts(rules)).toEqual([{ covers: 0, shadowed: 1 }]);
  });

  it('条件互不相同且胜者有条件时不算覆盖', () => {
    const rules = [
      rule({ id: 'a', filters: [{ field: 'chat_type', operator: 'eq', value: 'person' }] }),
      rule({ id: 'b', filters: [{ field: 'chat_type', operator: 'eq', value: 'group' }] }),
    ];
    expect(findRouteConflicts(rules)).toEqual([]);
  });

  it('停用的规则不参与覆盖判定', () => {
    const rules = [
      rule({ id: 'a', enabled: false }),
      rule({ id: 'b', event_pattern: 'message.received' }),
    ];
    expect(findRouteConflicts(rules)).toEqual([]);
  });

  it('优先级更高的规则即便靠后也是胜者', () => {
    const rules = [
      rule({ id: 'a', order: 0 }),
      rule({ id: 'b', order: 1, priority: 5 }),
    ];
    expect(findRouteConflicts(rules)).toEqual([{ covers: 1, shadowed: 0 }]);
  });

  it('多条规则可同时报告冲突', () => {
    const rules = [
      rule({ id: 'a', filters: [] }),
      rule({ id: 'b', filters: [{ field: 'chat_type', operator: 'eq', value: 'person' }] }),
      rule({ id: 'c', filters: [{ field: 'chat_type', operator: 'eq', value: 'group' }] }),
    ];
    expect(findRouteConflicts(rules)).toEqual([
      { covers: 0, shadowed: 1 },
      { covers: 0, shadowed: 2 },
    ]);
  });

  it('空输入安全返回空数组', () => {
    expect(findRouteConflicts([])).toEqual([]);
    expect(findRouteConflicts(undefined)).toEqual([]);
    expect(findRouteConflicts(null)).toEqual([]);
  });
});

describe('事件模式工具', () => {
  it('覆盖关系与 LangBot 一致', () => {
    expect(eventPatternCovers('*', 'message.received')).toBe(true);
    expect(eventPatternCovers('message.*', 'message.received')).toBe(true);
    expect(eventPatternCovers('message.*', 'group.member_joined')).toBe(false);
    expect(eventPatternCovers('message.received', 'message.received')).toBe(true);
  });

  it('同一命名空间有两个以上事件时才提供 ns.* 通配', () => {
    expect(eventNamespaces(['message.received', 'message.edited'])).toEqual(['message.*']);
    expect(eventNamespaces(['dingtalk.card_action'])).toEqual([]);
  });

  it('按命名空间分组，* 排最前、组内通配排最前', () => {
    const groups = groupEventPatterns(['message.received', 'message.*', 'group.member_joined', '*']);
    expect(groups[0].namespace).toBe('*');
    expect(groups[0].patterns).toEqual(['*']);
    const message = groups.find((g) => g.namespace === 'message');
    expect(message.patterns).toEqual(['message.*', 'message.received']);
  });
});
