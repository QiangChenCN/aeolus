import { BotPipelineRunsService } from './bot-pipeline-runs.service.js';

describe('流水线运行日志聚合', () => {
  const makeWorld = (opts: {
    traces?: Array<Record<string, unknown>>;
    messages?: Array<Record<string, unknown>>;
    tools?: Array<Record<string, unknown>>;
    errors?: Array<Record<string, unknown>>;
    llmCalls?: Array<Record<string, unknown>>;
  } = {}) => {
    const diag = { routeTracesForPipeline: jest.fn(() => opts.traces || []) };
    const monitor = {
      listMessages: jest.fn(async () => opts.messages || []),
      listErrors: jest.fn(async () => opts.errors || []),
      listLlmCalls: jest.fn(async () => opts.llmCalls || []),
    };
    const toolCalls = {
      list: jest.fn(async () => ({ records: opts.tools || [], total: (opts.tools || []).length })),
    };
    const svc = new BotPipelineRunsService(diag as never, monitor as never, toolCalls as never);
    return { svc, diag, monitor, toolCalls };
  };

  const trace = (overrides: Record<string, unknown> = {}) => ({
    botId: 'bot-a', status: 'matched', bindingId: 'r1',
    targetType: 'pipeline', targetUuid: 'pl-1', timestamp: 1700000000,
    details: { messageId: 'm1', sessionId: 's1' }, ...overrides,
  });

  it('按消息聚合命中/投递/失败与耗时', async () => {
    const w = makeWorld({
      messages: [{ id: 'm1', session_id: 's1', ts: 1700000000000, message_content: '你好', pipeline_id: 'pl-1' }],
      traces: [
        trace({ status: 'matched' }),
        trace({ status: 'delivered' }),
        trace({ status: 'failed', reason: '所选处理器不可用。' }),
      ],
      tools: [
        { message_id: 'm1', session_id: 's1', timestamp: '2023-11-14T22:13:20.000Z', duration: 120, status: 'success' },
        { message_id: 'm1', session_id: 's1', timestamp: '2023-11-14T22:13:21.000Z', duration: 80, status: 'success' },
      ],
    });
    const view = await w.svc.view('pl-1');

    expect(w.diag.routeTracesForPipeline).toHaveBeenCalledWith('pl-1');
    expect(w.monitor.listMessages).toHaveBeenCalledWith({ pipelineId: 'pl-1' });
    expect(w.toolCalls.list).toHaveBeenCalledWith({ pipelineId: 'pl-1', limit: 500 });
    expect(view.runs).toHaveLength(1);
    expect(view.runs[0]).toMatchObject({
      messageId: 'm1', text: '你好', hit: 1, delivered: 1, failure: 1,
      durationMs: 200, status: 'failed', reason: '所选处理器不可用。',
    });
    expect(view.overview).toMatchObject({ total: 1, success: 0, failed: 1, successRate: 0, avgDurationMs: 200 });
  });

  it('无失败时算成功率，并按时间倒序输出', async () => {
    const w = makeWorld({
      messages: [
        { id: 'm1', session_id: 's1', ts: 1000, message_content: '早', pipeline_id: 'pl-1' },
        { id: 'm2', session_id: 's2', ts: 2000, message_content: '晚', pipeline_id: 'pl-1' },
      ],
      traces: [trace({ status: 'matched', details: { messageId: 'm1' } })],
      tools: [],
    });
    const view = await w.svc.view('pl-1');
    expect(view.runs.map((r) => r.messageId)).toEqual(['m2', 'm1']);
    expect(view.overview.successRate).toBe(100);
  });

  it('错误记录也把对应消息标成失败', async () => {
    const w = makeWorld({
      messages: [{ id: 'm1', session_id: 's1', ts: 1000, message_content: 'x', pipeline_id: 'pl-1' }],
      errors: [{ id: 'e1', message_id: 'm1', session_id: 's1', ts: 1001, error_message: '处理异常' }],
    });
    const view = await w.svc.view('pl-1');
    expect(view.runs[0].status).toBe('failed');
    expect(view.runs[0].reason).toBe('处理异常');
    expect(view.errors).toHaveLength(1);
  });

  it('没有数据时返回全零总览', async () => {
    const view = await makeWorld().svc.view('pl-1');
    expect(view.overview).toEqual({ total: 0, success: 0, failed: 0, successRate: 0, avgDurationMs: 0 });
    expect(view.runs).toEqual([]);
  });
});
