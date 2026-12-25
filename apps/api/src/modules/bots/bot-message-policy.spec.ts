import {
  NEUTRAL_POLICY, POLICY_SCHEMA, POLICY_SECTIONS,
  mergePolicy, neutralPolicy, normalizeMessagePolicy, policyAdmitsAll,
  validateMessagePolicy, validateRanges,
} from './bot-message-policy.js';

/**
 * LangBot 原生消息策略结构（对齐 pkg/message_policy/schema.py）。
 */
describe('消息策略结构', () => {
  it('三段十二块与 LangBot 一致', () => {
    expect(POLICY_SECTIONS).toEqual(['trigger', 'safety', 'output']);
    expect(Object.keys(POLICY_SCHEMA.trigger)).toEqual([
      'group-respond-rules', 'access-control', 'ignore-rules', 'message-aggregation', 'misc',
    ]);
    expect(Object.keys(POLICY_SCHEMA.safety)).toEqual(['content-filter', 'rate-limit']);
    expect(Object.keys(POLICY_SCHEMA.output)).toEqual([
      'message-conversion', 'force-delay', 'misc',
    ]);
  });

  it('每个块的字段名与 LangBot 一致', () => {
    expect(Object.keys(POLICY_SCHEMA.trigger['group-respond-rules']))
      .toEqual(['enabled', 'at', 'prefix', 'regexp', 'random']);
    expect(Object.keys(POLICY_SCHEMA.trigger['access-control']))
      .toEqual(['mode', 'blacklist', 'whitelist', 'blacklist-notes', 'whitelist-notes']);
    expect(Object.keys(POLICY_SCHEMA.trigger['ignore-rules'])).toEqual(['prefix', 'regexp']);
    expect(Object.keys(POLICY_SCHEMA.trigger['message-aggregation'])).toEqual(['enabled', 'delay']);
    expect(Object.keys(POLICY_SCHEMA.trigger.misc)).toEqual(['combine-quote-message']);
    expect(Object.keys(POLICY_SCHEMA.safety['content-filter']))
      .toEqual(['scope', 'check-sensitive-words']);
    expect(Object.keys(POLICY_SCHEMA.safety['rate-limit']))
      .toEqual(['enabled', 'window-length', 'limitation', 'strategy']);
    expect(Object.keys(POLICY_SCHEMA.output['message-conversion']))
      .toEqual(['threshold', 'strategy', 'template', 'font-path']);
    expect(Object.keys(POLICY_SCHEMA.output['force-delay'])).toEqual(['min', 'max']);
    expect(Object.keys(POLICY_SCHEMA.output.misc)).toEqual([
      'exception-handling', 'failure-hint', 'rate-limit-hint',
      'content-filter-hint', 'content-filter-error-hint', 'at-sender', 'quote-origin',
    ]);
  });

  it('中性策略什么都不拦、什么都不改', () => {
    const p = neutralPolicy();
    expect(p.trigger['group-respond-rules'].enabled).toBe(false);
    expect(p.trigger['access-control'].mode).toBe('blacklist');
    expect(p.trigger['access-control'].blacklist).toEqual([]);
    expect(p.safety['rate-limit'].enabled).toBe(false);
    expect(p.safety['rate-limit']['window-length']).toBe(60);
    expect(p.output['force-delay']).toEqual({ min: 0, max: 0 });
    expect(p.output.misc['exception-handling']).toBe('show-hint');
    expect(policyAdmitsAll(p)).toBe(true);
  });

  it('中性策略每次返回独立副本，改动不污染常量', () => {
    const a = neutralPolicy();
    a.trigger['access-control'].blacklist.push('x');
    expect(NEUTRAL_POLICY.trigger['access-control'].blacklist).toEqual([]);
    expect(neutralPolicy().trigger['access-control'].blacklist).toEqual([]);
  });
});

describe('mergePolicy 逐键合并', () => {
  it('子对象逐键合并', () => {
    const merged = mergePolicy(
      { trigger: { 'group-respond-rules': { enabled: false, at: false } } },
      { trigger: { 'group-respond-rules': { at: true } } },
    );
    expect(merged.trigger['group-respond-rules']).toEqual({ enabled: false, at: true });
  });

  it('列表整体替换而不是合并', () => {
    const merged = mergePolicy(
      { trigger: { 'ignore-rules': { prefix: ['a', 'b'] } } },
      { trigger: { 'ignore-rules': { prefix: ['c'] } } },
    );
    expect(merged.trigger['ignore-rules'].prefix).toEqual(['c']);
  });

  it('不修改传入的基线对象', () => {
    const base = { trigger: { misc: { 'combine-quote-message': false } } };
    mergePolicy(base, { trigger: { misc: { 'combine-quote-message': true } } });
    expect(base.trigger.misc['combine-quote-message']).toBe(false);
  });
});

describe('normalizeMessagePolicy 归一化', () => {
  it('未知段与块被丢弃', () => {
    const p = normalizeMessagePolicy({
      trigger: { 'group-respond-rules': { at: true }, unknownBlock: { x: 1 } },
      unknownSection: { a: 1 },
    });
    expect(p.trigger['group-respond-rules'].at).toBe(true);
    expect((p.trigger as Record<string, unknown>).unknownBlock).toBeUndefined();
    expect((p as unknown as Record<string, unknown>).unknownSection).toBeUndefined();
  });

  it('非法枚举值丢弃并回落默认', () => {
    const p = normalizeMessagePolicy({
      trigger: { 'access-control': { mode: 'nonsense' } },
    });
    expect(p.trigger['access-control'].mode).toBe('blacklist');
  });

  it('布尔值接受字符串形式', () => {
    const p = normalizeMessagePolicy({
      trigger: { 'group-respond-rules': { at: 'true', enabled: 'false' } },
    });
    expect(p.trigger['group-respond-rules'].at).toBe(true);
    expect(p.trigger['group-respond-rules'].enabled).toBe(false);
  });

  it('字符串列表去重去空白', () => {
    const p = normalizeMessagePolicy({
      trigger: { 'ignore-rules': { prefix: [' a ', 'a', '', 'b'] } },
    });
    expect(p.trigger['ignore-rules'].prefix).toEqual(['a', 'b']);
  });

  it('负数归零', () => {
    const p = normalizeMessagePolicy({
      safety: { 'rate-limit': { limitation: -5 } },
      output: { 'force-delay': { min: -1 } },
    });
    expect(p.safety['rate-limit'].limitation).toBe(0);
    expect(p.output['force-delay'].min).toBe(0);
  });

  it('plugins 单独归一', () => {
    const p = normalizeMessagePolicy({
      plugins: { enable_all: false, plugins: [{ author: 'a', name: 'b' }, { author: '', name: 'x' }] },
    });
    expect(p.plugins?.enable_all).toBe(false);
    expect(p.plugins?.plugins).toEqual([{ author: 'a', name: 'b' }]);
  });

  it('空输入返回中性策略', () => {
    expect(normalizeMessagePolicy(undefined)).toEqual(NEUTRAL_POLICY);
    expect(normalizeMessagePolicy('x')).toEqual(NEUTRAL_POLICY);
  });
});

describe('validateMessagePolicy 校验', () => {
  it('未知段报错', () => {
    expect(() => validateMessagePolicy({ nope: {} })).toThrow(/not a message policy section/);
  });

  it('未知块报错', () => {
    expect(() => validateMessagePolicy({ trigger: { nope: {} } })).toThrow(/not a message policy setting/);
  });

  it('未知键报错', () => {
    expect(() => validateMessagePolicy({ trigger: { misc: { nope: true } } }))
      .toThrow(/not a message policy setting/);
  });

  it('合法结构通过', () => {
    const out = validateMessagePolicy({
      trigger: { 'group-respond-rules': { enabled: true, at: true, prefix: ['ai'] } },
    });
    expect(out.trigger['group-respond-rules'].prefix).toEqual(['ai']);
  });

  it('范围越界报错', () => {
    const p = neutralPolicy();
    p.trigger['group-respond-rules'].random = 1.5;
    expect(() => validateRanges(p)).toThrow(/random must be between 0 and 1/);
  });

  it('延迟上下限颠倒报错', () => {
    const p = neutralPolicy();
    p.output['force-delay'].min = 10;
    p.output['force-delay'].max = 2;
    expect(() => validateRanges(p)).toThrow(/min must not exceed max/);
  });
});

describe('policyAdmitsAll 是否什么都不拦', () => {
  it('中性策略放行一切', () => {
    expect(policyAdmitsAll(neutralPolicy())).toBe(true);
  });

  it('开启群聊条件后不再放行一切', () => {
    const p = neutralPolicy();
    p.trigger['group-respond-rules'].enabled = true;
    expect(policyAdmitsAll(p)).toBe(false);
  });

  it('白名单模式不再放行一切', () => {
    const p = neutralPolicy();
    p.trigger['access-control'].mode = 'whitelist';
    expect(policyAdmitsAll(p)).toBe(false);
  });

  it('空策略视为放行一切', () => {
    expect(policyAdmitsAll(undefined)).toBe(true);
    expect(policyAdmitsAll(null)).toBe(true);
  });
});
