import { describe, it, expect } from 'vitest';
import {
  NEUTRAL_POLICY, POLICY_SCHEMA, accessChoice, accessSummary, activeAccessList,
  aggregationSummary, contentFilterSummary, exceptionSummary, forceDelaySummary,
  groupRulesSummary, ignoreSummary, longTextSummary, mergePolicy, neutralPolicy,
  normalizePolicy, policyAdmitsAll, rateLimitSummary, replyStyleSummary,
  setBlock, stage,
} from '@shared/utils/message-policy.js';

/**
 * 消息策略纯逻辑（对齐 LangBot 的 POLICY_SCHEMA / merge_policy / PolicySettings 摘要）。
 *
 * 覆盖三件事：归一化（丢弃未知项、非法值回落中性）、合并（逐键合并、列表整体替换）、
 * 摘要文案（与 LangBot zh-Hans.ts 的 bots.policy.settings.* 一致）。
 */
describe('message-policy 归一化', () => {
  it('空策略补齐成三段中性结构', () => {
    const p = normalizePolicy(null);
    expect(Object.keys(p)).toEqual(expect.arrayContaining(['trigger', 'safety', 'output']));
    expect(p.trigger['group-respond-rules'].enabled).toBe(false);
    expect(p.trigger['access-control'].mode).toBe('blacklist');
    expect(p.safety['rate-limit']['window-length']).toBe(60);
    expect(p.output['force-delay']).toEqual({ min: 0, max: 0 });
  });

  it('字段类型表与后端同源：段/块/键齐全', () => {
    expect(Object.keys(POLICY_SCHEMA)).toEqual(['trigger', 'safety', 'output']);
    expect(Object.keys(POLICY_SCHEMA.trigger['group-respond-rules']))
      .toEqual(['enabled', 'at', 'prefix', 'regexp', 'random']);
    expect(Object.keys(POLICY_SCHEMA.trigger['access-control']))
      .toEqual(['mode', 'blacklist', 'whitelist', 'blacklist-notes', 'whitelist-notes']);
  });

  it('未知段、块、键一并丢弃', () => {
    const p = normalizePolicy({
      trigger: { 'group-respond-rules': { at: true, unknown: 1 }, unknownBlock: { x: 1 } },
      unknownSection: { a: 1 },
    });
    expect(p.trigger['group-respond-rules'].at).toBe(true);
    expect(p.trigger['group-respond-rules'].unknown).toBeUndefined();
    expect(p.trigger.unknownBlock).toBeUndefined();
    expect(p.unknownSection).toBeUndefined();
  });

  it('非法值丢弃并回落中性值', () => {
    const p = normalizePolicy({
      trigger: {
        'access-control': { mode: 'not-a-mode' },
        'group-respond-rules': { random: 'abc', enabled: 'maybe' },
      },
      safety: { 'rate-limit': { 'window-length': -5, limitation: 2.9 } },
    });
    expect(p.trigger['access-control'].mode).toBe('blacklist');
    expect(p.trigger['group-respond-rules'].random).toBe(0);
    expect(p.trigger['group-respond-rules'].enabled).toBe(false);
    expect(p.safety['rate-limit']['window-length']).toBe(0);
    expect(p.safety['rate-limit'].limitation).toBe(2);
  });

  it('布尔字符串被强制成布尔值', () => {
    const p = normalizePolicy({
      trigger: { 'group-respond-rules': { at: 'true', enabled: 'false' } },
    });
    expect(p.trigger['group-respond-rules'].at).toBe(true);
    expect(p.trigger['group-respond-rules'].enabled).toBe(false);
  });

  it('名单备注必须是 {entry,note} 结构，非法时整项丢弃', () => {
    const ok = normalizePolicy({
      trigger: { 'access-control': { 'whitelist-notes': [{ entry: 'person_1', note: '工作号' }] } },
    });
    expect(ok.trigger['access-control']['whitelist-notes'])
      .toEqual([{ entry: 'person_1', note: '工作号' }]);

    const bad = normalizePolicy({
      trigger: { 'access-control': { 'whitelist-notes': [{ entry: 'person_1' }] } },
    });
    expect(bad.trigger['access-control']['whitelist-notes']).toEqual([]);
  });

  it('plugins 段被原样保留（不属于三段但属于策略）', () => {
    const p = normalizePolicy({ plugins: { enable_all: false, plugins: [] } });
    expect(p.plugins.enable_all).toBe(false);
  });

  it('归一化不修改传入的基线对象', () => {
    const base = neutralPolicy();
    normalizePolicy({ trigger: { 'group-respond-rules': { at: true } } }, base);
    expect(base.trigger['group-respond-rules'].at).toBe(false);
  });
});

describe('message-policy 合并与读写', () => {
  it('逐键合并，列表整体替换', () => {
    const merged = mergePolicy(
      { trigger: { 'group-respond-rules': { enabled: false, at: true, prefix: ['ai'] } } },
      { trigger: { 'group-respond-rules': { at: false, prefix: ['bot'] } } },
    );
    expect(merged.trigger['group-respond-rules']).toEqual({
      enabled: false, at: false, prefix: ['bot'],
    });
  });

  it('合并不修改基线对象', () => {
    const base = { trigger: { misc: { 'combine-quote-message': false } } };
    mergePolicy(base, { trigger: { misc: { 'combine-quote-message': true } } });
    expect(base.trigger.misc['combine-quote-message']).toBe(false);
  });

  it('stage 用中性基线补齐缺失块', () => {
    const stored = { trigger: { 'group-respond-rules': { at: true } } };
    const s = stage(stored, NEUTRAL_POLICY, 'trigger', 'group-respond-rules');
    expect(s.at).toBe(true);
    expect(s.enabled).toBe(false);
    expect(s.prefix).toEqual([]);
  });

  it('setBlock 只改目标块并返回新对象', () => {
    const base = normalizePolicy(null);
    const next = setBlock(base, 'output', 'force-delay', { min: 1, max: 3 });
    expect(next.output['force-delay']).toEqual({ min: 1, max: 3 });
    expect(base.output['force-delay']).toEqual({ min: 0, max: 0 });
  });

  it('policyAdmitsAll 只在策略什么都不拦时为真', () => {
    expect(policyAdmitsAll(normalizePolicy(null))).toBe(true);
    expect(policyAdmitsAll(normalizePolicy({ safety: { 'rate-limit': { enabled: true } } }))).toBe(false);
    expect(policyAdmitsAll(normalizePolicy({ trigger: { 'group-respond-rules': { enabled: true, at: true } } }))).toBe(false);
  });
});

describe('message-policy 访问控制选项', () => {
  it('白名单模式是 whitelist，黑名单非空是 blacklist，其余是 everyone', () => {
    expect(accessChoice({ mode: 'whitelist', whitelist: [] })).toBe('whitelist');
    expect(accessChoice({ mode: 'blacklist', blacklist: ['person_1'] })).toBe('blacklist');
    expect(accessChoice({ mode: 'blacklist', blacklist: [] })).toBe('everyone');
  });

  it('当前生效名单跟着模式走', () => {
    expect(activeAccessList({ mode: 'whitelist', whitelist: ['person_1'], blacklist: ['person_2'] }))
      .toEqual(['person_1']);
    expect(activeAccessList({ mode: 'blacklist', whitelist: ['person_1'], blacklist: ['person_2'] }))
      .toEqual(['person_2']);
  });
});

describe('message-policy 摘要文案', () => {
  it('群聊回复条件摘要按 LangBot 原文', () => {
    expect(groupRulesSummary({ enabled: false })).toBe('回复所有群消息');
    expect(groupRulesSummary({ enabled: true })).toBe('未设置任何条件，群消息都不会回复');
    expect(groupRulesSummary({ enabled: true, at: true }))
      .toBe('满足任一条件时回复：被 @');
    expect(groupRulesSummary({ enabled: true, at: true, prefix: ['ai', 'bot'] }))
      .toBe('满足任一条件时回复：被 @、以「ai / bot」开头');
    expect(groupRulesSummary({ enabled: true, regexp: ['x', 'y'] }))
      .toBe('满足任一条件时回复：匹配 2 条正则');
    expect(groupRulesSummary({ enabled: true, random: 0.3 }))
      .toBe('满足任一条件时回复：随机 30%');
  });

  it('访问控制摘要区分三种状态', () => {
    expect(accessSummary({ mode: 'blacklist', blacklist: [] })).toBe('所有人');
    expect(accessSummary({ mode: 'blacklist', blacklist: ['a', 'b'] })).toBe('屏蔽 2 个会话');
    expect(accessSummary({ mode: 'whitelist', whitelist: ['a'] })).toBe('只允许 1 个会话');
    expect(accessSummary({ mode: 'whitelist', whitelist: [] })).toBe('名单为空，不会回复任何会话');
  });

  it('其余摘要与 LangBot 文案一致', () => {
    expect(ignoreSummary({ prefix: ['#'], regexp: [] })).toBe('1 条忽略规则');
    expect(ignoreSummary({ prefix: [], regexp: [] })).toBe('不忽略');
    expect(aggregationSummary({ enabled: true, delay: 1.5 })).toBe('等 1.5 秒后合并成一条');
    expect(aggregationSummary({ enabled: false })).toBe('关闭');
    expect(contentFilterSummary({ 'check-sensitive-words': true, scope: 'income-msg' }))
      .toBe('只检查收到的消息');
    expect(contentFilterSummary({ 'check-sensitive-words': false })).toBe('关闭');
    expect(rateLimitSummary({ enabled: true, 'window-length': 60, limitation: 10, strategy: 'wait' }))
      .toBe('每 60 秒最多 10 条，超出后排队等待');
    expect(replyStyleSummary({ 'at-sender': true, 'quote-origin': true }))
      .toBe('群聊中 @发送者 · 引用原消息');
    expect(replyStyleSummary({})).toBe('直接回复');
    expect(forceDelaySummary({ min: 1, max: 3 })).toBe('随机等待 1–3 秒');
    expect(forceDelaySummary({ min: 2, max: 2 })).toBe('随机等待 2 秒');
    expect(forceDelaySummary({ min: 0, max: 0 })).toBe('立即回复');
    expect(longTextSummary({ strategy: 'image', threshold: 0 })).toBe('所有文字回复转为图片');
    expect(longTextSummary({ strategy: 'image', threshold: 500 })).toBe('超过 500 字时转为图片');
    expect(longTextSummary({ strategy: 'none' })).toBe('不转换');
    expect(exceptionSummary({ 'exception-handling': 'show-hint' })).toBe('提示用户');
    expect(exceptionSummary({ 'exception-handling': 'hide', 'failure-hint': 'x' }))
      .toBe('不回复 · 1 条自定义提示');
  });
});
