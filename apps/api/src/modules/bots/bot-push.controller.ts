import { Body, Controller, Param, Post } from '@nestjs/common';
import { RequirePerm } from '../../common/decorators/require-perm.decorator.js';
import { BotConfigService } from './bot-config.service.js';
import { BotDiagnosticsService } from './bot-diagnostics.service.js';
import { BotPushDeliveryService } from './bot-push-delivery.service.js';
import {
  PUSH_ERROR_CODES, PushAdmission, PushError, TOKEN_PATTERN, checkSignature,
  convertPushMessage,
} from './bot-push-webhook.js';

/**
 * 会话推送 webhook 的公开入站端点（对齐 LangBot 的 PushIngress）。
 *
 * 外部系统往 /open-apis/bot/v2/hook/{token} POST 一条消息，机器人把它投递到
 * 指定的人或群。这个端点不要求站点令牌：安全靠 token + 可选签名 + 限流。
 *
 * 与上游的差别：LangBot 的投递是「主动向会话发消息」，本项目没有主动发送通道
 * （网关只处理入站消息），因此投递环节把推送内容当作一条入站消息交给机器人处理，
 * 由处理器回复。
 */
@Controller('open-apis/bot/v2/hook')
export class BotPushIngressController {
  /** 限流准入（进程内，与 LangBot 一致：60 秒 100 次 / 1 秒 5 次）。 */
  private readonly admission = new PushAdmission();

  constructor(
    private readonly cfg: BotConfigService,
    private readonly diag: BotDiagnosticsService,
    private readonly delivery: BotPushDeliveryService,
  ) {}

  /** 入站推送：校验 token → 限流 → 校验签名 → 关键词过滤 → 投递。 */
  @RequirePerm('public')
  @Post(':token')
  async push(@Param('token') token: string, @Body() body: unknown) {
    try {
      if (!TOKEN_PATTERN.test(token)) {
        throw new PushError(PUSH_ERROR_CODES.INVALID_TOKEN, 'Invalid or disabled token');
      }
      const found = this.cfg.findPushWebhookByToken(token);
      if (!found || !found.hook.enabled) {
        throw new PushError(PUSH_ERROR_CODES.INVALID_TOKEN, 'Invalid or disabled token');
      }
      this.admission.admit(token);

      const payload = this.readBody(body);
      const hook = found.hook;
      if (hook.secret) checkSignature(payload, hook.secret);

      const message = convertPushMessage(payload);
      if (hook.keywords.length && !hook.keywords.some((word) => message.text.includes(word))) {
        this.cfg.recordPushAttempt(found.botId, hook.uuid, 'Keyword not found');
        throw new PushError(PUSH_ERROR_CODES.KEYWORD_NOT_FOUND, 'Keyword not found');
      }

      const result = await this.delivery.deliver(found.botId, hook, message);
      const reply = result.reply;
      this.cfg.recordPushAttempt(found.botId, hook.uuid, '');
      this.diag.record('message_in', `推送 webhook 投递 ${hook.name}`, {
        channel: 'push',
        ref: hook.target_id,
        botId: found.botId,
        sessionId: hook.session_id || hook.target_id,
        detail: { text: message.text.slice(0, 120) },
      });
      return { code: 0, msg: 'success', data: { delivered: true, reply: reply || '' } };
    } catch (e) {
      if (e instanceof PushError) {
        return { code: e.code, msg: e.message, data: {} };
      }
      this.diag.record('error', `推送 webhook 投递异常: ${(e as Error).message}`);
      return { code: PUSH_ERROR_CODES.BOT_DISABLED, msg: 'Delivery unavailable', data: {} };
    }
  }

  /** 请求体必须是 JSON 对象，且不超过 1 MiB（对齐 LangBot 的限制）。 */
  private readBody(body: unknown): Record<string, unknown> {
    if (!body || typeof body !== 'object' || Array.isArray(body)) {
      throw new PushError(PUSH_ERROR_CODES.INVALID_BODY, 'Expected JSON object');
    }
    const size = Buffer.byteLength(JSON.stringify(body), 'utf8');
    if (size > 1024 * 1024) {
      throw new PushError(PUSH_ERROR_CODES.INVALID_BODY, 'Request exceeds 1 MiB');
    }
    return body as Record<string, unknown>;
  }
}
