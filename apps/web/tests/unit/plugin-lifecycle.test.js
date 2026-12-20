import { describe, it, expect } from 'vitest';
import {
  LIFECYCLE_STEPS,
  LIFECYCLE_STEP_LABELS,
  buildLifecycleSteps,
  describeAdmission,
  describeOutput,
  eventStep,
} from '../../src/features/bot-console/plugin-lifecycle.js';

/**
 * 消息生命周期 7 步图（对齐 LangBot 的 LIFECYCLE_STEPS）。
 *
 * 覆盖：步骤顺序与命名、事件→步骤映射、各步用本项目真实数据填充。
 */
const policy = {
  trigger: {
    'group-respond-rules': { at: true, prefix: ['@'] },
    'access-control': { mode: 'whitelist', whitelist: ['u1'], blacklist: [] },
    'ignore-rules': { prefix: [], regexp: ['^x'] },
  },
  safety: {
    'content-filter': { 'check-sensitive-words': true },
    'rate-limit': { enabled: true, 'window-length': 60, limitation: 5 },
  },
  output: {
    'message-conversion': { strategy: 'none' },
    'force-delay': { min: 1, max: 3 },
    misc: { 'at-sender': true, 'quote-origin': false, 'exception-handling': 'show-hint' },
  },
};

const commands = [
  { name: 'help', description: '列出可用命令', defaultEnabled: true },
  { name: 'model', description: '查看或切换会话模型', defaultEnabled: false },
];

describe('消息生命周期 7 步图', () => {
  it('步骤顺序与 LangBot 一致', () => {
    expect(LIFECYCLE_STEPS).toEqual([
      'received', 'command', 'admission', 'before', 'process', 'after', 'send',
    ]);
  });

  it('每一步都有中文名', () => {
    for (const key of LIFECYCLE_STEPS) {
      expect(LIFECYCLE_STEP_LABELS[key]).toBeTruthy();
    }
    expect(LIFECYCLE_STEP_LABELS.received).toBe('收到');
    expect(LIFECYCLE_STEP_LABELS.send).toBe('发送');
  });

  it('事件能映射到所属步骤，观察型事件返回 null', () => {
    expect(eventStep('GroupMessageReceived')).toBe('received');
    expect(eventStep('PersonCommandSent')).toBe('command');
    expect(eventStep('NormalMessageResponded')).toBe('after');
    expect(eventStep('SomeOtherEvent')).toBeNull();
  });

  it('生成的步骤数量与顺序固定', () => {
    const steps = buildLifecycleSteps({});
    expect(steps.map((s) => s.key)).toEqual(LIFECYCLE_STEPS);
  });

  it('收到这一步显示当前适配器', () => {
    const steps = buildLifecycleSteps({ adapterLabel: '钉钉' });
    const received = steps.find((s) => s.key === 'received');
    expect(received.items[0].name).toBe('钉钉');
  });

  it('命令这一步只列启用的命令，并显示前缀', () => {
    const steps = buildLifecycleSteps({
      commands,
      commandSettings: { prefixes: ['/', '!'], builtin: { model: { enabled: true } } },
    });
    const command = steps.find((s) => s.key === 'command');
    expect(command.caption).toBe('/ !');
    expect(command.items.map((i) => i.name)).toEqual(['/help', '/model']);
  });

  it('准入这一步来自消息策略的触发与安全段', () => {
    const admission = describeAdmission(policy);
    const names = admission.items.map((i) => i.name);
    expect(names).toContain('白名单准入');
    expect(names).toContain('群内 @ 才回复');
    expect(names).toContain('忽略规则');
    expect(names).toContain('敏感词过滤');
    expect(names).toContain('限速');
  });

  it('没有策略时准入为空', () => {
    expect(describeAdmission(null).items).toHaveLength(0);
    expect(describeAdmission(null).empty).toBeTruthy();
  });

  it('发送这一步来自消息策略的出口段', () => {
    const output = describeOutput(policy);
    const names = output.items.map((i) => i.name);
    expect(names).toContain('回复时 @ 发送者');
    expect(names).toContain('强制延迟');
    expect(names).toContain('异常处理');
    expect(names).not.toContain('引用原消息');
  });

  it('处理这一步列出路由规则命中的处理器', () => {
    const steps = buildLifecycleSteps({
      bindings: [
        { target_uuid: 'std-achievement', target_name: '运力达成查询', enabled: true },
        { target_uuid: 'x', target_name: '停用的', enabled: false },
      ],
    });
    const process = steps.find((s) => s.key === 'process');
    expect(process.items.map((i) => i.name)).toEqual(['运力达成查询']);
  });

  it('插件钩子两步在没有插件数据时如实显示空态', () => {
    const steps = buildLifecycleSteps({});
    expect(steps.find((s) => s.key === 'before').items).toHaveLength(0);
    expect(steps.find((s) => s.key === 'before').empty).toBe('没有启用的插件');
    expect(steps.find((s) => s.key === 'after').empty).toBe('没有启用的插件');
  });
});
