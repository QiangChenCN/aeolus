import { BotDiagnosticsService } from './bot-diagnostics.service.js';
import {
  BotMessageContext, DispatchMiddleware, DedupeMiddleware, stageEnabled,
} from './bot-pipeline.js';
import { BotCommandMiddleware, BotPolicyMiddleware } from './bot-policy.js';
import { LlmFallbackMiddleware } from './bot-llm.middleware.js';
import { SessionAdmissionMiddleware } from './bot-session-admission.js';
import { BotRunService } from './bot-run.service.js';
import { BotToolCallService } from './bot-tool-call.service.js';
import { IncomingMessage } from './bot.interface.js';
import {
  PIPELINE_STAGE_DEFS, normalizePipelineConfig, stageFlagsOf,
} from './bot-pipeline-config.js';

/**
 * 流水线阶段开关（编排段 stages）。
 *
 * 口径：没配置阶段时全部启用（保持既有行为）；关掉的阶段对应中间件直接放行。
 * errorBoundary 不在阶段列表里——它一旦关掉，异常会冒泡到 IM 长连接。
 */

const baseMsg: IncomingMessage = {
  rawText: '你好', conversationId: 'c', msgId: 'm1', senderNick: 'n',
  senderStaffId: 's', sessionWebhook: '', robotCode: 'r', msgtype: 'text',
};

function ctx(stages?: Record<string, boolean>): BotMessageContext {
  return { msg: { ...baseMsg }, ref: 'ding', metadata: {}, stages };
}

describe('阶段开关归一化', () => {
  it('没配阶段时全部启用', () => {
    const out = normalizePipelineConfig({});
    expect(out.stages?.map((s) => s.id)).toEqual(PIPELINE_STAGE_DEFS.map((d) => d.id));
    expect(out.stages?.every((s) => s.enabled)).toBe(true);
  });

  it('未知阶段被丢弃，已知阶段按配置取值', () => {
    const out = normalizePipelineConfig({
      stages: [
        { id: 'process', enabled: false },
        { id: '不存在的阶段', enabled: false },
      ],
    });
    expect(out.stages?.find((s) => s.id === 'process')?.enabled).toBe(false);
    expect(out.stages?.some((s) => s.id === '不存在的阶段')).toBe(false);
    expect(out.stages?.length).toBe(PIPELINE_STAGE_DEFS.length);
  });

  it('enabled 缺省视为启用', () => {
    const out = normalizePipelineConfig({ stages: [{ id: 'admission' }] });
    expect(out.stages?.find((s) => s.id === 'admission')?.enabled).toBe(true);
  });

  it('stageFlagsOf 缺配置时全开', () => {
    const flags = stageFlagsOf(undefined);
    expect(flags.process).toBe(true);
    expect(flags.respback).toBe(true);
  });

  it('stageFlagsOf 读出显式关闭', () => {
    const flags = stageFlagsOf(normalizePipelineConfig({ stages: [{ id: 'respback', enabled: false }] }));
    expect(flags.respback).toBe(false);
    expect(flags.process).toBe(true);
  });

  it('stageEnabled 对未知阶段返回启用', () => {
    expect(stageEnabled(ctx(), 'whatever')).toBe(true);
    expect(stageEnabled(ctx({ preproc: false }), 'preproc')).toBe(false);
  });
});

describe('阶段关闭时的中间件行为', () => {
  it('预处理关闭 → 不再做去重', async () => {
    const diag = new BotDiagnosticsService();
    const mw = new DedupeMiddleware(diag);
    const next = jest.fn();
    const c = ctx({ preproc: false });
    await mw.handle(c, next);
    await mw.handle(c, next);
    expect(next).toHaveBeenCalledTimes(2);
    expect(diag.snapshot().stats.duplicates).toBe(0);
  });

  it('处理阶段关闭 → 不再分发处理器', async () => {
    const diag = new BotDiagnosticsService();
    const onMessage = jest.fn();
    const bot = { botId: 'b1', type: 'dingtalk', onMessage } as any;
    const manifest = { getEnabled: () => true, getCredentialsRef: () => 'ding' } as any;
    const cfg = { getGroup: () => null, listBots: () => [] } as any;
    const mw = new DispatchMiddleware(
      [bot], manifest, cfg, diag,
      new BotToolCallService({ isEnabled: false, query: async () => [] } as never),
    );
    const c = ctx({ process: false });
    await mw.handle(c, jest.fn());
    expect(onMessage).not.toHaveBeenCalled();
  });

  it('准入阶段关闭 → 不做策略检查，直接放行', async () => {
    const diag = new BotDiagnosticsService();
    const cfg = {
      resolveTargetBot: () => null,
      listBots: () => [],
      credentialsRefOf: () => undefined,
      channelOfGroup: () => 'dingtalk',
      messagePolicyForMessage: () => { throw new Error('准入关闭时不应读取策略'); },
      sensitiveWordsForMessage: () => { throw new Error('准入关闭时不应读取敏感词'); },
    } as any;
    const sessions = { touch: () => { throw new Error('准入关闭时不应落会话'); } } as any;
    const mw = new BotPolicyMiddleware(cfg, diag, sessions);
    const next = jest.fn();
    await mw.handle(ctx({ admission: false }), next);
    expect(next).toHaveBeenCalledTimes(1);
  });

  it('命令阶段关闭 → 不解析系统命令', async () => {
    const diag = new BotDiagnosticsService();
    const cfg = {
      commandSettingsForMessage: () => { throw new Error('命令关闭时不应读取命令配置'); },
    } as any;
    const sessions = {} as any;
    const mw = new BotCommandMiddleware(cfg, diag, sessions, { list: () => [] } as any);
    const c = ctx({ command: false });
    c.msg.rawText = '/帮助';
    const next = jest.fn();
    await mw.handle(c, next);
    expect(next).toHaveBeenCalledTimes(1);
    expect(c.reply).toBeUndefined();
  });

  it('回复后阶段关闭 → 不用模型兜底', async () => {
    const diag = new BotDiagnosticsService();
    const llm = { chat: jest.fn() } as any;
    const cfg = { getConsole: () => ({ llm: { enabled: true, defaultModel: 'm' } }) } as any;
    const mw = new LlmFallbackMiddleware(
      cfg, llm, {} as any, diag, {} as any,
      new BotToolCallService({ isEnabled: false, query: async () => [] } as never),
    );
    await mw.handle(ctx({ respback: false }), jest.fn());
    expect(llm.chat).not.toHaveBeenCalled();
  });

  it('准入阶段关闭 → 不做会话忙拦截，但执行台账照常登记', async () => {
    const runs = new BotRunService({ isEnabled: false, query: async () => [] } as never);
    const diag = new BotDiagnosticsService();
    await runs.begin({ runId: 'other', sessionId: 'group_c' });
    const mw = new SessionAdmissionMiddleware(runs, diag);
    const c = ctx({ admission: false });
    const next = jest.fn();
    await mw.handle(c, next);
    expect(next).toHaveBeenCalledTimes(1);
    expect(c.reply).toBeUndefined();
    expect(diag.list(10).some((e) => e.kind === 'busy')).toBe(false);
  });
});
