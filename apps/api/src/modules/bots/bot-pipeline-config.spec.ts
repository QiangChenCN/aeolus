import {
  buildGroupMemberSessionId, defaultPipelineConfig, groupContextOf,
  normalizePipelineConfig, parseGroupMemberSessionId, processorFlagsOf, processorOrderOf,
} from './bot-pipeline-config.js';

/**
 * 流水线配置（对齐 LangBot 的 ai.runner['group-context'] 与会话 id 生成）。
 *
 * 口径要点：未配置 group-context 时按 'member'（LangBot 的 shares_group_context
 * 只在显式等于 'group' 时才返回真）。
 */
describe('流水线配置', () => {
  it('默认是群成员独立上下文', () => {
    expect(groupContextOf(undefined)).toBe('member');
    expect(groupContextOf({})).toBe('member');
    expect(groupContextOf({ ai: {} })).toBe('member');
    expect(groupContextOf(defaultPipelineConfig())).toBe('member');
  });

  it('显式配置 group 才是整群共享', () => {
    expect(groupContextOf({ ai: { runner: { 'group-context': 'group' } } })).toBe('group');
    expect(groupContextOf({ ai: { runner: { 'group-context': 'member' } } })).toBe('member');
  });

  it('归一化丢弃未知键，非法值退回默认', () => {
    const out = normalizePipelineConfig({
      ai: { runner: { 'group-context': '乱写', 'expire-time': 60, 未知键: 1 } },
      顶层未知: true,
    });
    expect(out.ai?.runner?.['group-context']).toBe('member');
    expect(out.ai?.runner?.['expire-time']).toBe(60);
    // 顶层只有 ai、编排段 stages 与 processors 三个已知键，未知键被丢弃。
    expect(Object.keys(out).sort()).toEqual(['ai', 'processors', 'stages']);
    expect(Object.keys(out.ai?.runner || {})).toEqual(['group-context', 'expire-time']);
  });

  it('处理器编排表：去重、缺省启用、按 order 排序', () => {
    const out = normalizePipelineConfig({
      processors: [
        { id: 'b', enabled: false, order: 2 },
        { id: 'a', order: 1 },
        { id: 'b', enabled: true, order: 9 },
        { id: '' },
        '不是对象',
      ],
    });
    expect(out.processors).toEqual([
      { id: 'a', enabled: true, order: 1 },
      { id: 'b', enabled: false, order: 2 },
    ]);
  });

  it('处理器编排表：没配置时全部参与、沿用原有顺序', () => {
    expect(processorFlagsOf(undefined)).toEqual({});
    expect(processorOrderOf(undefined)).toEqual({});
    const cfg = normalizePipelineConfig({
      processors: [{ id: 'a', enabled: false, order: 0 }],
    });
    expect(processorFlagsOf(cfg)).toEqual({ a: false });
    expect(processorOrderOf(cfg)).toEqual({ a: 0 });
  });

  it('负的过期时间被丢弃', () => {
    const out = normalizePipelineConfig({ ai: { runner: { 'expire-time': -1 } } });
    expect(out.ai?.runner?.['expire-time']).toBeUndefined();
  });

  it('群成员会话 id 带群 id 长度前缀', () => {
    expect(buildGroupMemberSessionId('abc', 'u1')).toBe('groupmember_3_abc_u1');
  });

  it('群 id 含下划线也能正确解析', () => {
    const id = buildGroupMemberSessionId('a_b_c', 'u1');
    expect(id).toBe('groupmember_5_a_b_c_u1');
    expect(parseGroupMemberSessionId(id)).toEqual({ groupId: 'a_b_c', senderId: 'u1' });
  });

  it('解析非群成员会话返回 null', () => {
    expect(parseGroupMemberSessionId('group_abc')).toBeNull();
    expect(parseGroupMemberSessionId('person_u1')).toBeNull();
    expect(parseGroupMemberSessionId('')).toBeNull();
  });

  it('长度前缀对不上时拒绝解析', () => {
    expect(parseGroupMemberSessionId('groupmember_9_abc_u1')).toBeNull();
    expect(parseGroupMemberSessionId('groupmember_x_abc_u1')).toBeNull();
  });
});
