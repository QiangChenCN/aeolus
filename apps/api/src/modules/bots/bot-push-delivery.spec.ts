import { BotPushDeliveryService, PUSH_TEST_TEXT } from './bot-push-delivery.service.js';
import { PushError } from './bot-push-webhook.js';

/** 会话推送投递：对齐 LangBot session_push 的 deliver，测试端点与真实投递共用此链路。 */
describe('BotPushDeliveryService 推送投递', () => {
  const hook = {
    uuid: 'hook-1', name: '测试推送', target_type: 'person' as const,
    target_id: 'u1001', token: 't', keywords: [], enabled: true,
    created_at: 0, updated_at: 0,
  };
  let cfg: Record<string, jest.Mock>;
  let registry: { dispatch: jest.Mock };
  let svc: BotPushDeliveryService;

  beforeEach(() => {
    cfg = {
      getBot: jest.fn().mockReturnValue({ botId: 'bot-1', enable: true }),
      credentialsRefOf: jest.fn().mockReturnValue('ref-1'),
    };
    registry = { dispatch: jest.fn().mockResolvedValue({ content: '回复内容' }) };
    svc = new BotPushDeliveryService(cfg as never, registry as never);
  });

  it('testMessage 使用固定测试文案（对齐 LangBot push test）', () => {
    const msg = svc.testMessage();
    expect(msg.text).toBe(PUSH_TEST_TEXT);
    expect(msg.parts).toEqual([{ type: 'plain', text: PUSH_TEST_TEXT }]);
    expect(svc.testMessage('自定义').text).toBe('自定义');
  });

  it('deliver 把推送内容作为入站消息交给管线，返回处理器回复', async () => {
    const result = await svc.deliver('bot-1', hook, svc.testMessage());
    expect(registry.dispatch).toHaveBeenCalledTimes(1);
    const msg = registry.dispatch.mock.calls[0][0];
    expect(msg.conversationId).toBe('u1001');
    expect(msg.rawText).toBe(PUSH_TEST_TEXT);
    expect(msg.conversationType).toBe('1');
    expect(result.reply).toBe('回复内容');
  });

  it('群目标映射 conversationType=2', async () => {
    await svc.deliver('bot-1', { ...hook, target_type: 'group' }, svc.testMessage());
    expect(registry.dispatch.mock.calls[0][0].conversationType).toBe('2');
  });

  it('bot 不存在/停用/无凭据时拒绝投递', async () => {
    cfg.getBot.mockReturnValueOnce(null);
    await expect(svc.deliver('bot-1', hook, svc.testMessage())).rejects.toThrow(PushError);

    cfg.getBot.mockReturnValueOnce({ botId: 'bot-1', enable: false });
    await expect(svc.deliver('bot-1', hook, svc.testMessage())).rejects.toThrow('Bot is disabled');

    cfg.credentialsRefOf.mockReturnValueOnce(undefined);
    await expect(svc.deliver('bot-1', hook, svc.testMessage())).rejects.toThrow('no credentials');
    expect(registry.dispatch).not.toHaveBeenCalled();
  });
});
