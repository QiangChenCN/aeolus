import {
  admit, checkAccess, exceptionSettings, filterText, filtersInbound, filtersOutbound,
  forceDelayRange, hasBlockingRule, matchGroupRules, matchIgnoreRules,
  outputDecorations, rateLimitEnabled, rateLimitation, rateStrategy, rateWindowSeconds,
  sessionKeyOf, type SessionRef,
} from './bot-policy-runtime.js';
import { normalizeMessagePolicy, type MessagePolicy } from './bot-message-policy.js';

/**
 * 消息策略运行期判定（对齐 LangBot 的 pkg/message_policy/runtime.py）。
 */
const groupSession: SessionRef = { type: 'group', id: 'c1', senderId: 'u1' };
const personSession: SessionRef = { type: 'person', id: 'u1', senderId: 'u1' };

const policy = (raw: unknown): MessagePolicy => normalizeMessagePolicy(raw);

describe('checkAccess 访问控制', () => {
  it('黑名单：命中即拦下', () => {
    const p = policy({ trigger: { 'access-control': { mode: 'blacklist', blacklist: ['group_c1'] } } });
    expect(checkAccess(p, groupSession)).toBe(false);
    expect(checkAccess(p, personSession)).toBe(true);
  });

  it('白名单：只放行名单内', () => {
    const p = policy({ trigger: { 'access-control': { mode: 'whitelist', whitelist: ['group_c1'] } } });
    expect(checkAccess(p, groupSession)).toBe(true);
    expect(checkAccess(p, personSession)).toBe(false);
  });

  it('白名单为空时不放行任何会话', () => {
    const p = policy({ trigger: { 'access-control': { mode: 'whitelist', whitelist: [] } } });
    expect(checkAccess(p, groupSession)).toBe(false);
  });

  it('通配：group_* 表示所有群聊', () => {
    const p = policy({ trigger: { 'access-control': { mode: 'whitelist', whitelist: ['group_*'] } } });
    expect(checkAccess(p, groupSession)).toBe(true);
    expect(checkAccess(p, personSession)).toBe(false);
  });

  it('通配：*_<id> 表示某人在任何会话里', () => {
    const p = policy({ trigger: { 'access-control': { mode: 'blacklist', blacklist: ['*_u1'] } } });
    expect(checkAccess(p, groupSession)).toBe(false);
    expect(checkAccess(p, personSession)).toBe(false);
  });

  it('裸 id 视为发送者 id（兼容本项目旧口径）', () => {
    const p = policy({ trigger: { 'access-control': { mode: 'blacklist', blacklist: ['u1'] } } });
    expect(checkAccess(p, groupSession)).toBe(false);
    expect(checkAccess(p, personSession)).toBe(false);
  });

  it('会话标识串按 LangBot 口径', () => {
    expect(sessionKeyOf(groupSession)).toBe('group_c1');
    expect(sessionKeyOf(personSession)).toBe('person_u1');
  });
});

describe('matchGroupRules 群聊回复条件', () => {
  it('未启用时回复所有群消息', () => {
    const p = policy({});
    const r = matchGroupRules(p, '随便说点什么', false);
    expect(r.matched).toBe(true);
  });

  it('启用后要求命中至少一个条件', () => {
    const p = policy({ trigger: { 'group-respond-rules': { enabled: true, at: true } } });
    expect(matchGroupRules(p, '你好', true).matched).toBe(true);
    expect(matchGroupRules(p, '你好', false).matched).toBe(false);
  });

  it('命中前缀时剥离前缀', () => {
    const p = policy({ trigger: { 'group-respond-rules': { enabled: true, prefix: ['ai'] } } });
    const r = matchGroupRules(p, 'ai 查询运力', false);
    expect(r.matched).toBe(true);
    expect(r.text).toBe('查询运力');
  });

  it('命中正则即通过', () => {
    const p = policy({ trigger: { 'group-respond-rules': { enabled: true, regexp: ['^查'] } } });
    expect(matchGroupRules(p, '查询运力', false).matched).toBe(true);
    expect(matchGroupRules(p, '随便', false).matched).toBe(false);
  });

  it('非法正则不抛错，按不匹配处理', () => {
    const p = policy({ trigger: { 'group-respond-rules': { enabled: true, regexp: ['(['] } } });
    expect(() => matchGroupRules(p, '随便', false)).not.toThrow();
    expect(matchGroupRules(p, '随便', false).matched).toBe(false);
  });
});

describe('matchIgnoreRules 忽略规则', () => {
  it('前缀命中即忽略', () => {
    const p = policy({ trigger: { 'ignore-rules': { prefix: ['#'] } } });
    expect(matchIgnoreRules(p, '#忽略我')).toBe(true);
    expect(matchIgnoreRules(p, '不忽略')).toBe(false);
  });

  it('正则命中即忽略', () => {
    const p = policy({ trigger: { 'ignore-rules': { regexp: ['^广告'] } } });
    expect(matchIgnoreRules(p, '广告一条')).toBe(true);
  });
});

describe('内容过滤', () => {
  it('命中敏感词即拦截', () => {
    expect(filterText('这是违禁内容', ['违禁']).allowed).toBe(false);
    expect(filterText('正常内容', ['违禁']).allowed).toBe(true);
  });

  it('scope 决定检查方向', () => {
    const all = policy({ safety: { 'content-filter': { 'check-sensitive-words': true, scope: 'all' } } });
    expect(filtersInbound(all)).toBe(true);
    expect(filtersOutbound(all)).toBe(true);

    const income = policy({ safety: { 'content-filter': { 'check-sensitive-words': true, scope: 'income-msg' } } });
    expect(filtersInbound(income)).toBe(true);
    expect(filtersOutbound(income)).toBe(false);

    const output = policy({ safety: { 'content-filter': { 'check-sensitive-words': true, scope: 'output-msg' } } });
    expect(filtersInbound(output)).toBe(false);
    expect(filtersOutbound(output)).toBe(true);
  });
});

describe('admit 准入判定', () => {
  it('访问控制不通过时静默拦下', () => {
    const p = policy({ trigger: { 'access-control': { mode: 'blacklist', blacklist: ['group_c1'] } } });
    const v = admit(p, [], groupSession, '查询运力', false);
    expect(v.allowed).toBe(false);
    expect(v.silent).toBe(true);
    expect(v.item).toBe('trigger.access-control');
  });

  it('群聊条件不满足时静默拦下', () => {
    const p = policy({ trigger: { 'group-respond-rules': { enabled: true, at: true } } });
    const v = admit(p, [], groupSession, '你好', false);
    expect(v.allowed).toBe(false);
    expect(v.item).toBe('trigger.group-respond-rules');
  });

  it('命中忽略规则时静默拦下', () => {
    const p = policy({ trigger: { 'ignore-rules': { prefix: ['#'] } } });
    const v = admit(p, [], personSession, '#忽略', false);
    expect(v.allowed).toBe(false);
    expect(v.item).toBe('trigger.ignore-rules');
  });

  it('命中敏感词时不静默（给用户提示）', () => {
    const p = policy({ safety: { 'content-filter': { 'check-sensitive-words': true } } });
    const v = admit(p, ['违禁'], personSession, '违禁内容', false);
    expect(v.allowed).toBe(false);
    expect(v.silent).toBe(false);
    expect(v.item).toBe('safety.content-filter');
  });

  it('全部通过时放行并返回改写后的文本', () => {
    const p = policy({ trigger: { 'group-respond-rules': { enabled: true, prefix: ['ai'] } } });
    const v = admit(p, [], groupSession, 'ai 查询运力', false);
    expect(v.allowed).toBe(true);
    expect(v.text).toBe('查询运力');
  });

  it('私聊不受群聊回复条件约束', () => {
    const p = policy({ trigger: { 'group-respond-rules': { enabled: true, at: true } } });
    const v = admit(p, [], personSession, '你好', false);
    expect(v.allowed).toBe(true);
  });
});

describe('限流与出口', () => {
  it('限流参数从策略读出', () => {
    const p = policy({ safety: { 'rate-limit': { enabled: true, limitation: 30, 'window-length': 10, strategy: 'wait' } } });
    expect(rateLimitEnabled(p)).toBe(true);
    expect(rateLimitation(p)).toBe(30);
    expect(rateWindowSeconds(p)).toBe(10);
    expect(rateStrategy(p)).toBe('wait');
  });

  it('强制延迟区间', () => {
    expect(forceDelayRange(policy({ output: { 'force-delay': { min: 1, max: 3 } } }))).toEqual({ min: 1, max: 3 });
    // max 小于 min 时收敛到 min
    expect(forceDelayRange(policy({ output: { 'force-delay': { min: 5, max: 2 } } }))).toEqual({ min: 5, max: 5 });
  });

  it('出口装饰开关', () => {
    const p = policy({ output: { misc: { 'at-sender': true, 'quote-origin': true } } });
    expect(outputDecorations(p)).toEqual({ atSender: true, quoteOrigin: true });
  });

  it('异常处理方式与提示语', () => {
    const p = policy({
      output: { misc: { 'exception-handling': 'hide', 'failure-hint': '稍后再试' } },
    });
    const s = exceptionSettings(p);
    expect(s.mode).toBe('hide');
    expect(s.hints['failure-hint']).toBe('稍后再试');
  });
});

describe('hasBlockingRule 是否需要跑准入判定', () => {
  it('只有出口装饰时不需要跑准入', () => {
    expect(hasBlockingRule(policy({ output: { misc: { 'at-sender': true } } }))).toBe(false);
  });

  it('有准入规则时需要跑', () => {
    expect(hasBlockingRule(policy({ trigger: { 'access-control': { mode: 'blacklist', blacklist: ['u1'] } } }))).toBe(true);
    expect(hasBlockingRule(policy({ safety: { 'rate-limit': { enabled: true } } }))).toBe(true);
  });
});
