import { SessionScopeMiddleware } from './bot-session-scope.js';
import { BotMessageContext } from './bot-pipeline.js';
import { IncomingMessage } from './bot.interface.js';

/**
 * 会话作用域（对齐 LangBot 的 conversation_scope / build_monitoring_session_id）。
 *
 * 群聊默认按成员独立；流水线配置显式设为 'group' 才整群共享。
 * pipeline 目标按独立流水线实体的实时配置算（改流水线无需重存机器人）。
 */
describe('会话作用域', () => {
  const binding = (overrides: Record<string, unknown> = {}) => ({
    id: 'r1', event_pattern: 'message.received', target_type: 'processor',
    target_uuid: 'p1', target_name: 'p', filters: [], priority: 0, enabled: true,
    order: 0, description: '', ...overrides,
  });

  const cfgWith = (groupContext?: 'member' | 'group', matched = !!groupContext) => {
    const def = {
      id: 'b1', enable: true,
      pipeline_config: { ai: { runner: { 'group-context': groupContext } } },
    };
    return {
      resolveTargetBot: () => (matched ? def : null),
      resolveTargetMatch: () => (matched ? { def, binding: binding() } : null),
      listBots: () => [def],
      credentialsRefOf: () => 'ref-1',
    };
  };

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

  it('pipeline 目标：会话/阶段/编排都取独立流水线的实时配置，并交给分发阶段复用', async () => {
    const def = {
      id: 'b1', enable: true,
      // bot 定义上是 group，但绑定的流水线是 member——应以流水线为准。
      pipeline_config: { ai: { runner: { 'group-context': 'group' } } },
    };
    const cfg = {
      resolveTargetMatch: () => ({
        def, binding: binding({ target_type: 'pipeline', target_uuid: 'pl-1' }),
      }),
      listBots: () => [def],
      credentialsRefOf: () => 'ref-1',
    };
    const liveConfig = {
      ai: { runner: { 'group-context': 'member' } },
      stages: [{ id: 'process', enabled: false }],
      processors: [{ id: 'probe-bot', enabled: true, order: 0 }],
    };
    const pipelines = { get: jest.fn(async (id: string) => id === 'pl-1' ? { id, config: liveConfig } : null) };
    const mw = new SessionScopeMiddleware(cfg as never, pipelines as never);
    const c = ctx();
    await mw.handle(c, async () => {});

    expect(pipelines.get).toHaveBeenCalledWith('pl-1');
    expect(c.msg.sessionId).toBe('groupmember_5_cid-1_u1');
    expect(c.stages?.process).toBe(false);
    expect(c.processors?.flags['probe-bot']).toBe(true);
    expect(c.pipelineMatch).toMatchObject({
      defId: 'b1', bindingId: 'r1', targetType: 'pipeline', targetUuid: 'pl-1',
    });
    expect(c.pipelineConfig?.ai?.runner?.['group-context']).toBe('member');
  });

  it('pipeline 目标：改流水线配置后下一次入站立即生效（无需重存机器人）', async () => {
    const def = { id: 'b1', enable: true, pipeline_config: {} };
    const cfg = {
      resolveTargetMatch: () => ({
        def, binding: binding({ target_type: 'pipeline', target_uuid: 'pl-1' }),
      }),
      listBots: () => [def],
      credentialsRefOf: () => 'ref-1',
    };
    let scope = 'group';
    const pipelines = { get: async () => ({ id: 'pl-1', config: { ai: { runner: { 'group-context': scope } } } }) };
    const mw = new SessionScopeMiddleware(cfg as never, pipelines as never);

    const first = ctx();
    await mw.handle(first, async () => {});
    expect(first.msg.sessionId).toBe('group_cid-1');

    scope = 'member';
    const second = ctx();
    await mw.handle(second, async () => {});
    expect(second.msg.sessionId).toBe('groupmember_5_cid-1_u1');
  });

  it('pipeline 目标查不到实体时：不写 pipelineMatch，落回 bot 定义配置', async () => {
    const def = {
      id: 'b1', enable: true,
      pipeline_config: { ai: { runner: { 'group-context': 'group' } } },
    };
    const cfg = {
      resolveTargetMatch: () => ({
        def, binding: binding({ target_type: 'pipeline', target_uuid: 'missing' }),
      }),
      listBots: () => [def],
      credentialsRefOf: () => 'ref-1',
    };
    const pipelines = { get: async () => null };
    const mw = new SessionScopeMiddleware(cfg as never, pipelines as never);
    const c = ctx();
    await mw.handle(c, async () => {});

    expect(c.msg.sessionId).toBe('group_cid-1');
    expect(c.pipelineMatch).toBeUndefined();
    expect(c.pipelineConfig).toBeUndefined();
  });
});
