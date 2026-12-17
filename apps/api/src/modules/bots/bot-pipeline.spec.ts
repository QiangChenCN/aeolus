import { BotDiagnosticsService } from './bot-diagnostics.service';
import { BotMessageContext, BotMessagePipeline, DedupeMiddleware, ErrorBoundaryMiddleware, channelMatches } from './bot-pipeline';
import { IncomingMessage } from './bot.interface';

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
