import { Injectable } from '@nestjs/common';
import { BotConfigService } from './bot-config.service.js';
import { BotRegistryService } from './bot-registry.service.js';
import { type IncomingMessage } from './bot.interface.js';
import { PUSH_ERROR_CODES, PushError, type PushMessage, type SessionPushWebhook } from './bot-push-webhook.js';

/** LangBot 推送测试的固定文案（对齐 session_push.py 的 t('LangBot push test')）。 */
export const PUSH_TEST_TEXT = 'Aeolus 推送测试';

export interface PushDeliveryResult {
  reply: string;
}

/**
 * 会话推送投递（对齐 LangBot session_push 的 deliver）。
 *
 * 本项目没有主动发消息通道，因此把推送内容当作一条入站消息交给机器人管线，
 * 由处理器回复。公开入站端点与「测试」端点共用这一条真实链路，
 * 所以测试成功即代表真实投递链路可用。
 */
@Injectable()
export class BotPushDeliveryService {
  constructor(
    private readonly cfg: BotConfigService,
    private readonly registry: BotRegistryService,
  ) {}

  /** 把推送内容投递给目标人/群，返回处理器回复文本。 */
  async deliver(
    botId: string,
    hook: SessionPushWebhook,
    message: PushMessage,
  ): Promise<PushDeliveryResult> {
    const bot = this.cfg.getBot(botId);
    if (!bot) throw new PushError(PUSH_ERROR_CODES.BOT_DISABLED, 'Bot not found');
    if (!bot.enable) throw new PushError(PUSH_ERROR_CODES.BOT_DISABLED, 'Bot is disabled');
    const ref = this.cfg.credentialsRefOf(botId);
    if (!ref) throw new PushError(PUSH_ERROR_CODES.BOT_DISABLED, 'Bot has no credentials bound');

    const text = message.parts
      .map((p) => (p.type === 'at_all' ? '@all' : p.text || ''))
      .join('');
    const msg: IncomingMessage = {
      rawText: text,
      conversationId: hook.target_id,
      msgId: `push:${hook.uuid}:${Date.now()}`,
      senderNick: '',
      senderStaffId: hook.target_id,
      sessionWebhook: '',
      robotCode: '',
      msgtype: 'text',
      conversationType: hook.target_type === 'group' ? '2' : '1',
      senderId: hook.target_id,
      senderCorpId: '',
      rawEvent: { type: 'PushWebhook', adapter: 'push', data: { hook: hook.name, text } },
    };
    const reply = await this.registry.dispatch(msg, ref);
    return { reply: reply?.content || '' };
  }

  /** 组装一条固定测试消息（Plain 文本），走与真实投递相同的结构。 */
  testMessage(text: string = PUSH_TEST_TEXT): PushMessage {
    return { parts: [{ type: 'plain', text }], text };
  }
}
