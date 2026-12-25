import { BotDiagnosticsService } from './bot-diagnostics.service.js';
import { BotMessageContext, DispatchMiddleware } from './bot-pipeline.js';
import { IncomingMessage } from './bot.interface.js';
import { processorIdsOf, resolvePipelineConfig } from './bot-pipeline-resolve.js';
import { BotToolCallService } from './bot-tool-call.service.js';

const binding = (overrides: Record<string, unknown> = {}) => ({
  id: 'r1', event_pattern: 'message.received', target_type: 'pipeline',
  target_uuid: 'pl-1', target_name: '流水线', filters: [], priority: 0, enabled: true,
  order: 0, description: '', ...overrides,
});

const msg = (): IncomingMessage => ({
  rawText: '你好', conversationId: 'c', msgId: 'm1', senderNick: 'n',
  senderStaffId: 's', sessionWebhook: '', robotCode: 'r', msgtype: 'text',
});

describe('resolvePipelineConfig（生效流水线配置）', () => {
  const botConfig = { ai: { runner: { 'group-context': 'group' } } };

  it('pipeline 目标查到实体 → 用实体实时配置，标记 fromPipeline', async () => {
    const pipelines = {
      get: jest.fn(async () => ({ id: 'pl-1', config: { ai: { runner: { 'group-context': 'member' } } } })),
    };
    const out = await resolvePipelineConfig(binding(), botConfig, pipelines as never);
    expect(out.fromPipeline).toBe(true);
    expect(out.config.ai?.runner?.['group-context']).toBe('member');
    expect(pipelines.get).toHaveBeenCalledWith('pl-1');
  });

  it('pipeline 目标查不到实体 → 回落 bot 定义配置', async () => {
    const pipelines = { get: async () => null };
    const out = await resolvePipelineConfig(binding(), botConfig, pipelines as never);
    expect(out.fromPipeline).toBe(false);
    expect(out.config.ai?.runner?.['group-context']).toBe('group');
  });

  it('processor 目标不查流水线，直接用 bot 定义配置', async () => {
    const pipelines = { get: jest.fn(async () => ({ id: 'pl-1', config: {} })) };
    const out = await resolvePipelineConfig(binding({ target_type: 'processor' }), botConfig, pipelines as never);
    expect(out.fromPipeline).toBe(false);
    expect(out.config.ai?.runner?.['group-context']).toBe('group');
    expect(pipelines.get).not.toHaveBeenCalled();
  });

  it('processorIdsOf 只取启用的处理器', async () => {
    const pipelines = { get: async () => ({ id: 'pl-1', config: {
      processors: [
        { id: 'a', enabled: true, order: 0 },
        { id: 'b', enabled: false, order: 1 },
      ],
    } }) };
    const { config } = await resolvePipelineConfig(binding(), {}, pipelines as never);
    expect(processorIdsOf(config)).toEqual(['a']);
  });
});

describe('DispatchMiddleware 的 pipeline 目标', () => {
  const toolCalls = () => new BotToolCallService({ isEnabled: false, query: async () => [] } as never);

  const makeWorld = (config: unknown, pipelineFound = true) => {
    const diag = new BotDiagnosticsService();
    const probe = { botId: 'probe-bot', type: 'dingtalk', onMessage: jest.fn(async () => ({ kind: 'text', content: 'probe' })) } as any;
    const std = { botId: 'std-achievement', type: 'dingtalk', onMessage: jest.fn(async () => ({ kind: 'text', content: 'std' })) } as any;
    const def = {
      id: 'bot-a', enable: true, adapter: 'dingtalk',
      event_bindings: [binding({ target_uuid: 'pl-1' })],
    };
    const cfg = { getGroup: () => null, listBots: () => [def], credentialsRefOf: () => 'ding' } as any;
    // manifest 路径关掉，只验事件绑定这条分发路径。
    const manifest = { getEnabled: () => false, getCredentialsRef: () => 'ding' } as any;
    const pipelines = {
      get: jest.fn(async (id: string) => pipelineFound && id === 'pl-1' ? { id, config } : null),
    };
    const mw = new DispatchMiddleware([std, probe], manifest, cfg, diag, toolCalls(), pipelines as never);
    return { diag, probe, std, pipelines, mw };
  };

  it('按流水线的 processors 分发，不把 target_uuid 当处理器 id', async () => {
    const w = makeWorld({ processors: [{ id: 'probe-bot', enabled: true, order: 0 }] });
    const c: BotMessageContext = { msg: msg(), ref: 'ding', metadata: {} };
    await w.mw.handle(c, jest.fn());
    expect(w.pipelines.get).toHaveBeenCalledWith('pl-1');
    expect(w.probe.onMessage).toHaveBeenCalledTimes(1);
    expect(w.std.onMessage).not.toHaveBeenCalled();
    expect(w.diag.routeTracesFor('bot-a').some((t) => t.status === 'failed')).toBe(false);
  });

  it('复用会话作用域已解析的配置时不再重复查流水线', async () => {
    const w = makeWorld({ processors: [{ id: 'probe-bot', enabled: true, order: 0 }] });
    const c: BotMessageContext = {
      msg: msg(), ref: 'ding', metadata: {},
      pipelineMatch: { defId: 'bot-a', bindingId: 'r1', targetType: 'pipeline', targetUuid: 'pl-1' },
      pipelineConfig: { processors: [{ id: 'probe-bot', enabled: true, order: 0 }] } as never,
    };
    await w.mw.handle(c, jest.fn());
    expect(w.pipelines.get).not.toHaveBeenCalled();
    expect(w.probe.onMessage).toHaveBeenCalledTimes(1);
  });

  it('流水线不存在 → 记 pipeline_not_found，不伪装成 processor 分发', async () => {
    const w = makeWorld({}, false);
    const c: BotMessageContext = { msg: msg(), ref: 'ding', metadata: {} };
    await w.mw.handle(c, jest.fn());
    expect(w.probe.onMessage).not.toHaveBeenCalled();
    expect(w.std.onMessage).not.toHaveBeenCalled();
    expect(w.diag.routeTracesFor('bot-a').some(
      (t) => t.status === 'failed' && t.failureCode === 'pipeline_not_found',
    )).toBe(true);
  });

  it('流水线没配处理器 → 记 pipeline_no_processors', async () => {
    const w = makeWorld({ processors: [] });
    const c: BotMessageContext = { msg: msg(), ref: 'ding', metadata: {} };
    await w.mw.handle(c, jest.fn());
    expect(w.diag.routeTracesFor('bot-a').some(
      (t) => t.status === 'failed' && t.failureCode === 'pipeline_no_processors',
    )).toBe(true);
  });
});
