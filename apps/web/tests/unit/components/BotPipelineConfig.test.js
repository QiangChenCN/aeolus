import { describe, it, expect } from 'vitest';
import {
  GROUP_CONTEXT_OPTIONS, PIPELINE_STAGE_DEFS, defaultPipelineConfig, groupContextOf,
  normalizePipelineConfig, processorFlagsOf, processorOrderOf, sessionIdTemplate, stageFlagsOf,
} from '../../../src/features/bot-console/bot-pipeline-config.js';

/**
 * 流水线配置模型（与后端 bot-pipeline-config.ts 同口径）。
 *
 * 口径要点：未配置 group-context 时按 'member'（与 LangBot 的 shares_group_context 一致）。
 */
describe('流水线配置模型', () => {
  it('默认是群成员独立上下文', () => {
    expect(groupContextOf(undefined)).toBe('member');
    expect(groupContextOf({})).toBe('member');
    expect(groupContextOf(defaultPipelineConfig())).toBe('member');
  });

  it('显式配置 group 才是整群共享', () => {
    expect(groupContextOf({ ai: { runner: { 'group-context': 'group' } } })).toBe('group');
  });

  it('归一化丢弃未知键，非法值退回默认', () => {
    const out = normalizePipelineConfig({
      ai: { runner: { 'group-context': '乱写', 未知键: 1 } },
      顶层未知: true,
    });
    expect(out.ai.runner['group-context']).toBe('member');
    expect(Object.keys(out.ai.runner)).toEqual(['group-context']);
  });

  it('两个选项都有中文标签与说明', () => {
    expect(GROUP_CONTEXT_OPTIONS.map((o) => o.value)).toEqual(['member', 'group']);
    for (const opt of GROUP_CONTEXT_OPTIONS) {
      expect(opt.label).toBeTruthy();
      expect(opt.hint).toBeTruthy();
    }
  });

  it('会话 id 形态模板不含具体群号', () => {
    expect(sessionIdTemplate('member')).toBe('groupmember_<群ID长度>_<群ID>_<成员ID>');
    expect(sessionIdTemplate('group')).toBe('group_<群ID>');
  });

  it('阶段目录每项都有中文名与说明', () => {
    expect(PIPELINE_STAGE_DEFS.map((s) => s.id)).toEqual([
      'preproc', 'admission', 'command', 'process', 'respback',
    ]);
    for (const s of PIPELINE_STAGE_DEFS) {
      expect(s.label).toBeTruthy();
      expect(s.desc).toBeTruthy();
    }
  });

  it('没配阶段时全部启用', () => {
    const out = normalizePipelineConfig({});
    expect(out.stages.map((s) => s.id)).toEqual(PIPELINE_STAGE_DEFS.map((d) => d.id));
    expect(out.stages.every((s) => s.enabled)).toBe(true);
    const flags = stageFlagsOf(out);
    expect(flags.process).toBe(true);
    expect(flags.respback).toBe(true);
  });

  it('未知阶段被丢弃，已知阶段按配置取值', () => {
    const out = normalizePipelineConfig({
      stages: [{ id: 'process', enabled: false }, { id: '不存在的阶段', enabled: false }],
    });
    expect(out.stages.find((s) => s.id === 'process').enabled).toBe(false);
    expect(out.stages.some((s) => s.id === '不存在的阶段')).toBe(false);
    expect(out.stages.length).toBe(PIPELINE_STAGE_DEFS.length);
    expect(stageFlagsOf(out).process).toBe(false);
  });

  it('处理器编排表：去重、缺省启用、按顺序排列', () => {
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

  it('没配编排表时全部处理器参与、顺序沿用路由命中顺序', () => {
    expect(processorFlagsOf(normalizePipelineConfig({}))).toEqual({});
    expect(processorOrderOf(normalizePipelineConfig({}))).toEqual({});
    const out = normalizePipelineConfig({ processors: [{ id: 'a', enabled: false, order: 0 }] });
    expect(processorFlagsOf(out)).toEqual({ a: false });
    expect(processorOrderOf(out)).toEqual({ a: 0 });
  });
});
