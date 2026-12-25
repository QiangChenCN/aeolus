import { SessionAdmissionMiddleware, SESSION_BUSY_TEXT } from './bot-session-admission.js';
import { BotRunService } from './bot-run.service.js';
import { BotDiagnosticsService } from './bot-diagnostics.service.js';
import { BotMessageContext } from './bot-pipeline.js';
import { IncomingMessage } from './bot.interface.js';

/**
 * 会话准入（对齐 LangBot 的 SessionAdmission / SessionBusy）。
 *
 * 同一会话已有任务在跑时，后到的消息不进业务处理，直接回「会话忙」。
 */
describe('会话准入', () => {
  let runs: BotRunService;
  let diag: BotDiagnosticsService;
  let mw: SessionAdmissionMiddleware;

  const ctx = (): BotMessageContext => ({
    msg: {
      rawText: '查询',
      conversationId: 'cid-1',
      msgId: 'm1',
      senderNick: '张三',
      senderStaffId: 'u1',
      sessionWebhook: '',
      robotCode: '',
      msgtype: 'text',
      conversationType: '2',
    } as IncomingMessage,
    ref: 'ref-1',
    metadata: {},
  });

  beforeEach(() => {
    runs = new BotRunService({ isEnabled: false, query: async () => [] } as never);
    diag = new BotDiagnosticsService();
    mw = new SessionAdmissionMiddleware(runs, diag);
  });

  it('空闲时放行并登记执行', async () => {
    const c = ctx();
    let called = false;
    await mw.handle(c, async () => { called = true; });
    expect(called).toBe(true);
    // 处理结束后会话已释放
    expect(await runs.isBusy('group_cid-1')).toBe(false);
  });

  it('会话忙时不进业务处理，直接回忙提示', async () => {
    await runs.begin({ runId: 'other', sessionId: 'group_cid-1' });
    const c = ctx();
    let called = false;
    await mw.handle(c, async () => { called = true; });
    expect(called).toBe(false);
    expect(c.reply).toEqual({ kind: 'text', content: SESSION_BUSY_TEXT, state: 'error' });
  });

  it('忙提示文案逐字对齐 LangBot 中文', () => {
    expect(SESSION_BUSY_TEXT).toBe('会话正在执行任务，本条消息未处理。请等任务完成后重试。');
  });

  it('忙时留一条可查的日志', async () => {
    await runs.begin({ runId: 'other', sessionId: 'group_cid-1' });
    await mw.handle(ctx(), async () => {});
    const events = diag.list(10);
    expect(events.some((e) => e.kind === 'busy')).toBe(true);
  });

  it('业务处理抛错时登记为失败并释放会话', async () => {
    const c = ctx();
    await expect(mw.handle(c, async () => { throw new Error('boom'); })).rejects.toThrow('boom');
    expect(await runs.isBusy('group_cid-1')).toBe(false);
  });
});
