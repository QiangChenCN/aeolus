import { SessionScopeMiddleware } from './bot-session-scope';
import { BotMessageContext } from './bot-pipeline';
import { IncomingMessage } from './bot.interface';

/**
 * 会话作用域（对齐 LangBot 的 conversation_scope / build_monitoring_session_id）。
 *
 * 群聊默认按成员独立；流水线配置显式设为 'group' 才整群共享。
 */
describe('会话作用域', () => {
  const cfgWith = (groupContext?: 'member' | 'group') => ({
    resolveTargetBot: () =>
      groupContext
        ? { id: 'b1', enable: true, pipeline_config: { ai: { runner: { 'group-context': groupContext } } } }
        : null,
    listBots: () => [
      { id: 'b1', enable: true, pipeline_config: { ai: { runner: { 'group-context': groupContext } } } },
    ],
    credentialsRefOf: () => 'ref-1',
  });

  const ctx = (conversationType = '2'): BotMessageContext => ({
    msg: {
      rawText: '你好',
      conversationId: 'cid-1',
      msgId: 'm1',
      senderNick: '',
      senderStaffId: 'u1',
      sessionWebhook: '',
      robotCode: '',
      msgtype: 'text',
      conversationType,
    } as IncomingMessage,
    ref: 'ref-1',
    metadata: {},
  });

  it('群聊默认按成员独立上下文', async () => {
    const mw = new SessionScopeMiddleware(cfgWith() as never);
    const c = ctx();
    await mw.handle(c, async () => {});
    expect(c.msg.sessionId).toBe('groupmember_5_cid-1_u1');
  });

  it('显式配置 group 时整群共享', async () => {
    const mw = new SessionScopeMiddleware(cfgWith('group') as never);
    const c = ctx();
    await mw.handle(c, async () => {});
    expect(c.msg.sessionId).toBe('group_cid-1');
  });

  it('私聊始终按人', async () => {
    const mw = new SessionScopeMiddleware(cfgWith('group') as never);
    const c = ctx('1');
    await mw.handle(c, async () => {});
    expect(c.msg.sessionId).toBe('person_u1');
  });

  it('成员 id 为空时退回 unknown', async () => {
    const mw = new SessionScopeMiddleware(cfgWith() as never);
    const c = ctx();
    c.msg.senderStaffId = '';
    c.msg.senderId = '';
    await mw.handle(c, async () => {});
    expect(c.msg.sessionId).toBe('groupmember_5_cid-1_unknown');
  });
});
