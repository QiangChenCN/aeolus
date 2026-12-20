import { describe, it, expect } from 'vitest';
import {
  hasSectionOverride, isMessageRoute, mergePolicy, neutralPolicy, normalizeRouteOverride,
  resolveRoutePolicy, routeKey, routeLabel, sectionsOf, stableJson,
} from '@shared/utils/message-policy.js';

/**
 * 路由级策略覆盖的纯逻辑（对齐 LangBot web/src/.../bot-form/message-policy.ts）。
 *
 * 覆盖：哪些路由能带策略、覆盖的存在性判断、覆盖与机器人默认的合并、
 * 写回前的归一化（空覆盖变 null = 沿用默认）、等价比较。
 */
const binding = (over = {}) => ({
  id: 'route-1', event_pattern: 'message.received', target_type: 'processor',
  target_uuid: 'b1', target_name: '处理器', filters: [], priority: 0, enabled: true,
  description: '私聊直答', order: 0, ...over,
});

describe('message-policy 路由级覆盖', () => {
  it('只有「收到消息」的路由能带策略覆盖', () => {
    expect(isMessageRoute(binding())).toBe(true);
    expect(isMessageRoute(binding({ event_pattern: 'message.*' }))).toBe(true);
    expect(isMessageRoute(binding({ event_pattern: '*' }))).toBe(true);
    expect(isMessageRoute(binding({ event_pattern: 'group.member_joined' }))).toBe(false);
    expect(isMessageRoute(binding({ target_type: 'discard' }))).toBe(false);
  });

  it('路由标识与显示名：优先 id 与备注', () => {
    expect(routeKey(binding(), 0)).toBe('route-1');
    expect(routeKey(binding({ id: '' }), 2)).toBe('new-2');
    expect(routeLabel(binding(), 0)).toBe('私聊直答');
    expect(routeLabel(binding({ description: '' }), 0)).toBe('处理器');
    expect(routeLabel(binding({ description: '', target_name: '' }), 3)).toBe('#4');
  });

  it('覆盖是否存在：只看三段里有没有非空段', () => {
    expect(hasSectionOverride(null)).toBe(false);
    expect(hasSectionOverride({})).toBe(false);
    expect(hasSectionOverride({ trigger: {} })).toBe(false);
    expect(hasSectionOverride({ trigger: { 'ignore-rules': { prefix: ['广告'] } } })).toBe(true);
    expect(hasSectionOverride({ safety: { 'rate-limit': { enabled: true } } })).toBe(true);
  });

  it('路由生效策略 = 机器人默认 + 覆盖（逐键合并、列表整体替换）', () => {
    const base = mergePolicy(neutralPolicy(), {
      trigger: { 'group-respond-rules': { enabled: true, at: true } },
    });
    const resolved = resolveRoutePolicy(base, {
      trigger: { 'ignore-rules': { prefix: ['广告'] } },
    });
    // 覆盖生效
    expect(resolved.trigger['ignore-rules'].prefix).toEqual(['广告']);
    // 默认里没被覆盖的键保持原值
    expect(resolved.trigger['group-respond-rules'].at).toBe(true);
  });

  it('写回前的归一化：空覆盖变 null（= 沿用默认）', () => {
    expect(normalizeRouteOverride(null)).toBeNull();
    expect(normalizeRouteOverride({})).toBeNull();
    expect(normalizeRouteOverride({ trigger: {} })).toBeNull();
    expect(normalizeRouteOverride({
      trigger: { 'ignore-rules': { prefix: ['广告'] } },
      output: {},
    })).toEqual({ trigger: { 'ignore-rules': { prefix: ['广告'] } } });
  });

  it('稳定序列化用于比较两份策略是否等价（键序无关）', () => {
    expect(stableJson({ b: 1, a: 2 })).toBe(stableJson({ a: 2, b: 1 }));
    expect(stableJson({ a: 1 })).not.toBe(stableJson({ a: 2 }));
    expect(stableJson(sectionsOf({ trigger: { x: 1 }, plugins: { enable_all: true } })))
      .toBe(stableJson({ trigger: { x: 1 } }));
  });
});
