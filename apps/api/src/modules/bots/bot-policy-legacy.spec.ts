import {
  flatToMessagePolicy, isFlatPolicyShape, messagePolicyToFlat,
} from './bot-policy-legacy.js';
import { DEFAULT_BOT_POLICY } from './bot-console.types.js';
import { normalizeMessagePolicy, policyAdmitsAll } from './bot-message-policy.js';

/**
 * 旧扁平策略与 LangBot 三段策略的双向转换。
 *
 * 目标是「存量配置不丢语义」：升级结构后，老配置文件里的准入/安全/出口设置
 * 仍然按原来的效果生效。
 */
describe('flatToMessagePolicy 旧扁平 → 三段', () => {
  it('requireAt 落到群聊回复条件的 at', () => {
    const p = flatToMessagePolicy({ enabled: true, requireAt: true });
    expect(p.trigger['group-respond-rules'].at).toBe(true);
    expect(p.trigger['group-respond-rules'].enabled).toBe(true);
  });

  it('白名单与黑名单落到访问控制', () => {
    const p = flatToMessagePolicy({ enabled: true, allowList: ['u1'], denyList: ['u2'] });
    expect(p.trigger['access-control'].whitelist).toEqual(['u1']);
    expect(p.trigger['access-control'].blacklist).toEqual(['u2']);
  });

  it('忽略词转成转义正则，保持「子串包含」语义', () => {
    const p = flatToMessagePolicy({ enabled: true, ignoreWords: ['a.b', 'c'] });
    expect(p.trigger['ignore-rules'].regexp).toEqual(['a\\.b', 'c']);
    // 转义后仍能匹配原字面量
    expect(new RegExp(p.trigger['ignore-rules'].regexp[0]).test('xa.by')).toBe(true);
  });

  it('触发前缀落到群聊回复条件的前缀', () => {
    const p = flatToMessagePolicy({ enabled: true, prefixes: ['ai'] });
    expect(p.trigger['group-respond-rules'].prefix).toEqual(['ai']);
  });

  it('限流落到 safety.rate-limit', () => {
    const p = flatToMessagePolicy({ enabled: true, rateLimit: 30 });
    expect(p.safety['rate-limit'].enabled).toBe(true);
    expect(p.safety['rate-limit'].limitation).toBe(30);
    expect(p.safety['rate-limit']['window-length']).toBe(60);
  });

  it('延迟毫秒换成强制延迟的秒数', () => {
    const p = flatToMessagePolicy({ enabled: true, delayMs: 1500 });
    expect(p.output['force-delay'].min).toBe(1.5);
    expect(p.output['force-delay'].max).toBe(1.5);
  });

  it('出口样式落到 output.misc', () => {
    const p = flatToMessagePolicy({ enabled: true, atSender: true, quoteOriginal: true });
    expect(p.output.misc['at-sender']).toBe(true);
    expect(p.output.misc['quote-origin']).toBe(true);
  });

  it('敏感词非空时开启内容过滤', () => {
    const p = flatToMessagePolicy({ enabled: true, contentFilter: ['违禁'] });
    expect(p.safety['content-filter']['check-sensitive-words']).toBe(true);
  });

  it('策略整体关闭时准入类块都不生效', () => {
    const p = flatToMessagePolicy({ enabled: false, requireAt: true, rateLimit: 10 });
    expect(p.trigger['group-respond-rules'].enabled).toBe(false);
    expect(p.safety['rate-limit'].enabled).toBe(false);
  });

  it('空输入得到中性策略', () => {
    const p = flatToMessagePolicy(undefined);
    expect(policyAdmitsAll(p)).toBe(true);
  });
});

describe('messagePolicyToFlat 三段 → 旧扁平', () => {
  it('准入类块有内容时策略生效', () => {
    const p = normalizeMessagePolicy({
      trigger: { 'access-control': { mode: 'blacklist', blacklist: ['u1'] } },
    });
    const flat = messagePolicyToFlat(p);
    expect(flat.enabled).toBe(true);
    expect(flat.denyList).toEqual(['u1']);
  });

  it('白名单模式下名单落到 allowList', () => {
    const p = normalizeMessagePolicy({
      trigger: { 'access-control': { mode: 'whitelist', whitelist: ['u1'] } },
    });
    const flat = messagePolicyToFlat(p);
    expect(flat.allowList).toEqual(['u1']);
    expect(flat.denyList).toEqual([]);
  });

  it('强制延迟秒数换回毫秒', () => {
    const p = normalizeMessagePolicy({ output: { 'force-delay': { min: 1, max: 3 } } });
    expect(messagePolicyToFlat(p).delayMs).toBe(3000);
  });

  it('敏感词表单独传入', () => {
    const p = normalizeMessagePolicy({
      safety: { 'content-filter': { 'check-sensitive-words': true } },
    });
    expect(messagePolicyToFlat(p, ['违禁']).contentFilter).toEqual(['违禁']);
    expect(messagePolicyToFlat(p).contentFilter).toEqual([]);
  });

  it('中性策略折回后不生效', () => {
    expect(messagePolicyToFlat(normalizeMessagePolicy({})).enabled).toBe(false);
  });
});

describe('isFlatPolicyShape 形状识别', () => {
  it('扁平字段识别为旧结构', () => {
    expect(isFlatPolicyShape({ enabled: false, rateLimit: 0 })).toBe(true);
    expect(isFlatPolicyShape(DEFAULT_BOT_POLICY)).toBe(true);
  });

  it('三段结构不识别为旧结构', () => {
    expect(isFlatPolicyShape({ trigger: {}, safety: {}, output: {} })).toBe(false);
  });

  it('空值不识别为旧结构', () => {
    expect(isFlatPolicyShape(undefined)).toBe(false);
    expect(isFlatPolicyShape(null)).toBe(false);
    expect(isFlatPolicyShape([])).toBe(false);
  });
});
