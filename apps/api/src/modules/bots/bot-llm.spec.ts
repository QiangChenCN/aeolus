import { BotConfigService, SECRET_MASK } from './bot-config.service.js';
import { BotDiagnosticsService } from './bot-diagnostics.service.js';
import { BotConsoleService } from './bot-console.service.js';
import { BotLlmService } from './bot-llm.service.js';
import { LlmFallbackMiddleware } from './bot-llm.middleware.js';
import { BotMessageContext } from './bot-pipeline.js';
import { BotSessionService } from './bot-policy.js';
import { BotToolCallService } from './bot-tool-call.service.js';
import { BotMonitoringStoreService } from './bot-monitoring-store.service.js';
import { BotConsoleData, DEFAULT_LLM_SETTINGS } from './bot-console.types.js';
import { USAGE_HINT } from './impls/std-achievement/std-achievement.bot.js';

const originalFetch = global.fetch;

function jsonResponse(body: unknown, ok = true, status = 200) {
  return { ok, status, text: async () => JSON.stringify(body) } as unknown as Response;
}

function makeCtx(text = '讲个笑话'): BotMessageContext {
  return {
    ref: 'dingtalk:test', metadata: {},
    msg: {
      rawText: text, conversationId: 'c1', msgId: 'm1', senderNick: '张三',
      senderStaffId: 'u1', sessionWebhook: '', robotCode: '', msgtype: 'text', conversationType: '2',
    } as BotMessageContext['msg'],
  };
}

describe('Provider/Model 实调与会话上下文', () => {
  let data: BotConsoleData;
  let cfg: BotConfigService;
  let diag: BotDiagnosticsService;
  let llm: BotLlmService;
  let sessions: BotSessionService;
  let consoleSvc: BotConsoleService;
  let fetchMock: jest.Mock;

  beforeEach(() => {
    data = {
      providers: [{
        name: 'p1', baseUrl: 'https://api.example.com/v1',
        requester: 'openai-chat-completions', apiKey: 'sk-secret', timeoutMs: 5000,
      }],
      models: [{ name: 'm1', provider: 'p1', modelId: 'gpt-4o-mini', temperature: 0.5, maxTokens: 1024 }],
      knowledge: [], extensions: [],
      llm: { ...DEFAULT_LLM_SETTINGS, enabled: true, defaultModel: 'm1', maxHistory: 2, historyTtlMin: 60 },
    };
    cfg = {
      getConsole: () => data,
      saveConsole: (next: BotConsoleData) => { data = next; },
    } as unknown as BotConfigService;
    diag = new BotDiagnosticsService();
    llm = new BotLlmService(cfg, diag);
    sessions = new BotSessionService();
    consoleSvc = new BotConsoleService(cfg, sessions, llm);
    fetchMock = jest.fn();
    (global as any).fetch = fetchMock;
  });

  afterEach(() => {
    (global as any).fetch = originalFetch;
    jest.restoreAllMocks();
  });

  it('OpenAI 兼容协议构造正确并解析回复，密钥只进 Authorization', async () => {
    fetchMock.mockResolvedValueOnce(jsonResponse({ choices: [{ message: { content: '连接正常' } }] }));
    const got = await llm.chat('m1', [
      { role: 'system', content: '你是助手' },
      { role: 'user', content: '你好' },
    ]);
    expect(got).toBe('连接正常');
    const [url, init] = fetchMock.mock.calls[0];
    expect(url).toBe('https://api.example.com/v1/chat/completions');
    expect(init.headers.authorization).toBe('Bearer sk-secret');
    const body = JSON.parse(init.body);
    expect(body.model).toBe('gpt-4o-mini');
    expect(body.max_tokens).toBe(1024);
    expect(body.messages).toEqual([
      { role: 'system', content: '你是助手' }, { role: 'user', content: '你好' },
    ]);
    expect(diag.snapshot().stats.llmCalls).toBe(1);
    expect(diag.snapshot().stats.llmTotalMs).toBeGreaterThanOrEqual(0);
  });

  it('Anthropic / Gemini 两种 requester 各自构造与解析', async () => {
    data.providers[0].requester = 'anthropic-messages';
    fetchMock.mockResolvedValueOnce(jsonResponse({ content: [{ type: 'text', text: 'A1' }, { type: 'text', text: 'A2' }] }));
    expect(await llm.chat('m1', [{ role: 'user', content: '你好' }])).toBe('A1\nA2');
    let [url, init] = fetchMock.mock.calls[0];
    expect(url).toBe('https://api.example.com/v1/messages');
    expect(init.headers['x-api-key']).toBe('sk-secret');
    expect(init.headers['anthropic-version']).toBe('2023-06-01');

    data.providers[0].baseUrl = 'https://generativelanguage.googleapis.com';
    data.providers[0].requester = 'gemini-generate-content';
    fetchMock.mockResolvedValueOnce(jsonResponse({ candidates: [{ content: { parts: [{ text: 'G1' }, { text: 'G2' }] } }] }));
    expect(await llm.chat('m1', [{ role: 'user', content: '你好' }])).toBe('G1G2');
    [url, init] = fetchMock.mock.calls[1];
    expect(url).toContain('/v1beta/models/gpt-4o-mini:generateContent?key=sk-secret');
    expect(JSON.parse(init.body).contents[0].role).toBe('user');
  });

  it('模型调用落进监控表：真实 token 用量 + 会话归属', async () => {
    const store = new BotMonitoringStoreService({ isEnabled: false, query: async () => [] } as never);
    const svc = new BotLlmService(cfg, diag, store);
    fetchMock.mockResolvedValueOnce(jsonResponse({
      choices: [{ message: { content: '连接正常' } }],
      usage: { prompt_tokens: 88, completion_tokens: 12, total_tokens: 100 },
    }));

    await svc.chat('m1', [{ role: 'user', content: '你好' }], undefined, {
      sessionId: 'person_u1',
      botId: 'bot-1',
      botName: '机器人一',
      messageId: 'm1',
    });

    const calls = await store.listLlmCalls({ sessionId: 'person_u1' });
    expect(calls).toHaveLength(1);
    expect(calls[0].model_name).toBe('m1');
    expect(calls[0].input_tokens).toBe(88);
    expect(calls[0].output_tokens).toBe(12);
    expect(calls[0].total_tokens).toBe(100);
    expect(calls[0].status).toBe('success');
    expect(calls[0].bot_id).toBe('bot-1');
    expect(calls[0].message_id).toBe('m1');
  });

  it('模型调用失败也记一条 error 状态的调用与错误', async () => {
    const store = new BotMonitoringStoreService({ isEnabled: false, query: async () => [] } as never);
    const svc = new BotLlmService(cfg, diag, store);
    fetchMock.mockResolvedValueOnce({ ok: false, status: 500, text: async () => 'boom' } as unknown as Response);

    await expect(svc.chat('m1', [{ role: 'user', content: 'x' }], undefined, {
      sessionId: 'person_u1', botId: 'bot-1',
    })).rejects.toThrow('HTTP 500');

    const calls = await store.listLlmCalls({ sessionId: 'person_u1' });
    expect(calls).toHaveLength(1);
    expect(calls[0].status).toBe('error');
    expect(calls[0].error_message).toContain('HTTP 500');
  });

  it('HTTP 错误、非法 JSON、空内容与非法 baseUrl 都归一为可诊断错误', async () => {
    fetchMock.mockResolvedValueOnce({ ok: false, status: 401, text: async () => 'unauthorized' } as unknown as Response);
    await expect(llm.chat('m1', [{ role: 'user', content: 'x' }])).rejects.toThrow('HTTP 401');
    expect(diag.snapshot().stats.errors).toBe(1);
    expect(diag.snapshot().stats.llmErrors).toBe(1);

    fetchMock.mockResolvedValueOnce({ ok: true, status: 200, text: async () => 'not-json' } as unknown as Response);
    await expect(llm.chat('m1', [{ role: 'user', content: 'x' }])).rejects.toThrow('不是合法 JSON');

    data.providers[0].baseUrl = 'ftp://example.com/v1';
    expect(llm.resolve('m1')).toBeNull();
    data.providers[0].baseUrl = 'https://user:pw@example.com/v1';
    expect(llm.resolve('m1')).toBeNull();
    await expect(llm.test('m1', '你好')).resolves.toMatchObject({ ok: false });
  });

  it('对外视图不含明文密钥，****** 提交时沿用已保存密钥', () => {
    const view = consoleSvc.overview();
    expect(JSON.stringify(view)).not.toContain('sk-secret');
    expect((view.providers as any[])[0].apiKey).toBe(SECRET_MASK);
    expect((view.providers as any[])[0].hasApiKey).toBe(true);
    expect((view.models as any[])[0]).toMatchObject({ name: 'm1', ready: true, hasApiKey: true });

    consoleSvc.mutate('providers', 'update', { name: 'p1', apiKey: SECRET_MASK, baseUrl: 'https://new.example.com/v1' });
    expect(data.providers[0].apiKey).toBe('sk-secret');
    expect(data.providers[0].baseUrl).toBe('https://new.example.com/v1');
  });

  it('会话上下文按轮数与 TTL 裁剪，/new 后清空', () => {
    const session = sessions.touch(makeCtx().msg);
    for (let i = 0; i < 5; i++) {
      sessions.append(session, 'user', `q${i}`);
      sessions.append(session, 'assistant', `a${i}`);
    }
    expect(sessions.stats().contextTurns).toBe(10);
    const history = sessions.history(session, 2, 60);
    expect(history).toHaveLength(4);
    expect(history[0]).toEqual({ role: 'user', content: 'q3' });
    expect(sessions.history(session, 0, 60)).toEqual([]);
    // ttlMin 有 1 分钟安全下限，刚写入的上下文不会被立即清掉
    expect(sessions.history(session, 2, 0.00001)).toHaveLength(4);
    sessions.reset(makeCtx().msg);
    expect(sessions.stats().contextTurns).toBe(0);
  });

  it('回落只在无回复/用法提示时接管，正常业务回复不被覆盖', async () => {
    fetchMock.mockResolvedValue(jsonResponse({ choices: [{ message: { content: '模型回复' } }] }));
    const mw = new LlmFallbackMiddleware(
      cfg, llm, sessions, diag, consoleSvc,
      new BotToolCallService({ isEnabled: false, query: async () => [] } as never),
    );

    const ctx1 = makeCtx();
    await mw.handle(ctx1, async () => {});
    expect(ctx1.reply?.content).toBe('模型回复');
    expect(sessions.stats().contextTurns).toBe(2);

    const ctx2 = makeCtx();
    await mw.handle(ctx2, async () => { ctx2.reply = { kind: 'text', content: USAGE_HINT }; });
    expect(ctx2.reply?.content).toBe('模型回复');

    const before = fetchMock.mock.calls.length;
    const ctx3 = makeCtx('张三');
    await mw.handle(ctx3, async () => { ctx3.reply = { kind: 'markdown', content: '运力达成：A', state: 'ok' }; });
    expect(ctx3.reply?.content).toBe('运力达成：A');
    expect(fetchMock.mock.calls.length).toBe(before);

    data.llm.enabled = false;
    const ctx4 = makeCtx();
    await mw.handle(ctx4, async () => {});
    expect(ctx4.reply).toBeUndefined();
  });

  it('模型失败时保留原有兜底文案，无回复才给降级提示', async () => {
    fetchMock.mockResolvedValue({ ok: false, status: 500, text: async () => 'oops' } as unknown as Response);
    const mw = new LlmFallbackMiddleware(
      cfg, llm, sessions, diag, consoleSvc,
      new BotToolCallService({ isEnabled: false, query: async () => [] } as never),
    );

    const ctx1 = makeCtx();
    await mw.handle(ctx1, async () => { ctx1.reply = { kind: 'text', content: USAGE_HINT }; });
    expect(ctx1.reply?.content).toBe(USAGE_HINT);

    const ctx2 = makeCtx();
    await mw.handle(ctx2, async () => {});
    expect(ctx2.reply?.state).toBe('error');
  });

  it('知识库命中时注入上下文并附来源；关闭或无命中时不注入', async () => {
    data.knowledge = [{
      name: '运营手册', engine: 'local-fulltext',
      documents: [{ title: '申诉流程', content: '超时申诉需在 24 小时内提交工单，由站点负责人审核。' }],
    }];
    fetchMock.mockResolvedValue(jsonResponse({ choices: [{ message: { content: '按流程提交工单' } }] }));
    const mw = new LlmFallbackMiddleware(
      cfg, llm, sessions, diag, consoleSvc,
      new BotToolCallService({ isEnabled: false, query: async () => [] } as never),
    );

    const ctx = makeCtx('超时申诉');
    await mw.handle(ctx, async () => {});
    const body = JSON.parse(fetchMock.mock.calls[0][1].body);
    expect(body.messages.some((m: any) => m.role === 'system' && m.content.includes('24 小时内提交工单'))).toBe(true);
    expect(ctx.reply?.content).toContain('来源：[1] 运营手册/申诉流程');
    expect(ctx.metadata.llmRagHits).toBe(1);

    fetchMock.mockClear();
    data.llm.ragEnabled = false;
    const ctx2 = makeCtx('超时申诉');
    await mw.handle(ctx2, async () => {});
    const body2 = JSON.parse(fetchMock.mock.calls[0][1].body);
    expect(body2.messages.some((m: any) => m.role === 'system' && m.content.includes('24 小时内提交工单'))).toBe(false);

    fetchMock.mockClear();
    data.llm.ragEnabled = true;
    const ctx3 = makeCtx('完全无关的问题xyz');
    await mw.handle(ctx3, async () => {});
    const body3 = JSON.parse(fetchMock.mock.calls[0][1].body);
    expect(body3.messages.filter((m: any) => m.role === 'system')).toHaveLength(1);
  });

  it('仪表盘指标与分钟桶趋势按现有诊断事件聚合', () => {
    const d = new BotDiagnosticsService();
    d.record('message_in', 'm1');
    d.record('dispatch', 'd1');
    d.record('llm', 'ok', { detail: { ms: 100 } });
    d.record('reply', 'r1');
    const { metrics, timeseries } = d.metrics(60);
    expect(metrics.total).toBe(1);
    expect(metrics.agent).toBe(1);
    expect(metrics.pipeline).toBe(0);
    expect(metrics.p50Ms).toBe(100);
    expect(metrics.successRate).toBe(100);
    expect(timeseries).toHaveLength(1);
    expect(timeseries[0]).toMatchObject({ messages: 1, replies: 1, llmCalls: 1 });
  });

  it('管理端测试调用返回耗时与内容，不抛异常', async () => {
    fetchMock.mockResolvedValueOnce(jsonResponse({ choices: [{ message: { content: '连接正常' } }] }));
    const r = await consoleSvc.testModel('m1', '你好');
    expect(r).toMatchObject({ ok: true, content: '连接正常', model: 'm1' });
    expect(typeof r.ms).toBe('number');
  });
});
