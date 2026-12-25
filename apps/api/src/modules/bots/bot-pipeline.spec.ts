import { BotDiagnosticsService } from './bot-diagnostics.service.js';
import { BotMessageContext, BotMessagePipeline, DedupeMiddleware, ErrorBoundaryMiddleware, channelMatches } from './bot-pipeline.js';
import { IncomingMessage } from './bot.interface.js';

const msg: IncomingMessage = {
  rawText: '运力达成', conversationId: 'c', msgId: 'm1', senderNick: 'n',
  senderStaffId: 's', sessionWebhook: '', robotCode: 'r', msgtype: 'text',
};

function ctx(): BotMessageContext {
  return { msg: { ...msg }, ref: 'ding', metadata: {} };
}

describe('BotMessagePipeline', () => {
  it('按顺序执行中间件并可回写回复', async () => {
    const calls: string[] = [];
    const pipeline = new BotMessagePipeline([
      {
        name: 'outer',
        handle: async (c, next) => { calls.push('outer-in'); await next(); calls.push('outer-out'); },
      },
      {
        name: 'reply',
        handle: async (c, next) => { calls.push('reply'); c.reply = { kind: 'text', content: 'ok' }; await next(); },
      },
    ]);
    const reply = await pipeline.run(ctx());
    expect(calls).toEqual(['outer-in', 'reply', 'outer-out']);
    expect(reply && reply.content).toBe('ok');
  });

  it('中间件不调用 next() 时短路', async () => {
    const spy = jest.fn();
    const pipeline = new BotMessagePipeline([
      { name: 'block', handle: async () => undefined },
      { name: 'never', handle: async (_c, next) => { spy(); await next(); } },
    ]);
    await pipeline.run(ctx());
    expect(spy).not.toHaveBeenCalled();
  });

  it('一条消息只定稿一次分类，后写覆盖前写（plugin → ai）', async () => {
    const diag = new BotDiagnosticsService();
    const pipeline = new BotMessagePipeline([
      { name: 'dispatch', handle: async (c, next) => {
        c.metadata.routeRoute = { botId: 'bot-1', bindingId: 'r1', category: 'plugin' };
        await next();
      } },
      { name: 'llm', handle: async (c, next) => {
        await next();
        const r = c.metadata.routeRoute as { category: string };
        r.category = 'ai';
      } },
    ], diag);
    await pipeline.run(ctx());
    expect(diag.routeCountsFor('bot-1')).toEqual({
      r1: { ai: 1, command: 0, plugin: 0, policy: 0 },
    });
  });

  it('无分类标记时不计数', async () => {
    const diag = new BotDiagnosticsService();
    const pipeline = new BotMessagePipeline([
      { name: 'noop', handle: async (_c, next) => { await next(); } },
    ], diag);
    await pipeline.run(ctx());
    expect(diag.routeCountsFor('bot-1')).toEqual({});
  });
});

describe('DedupeMiddleware', () => {
  it('同一 ref + msgId 在窗口内只处理一次', async () => {
    const diag = new BotDiagnosticsService();
    const next = jest.fn();
    const mw = new DedupeMiddleware(diag);
    await mw.handle(ctx(), next);
    await mw.handle(ctx(), next);
    expect(next).toHaveBeenCalledTimes(1);
    expect(diag.snapshot().stats.duplicates).toBe(1);
  });

  it('无 msgId 时不误过滤', async () => {
    const mw = new DedupeMiddleware(new BotDiagnosticsService());
    const next = jest.fn();
    const c = ctx();
    c.msg.msgId = '';
    await mw.handle(c, next);
    await mw.handle(c, next);
    expect(next).toHaveBeenCalledTimes(2);
  });
});

describe('ErrorBoundaryMiddleware', () => {
  it('异常被隔离并记录，不冒泡到网关', async () => {
    const diag = new BotDiagnosticsService();
    const mw = new ErrorBoundaryMiddleware(diag);
    await expect(mw.handle(ctx(), async () => { throw new Error('boom'); })).resolves.toBeUndefined();
    expect(diag.list().some((e) => e.kind === 'error' && e.message.includes('boom'))).toBe(true);
  });
});

describe('channelMatches', () => {
  it('老数据空类型视为钉钉，跨渠道返回 false', () => {
    const bot = { type: 'dingtalk' } as any;
    expect(channelMatches(bot, 'legacy', { getGroup: () => ({ type: undefined }) } as any)).toBe(true);
    expect(channelMatches(bot, 'wc', { getGroup: () => ({ type: 'wecom' }) } as any)).toBe(false);
    expect(channelMatches(bot, 'missing', { getGroup: () => null } as any)).toBe(true);
  });
});
