import { WecomBotGateway } from './wecom-bot.gateway.js';

/**
 * 企微长连接网关的入站接线。
 *
 * 关注点：图片/图文混排等消息类型也必须被订阅并进业务处理
 * （此前只订阅 message.text，图片消息完全无响应），
 * 且媒体解密钩子要传给媒体服务。
 */
describe('企微长连接网关', () => {
  type Handler = (frame: unknown) => void;

  function makeGateway(overrides: {
    dispatch?: (msg: any, ref: string) => Promise<any>;
    enrich?: (msg: any, options?: any) => Promise<void>;
  } = {}) {
    const handlers = new Map<string, Handler>();
    const client = {
      on: (event: string, fn: Handler) => { handlers.set(event, fn); },
      connect: () => undefined,
      disconnect: () => undefined,
      isConnected: true,
      reply: jest.fn(async () => undefined),
    };
    const clientProvider = {
      getClient: () => client,
      availableRefs: () => ['ding'],
      getClientId: () => 'k',
      invalidate: () => undefined,
      invalidateRef: () => undefined,
    };
    const cfg = {
      isBotEnabled: () => true,
      getGroup: () => ({ label: '小助手' }),
    };
    const registry = {
      activeRefs: () => ['ding'],
      timeoutForRef: () => 5,
      dispatch: overrides.dispatch ?? (async () => ({ kind: 'text', content: 'ok' })),
    };
    const media = {
      enrich: overrides.enrich ?? (async () => undefined),
    };
    const gw = new WecomBotGateway(clientProvider as never, cfg as never, registry as never, media as never);
    return { gw, handlers, client };
  }

  it('订阅文本与媒体消息类型', async () => {
    const { gw, handlers } = makeGateway();
    gw.onModuleInit();
    const events = [...handlers.keys()];
    for (const e of ['message.text', 'message.image', 'message.mixed', 'message.file', 'message.voice']) {
      expect(events).toContain(e);
    }
  });

  it('图片消息进业务处理，且带媒体解密钩子', async () => {
    let dispatched: any = null;
    let enrichOptions: any = null;
    const { gw, handlers } = makeGateway({
      dispatch: async (msg) => { dispatched = msg; return { kind: 'text', content: 'ok' }; },
      enrich: async (msg, options) => { enrichOptions = options; },
    });
    gw.onModuleInit();
    handlers.get('message.image')!({
      headers: { req_id: 'r1' },
      body: {
        msgid: 'm1', aibotid: 'bot-1', chattype: 'group', chatid: 'g1',
        from: { userid: 'u1' }, msgtype: 'image',
        image: { url: 'https://example.com/i', aeskey: 'k1' },
      },
    });
    await new Promise((r) => setTimeout(r, 0));
    expect(dispatched).not.toBeNull();
    expect(dispatched.elements.some((e: any) => e.type === 'Image' && e.aesKey === 'k1')).toBe(true);
    // 媒体服务拿到解密钩子（企微媒体是加密下载的）。
    expect(typeof enrichOptions?.decrypt).toBe('function');
  });

  it('群聊里 @机器人 的文本被剥离后进业务处理', async () => {
    let dispatched: any = null;
    const { gw, handlers } = makeGateway({
      dispatch: async (msg) => { dispatched = msg; return { kind: 'text', content: 'ok' }; },
    });
    gw.onModuleInit();
    handlers.get('message.text')!({
      headers: { req_id: 'r2' },
      body: {
        msgid: 'm2', aibotid: 'bot-1', chattype: 'group', chatid: 'g1',
        from: { userid: 'u1' }, msgtype: 'text', text: { content: '@小助手 查询运力' },
      },
    });
    await new Promise((r) => setTimeout(r, 0));
    expect(dispatched.rawText).toBe('查询运力');
  });
});
