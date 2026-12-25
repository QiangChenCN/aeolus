import { Injectable, Logger, OnModuleInit, OnModuleDestroy } from '@nestjs/common';
import { DWClient, TOPIC_ROBOT, TOPIC_CARD, EventAck, DWClientDownStream } from 'dingtalk-stream';
import { BotRegistryService } from '../bot-registry.service.js';
import { BotReply, IncomingMessage, MessageElement } from '../bot.interface.js';
import { BotConfigService } from '../bot-config.service.js';
import { DingtalkClientProvider } from '../dingtalk-client.provider.js';
import { AiCardContext, DingtalkAiCardService, resolveRobotCode } from './dingtalk-card.service.js';
import { BotMediaService } from '../bot-media.service.js';
import { buildDingtalkElements, RobotMessageShape } from './dingtalk-elements.js';
import { cardCallbackToFeedback } from './dingtalk-feedback.js';
import { BotFeedbackService } from '../bot-feedback.service.js';
import { BotDiagnosticsService } from '../bot-diagnostics.service.js';
import {
  ChannelConnection, ChannelGateway, GatewayReloadResult,
  ProactiveSendParams, ProactiveSendResult,
} from '../channel.interface.js';

/** 钉钉机器人回调下行的字段（仅取回复所需）。 */

/**
 * DingTalk Stream 多连接网关：基于官方 `dingtalk-stream` v2 SDK 的 `DWClient` 长连接收消息。
 *
 * 每个「已配置且被启用 bot 引用」的凭据分组（credentialsRef）各自建立一条独立的 Stream
 * 长连接；入站消息携带其来源分组 `ref`，`registry.dispatch(msg, ref)` 只路由给绑定该分组的
 * bot。回复所需的卡片 token 取自对应分组的 client（见 DingtalkAiCardService）。
 *
 * 回复路径（用户选定 B：AI 互动卡片打字效果）：
 *  - 收到消息后先建「查询中」AI 卡片（加载态），再统一查询一次，最后把结果流式打字推入卡片
 *    并 PUT 改标题为「查询结果」；查询超时/异常也保证卡片离开「查询中」态。
 *  - AI 卡片任一步失败 → 降级走 sessionWebhook 发 markdown（Stream 原生，不依赖 dws）。
 *  - 卡片流式协议由 `DingtalkAiCardService` 直连钉钉 OpenAPI 复刻（Node SDK 无高层卡片助手）。
 *
 * 接收：registerCallbackListener(TOPIC_ROBOT) + registerAllEventListener(SUCCESS ack)。
 */
@Injectable()
export class DingtalkStreamGateway implements OnModuleInit, OnModuleDestroy, ChannelGateway {
  readonly channel = 'dingtalk';
  private readonly logger = new Logger(DingtalkStreamGateway.name);
  /** 凭据分组 ref → 该分组专属的 Stream 长连接 client。 */
  private readonly clients = new Map<string, DWClient>();

  constructor(
    private readonly clientProvider: DingtalkClientProvider,
    private readonly cfg: BotConfigService,
    private readonly registry: BotRegistryService,
    private readonly card: DingtalkAiCardService,
    private readonly media: BotMediaService,
    private readonly feedback: BotFeedbackService,
    private readonly diag: BotDiagnosticsService,
  ) {}

  onModuleInit(): void {
    if (!this.cfg.isBotEnabled()) {
      this.logger.warn('钉钉机器人已禁用（botEnabled=false），Stream 网关不启动');
      return;
    }
    this.connectAll();
  }

  /** 应建连的分组：凭据可用（已启用且凭据完整）且被启用 bot 引用。 */
  private refsToConnect(): string[] {
    const avail = new Set(this.clientProvider.availableRefs());
    const used = this.registry.activeRefs();
    return used.filter((r) => avail.has(r));
  }

  private connectRef(ref: string): void {
    const client = this.clientProvider.getClient(ref);
    if (!client) {
      this.logger.warn(`凭据分组 ${ref} 缺少凭据，跳过建连`);
      return;
    }
    this.clients.set(ref, client);
    client.registerCallbackListener(TOPIC_ROBOT, (res: DWClientDownStream) => {
      void this.handle(res, ref);
    });
    // 卡片回调：互动卡片上的按钮（赞/踩等）通过这个主题回流，
    // 转换成用户反馈落库（对齐 LangBot 的 card_callback_to_feedback）。
    client.registerCallbackListener(TOPIC_CARD, (res: DWClientDownStream) => {
      void this.handleCardCallback(res, ref);
    });
    client.registerAllEventListener(() => ({ status: EventAck.SUCCESS }));
    client
      .connect()
      .catch((e) => this.logger.error(`Stream 连接失败 ref=${ref}: ${(e as Error).message}`));
    this.logger.log(`DingTalk Stream 网关已启动 ref=${ref}`);
  }

  private connectAll(): void {
    for (const ref of this.refsToConnect()) this.connectRef(ref);
    this.logger.log(`DingTalk Stream 网关共建立 ${this.clients.size} 个连接`);
  }

  /** 热重载：凭据内容变化后全量断连重建（保留历史语义）。 */
  async reload(): Promise<GatewayReloadResult> {
    if (!this.cfg.isBotEnabled()) {
      this.detachAll();
      return { ok: true, started: false, detail: '机器人已禁用，网关未启动' };
    }
    this.clientProvider.invalidate();
    this.detachAll();
    this.connectAll();
    const n = this.clients.size;
    return {
      ok: true,
      started: n > 0,
      detail: n > 0 ? `已重连 ${n} 个连接` : '无可用凭据或未被引用，网关未启动',
    };
  }

  /**
   * 增量同步：实例启停 / 凭据绑定变化时调用。
   * 凭据内容未变，client 缓存可直接复用——只断开不再引用的 ref、新建新增的 ref。
   */
  async sync(desiredRefs: string[]): Promise<GatewayReloadResult> {
    if (!this.cfg.isBotEnabled()) {
      this.detachAll();
      return { ok: true, started: false, detail: '机器人已禁用，网关未启动' };
    }
    const avail = new Set(this.clientProvider.availableRefs());
    const desired = new Set(desiredRefs.filter((r) => avail.has(r)));
    let removed = 0;
    for (const ref of [...this.clients.keys()]) {
      if (!desired.has(ref)) {
        this.detachRef(ref);
        removed++;
      }
    }
    let added = 0;
    for (const ref of desired) {
      if (!this.clients.has(ref)) {
        this.connectRef(ref);
        added++;
      }
    }
    const n = this.clients.size;
    return {
      ok: true,
      started: n > 0,
      detail: added || removed
        ? `增量同步：新建 ${added}，断开 ${removed}，当前 ${n} 个连接`
        : `连接无变化（${n} 个）`,
    };
  }

  private detachRef(ref: string): void {
    const client = this.clients.get(ref);
    if (!client) return;
    try {
      client.disconnect();
    } catch {
      /* ignore */
    }
    this.clients.delete(ref);
    // 必须同时失效 provider 缓存：SDK client 断开后不可复用，否则再次启用会拿到死连接。
    this.clientProvider.invalidateRef(ref);
  }

  private detachAll(): void {
    for (const ref of [...this.clients.keys()]) this.detachRef(ref);
  }

  /** 当前是否至少有一条「真实建立」的连接（供状态查询）。
   *  必须以 SDK 的 client.connected 为准，不能用 clients.has(ref)——
   *  后者在 connect() 异步完成前就为 true，会制造「显示已连接但实际没连上」的假象。 */
  isConnected(): boolean {
    return Array.from(this.clients.values()).some((c) => c.connected);
  }

  /** 连接明细（前端展示每个凭据分组的连接状态）。
   *  - connected：以 SDK 真实连接态 client.connected 为准（WebSocket open 后才为 true）。
   *  - missingCredential：该 ref 被启用的 bot 引用，但凭据分组不存在/未启用/缺 secret，
   *    导致根本不会建连——这是「设置看着正常却无响应」的典型成因，显式标红。 */
  listConnections(): ChannelConnection[] {
    const active = new Set(this.registry.activeRefs());
    const avail = new Set(this.clientProvider.availableRefs());
    const refs = new Set<string>([...active, ...avail]);
    return [...refs].map((ref) => {
      const client = this.clients.get(ref);
      return {
        ref,
        clientId: this.clientProvider.getClientId(ref),
        connected: client?.connected ?? false,
        missingCredential: active.has(ref) && !avail.has(ref),
      };
    });
  }

  onModuleDestroy(): void {
    this.detachAll();
  }

/**
 * 把钉钉回调负载还原成消息组件链（对齐 LangBot 的 MessageChain）。
 *
 * 实现见 buildDingtalkElements（纯函数，便于单测）。
 */
private toElements(data: RobotMessageShape): MessageElement[] {
    return buildDingtalkElements(data);
  }

  private toIncoming(data: RobotMessageShape, messageId: string): IncomingMessage {
    const elements = this.toElements(data);
    return {
      rawText: data.text?.content ?? '',
      elements,
      conversationId: data.conversationId ?? '',
      msgId: data.msgId ?? messageId,
      senderNick: data.senderNick ?? '',
      senderStaffId: data.senderStaffId ?? '',
      sessionWebhook: data.sessionWebhook ?? '',
      robotCode: data.robotCode ?? '',
      msgtype: data.msgtype ?? 'text',
      conversationType: data.conversationType ?? '2',
      senderId: data.senderId ?? '',
      senderCorpId: data.senderCorpId ?? '',
      // 平台事件调试：保留适配器收到的原始负载（诊断层按字节上限裁剪）。
      rawEvent: { type: 'MessageReceived', adapter: 'dingtalk', data: data as unknown as Record<string, unknown> },
    };
  }

  private toCardContext(data: RobotMessageShape, messageId: string, ref: string): AiCardContext {
    const group = this.clientProvider.getGroup(ref);
    return {
      conversationId: data.conversationId ?? '',
      conversationType: data.conversationType ?? '2',
      senderId: data.senderId ?? '',
      // 单聊卡片投放的场域 ID 用 staff id（见 DingtalkAiCardService.create）。
      senderStaffId: data.senderStaffId ?? '',
      senderCorpId: data.senderCorpId ?? '',
      msgId: data.msgId ?? messageId,
      // robotCode：入站自带 > 配置的 robot_code > AppKey（扫码一键创建拿不到 robot_code）
      robotCode: resolveRobotCode(data.robotCode, group?.extra, group?.clientId),
    };
  }

  private async handle(res: DWClientDownStream, ref: string): Promise<void> {
    const messageId = res.headers?.messageId ?? '';
    try {
      const data = JSON.parse(res.data) as RobotMessageShape;
      // 排障信息走 debug 级：入站负载的完整结构也能在「平台事件调试」面板里看，
      // 不必每条消息都打一条 warn 日志。
      this.logger.debug(
        '[card-debug] robotCode=%s convType=%s convId=%s keys=%s',
        data.robotCode,
        data.conversationType,
        data.conversationId,
        Object.keys(data).join(','),
      );
      const msg = this.toIncoming(data, messageId);
      // 附件落库：把图片/语音/文件存进对象存储并回填对象键，日志与会话监控才能渲染真实附件。
      // 失败只降级（保留平台直链），不阻断本次问答。
      await this.media.enrich(msg);
      const ctx = this.toCardContext(data, messageId, ref);
      await this.replyWithCard(msg, ctx, ref);
    } catch (e) {
      this.logger.error('处理入站消息异常: ' + (e as Error).message);
    } finally {
      if (messageId) {
        try {
          this.clients.get(ref)?.socketCallBackResponse(messageId, { status: 'SUCCESS' });
        } catch {
          /* ignore */
        }
      }
    }
  }

  /**
   * 卡片回调 → 用户反馈。
   *
   * 互动卡片上的按钮回调经 TOPIC_CARD 主题回流；识别不出反馈动作的回调
   * 直接忽略（不落库），避免把卡片的其他交互当成反馈。
   */
  private async handleCardCallback(res: DWClientDownStream, ref: string): Promise<void> {
    const messageId = res.headers?.messageId ?? '';
    try {
      const raw = JSON.parse(res.data) as unknown;
      const fb = cardCallbackToFeedback(raw);
      if (!fb) return;
      await this.feedback.record({
        feedbackId: fb.feedbackId,
        feedbackType: fb.feedbackType,
        feedbackContent: fb.feedbackContent,
        inaccurateReasons: fb.inaccurateReasons,
        userId: fb.userId,
        sessionId: fb.sessionId,
        messageId: fb.messageId,
        streamId: fb.streamId,
        platform: 'dingtalk',
      });
      const label = fb.feedbackType === 1 ? '赞' : fb.feedbackType === 2 ? '踩' : '取消';
      this.diag.record('feedback', `收到用户反馈：${label}`, {
        channel: ref,
        ref,
        sessionId: fb.sessionId || '',
        detail: { feedbackId: fb.feedbackId, feedbackType: fb.feedbackType },
      });
    } catch (e) {
      this.logger.warn('处理卡片回调异常: ' + (e as Error).message);
    } finally {
      if (messageId) {
        try {
          this.clients.get(ref)?.socketCallBackResponse(messageId, { status: 'SUCCESS' });
        } catch {
          /* ignore */
        }
      }
    }
  }

  /** AI 卡片主路径（内置 markdown AI 卡片）：建加载卡 → 查询 → 打字 → 终态；
   * 任何卡片步骤失败降级 webhook markdown。原生打字光标由钉钉 AI 卡片模板提供。 */
  private async replyWithCard(msg: IncomingMessage, ctx: AiCardContext, ref: string): Promise<void> {
    const client = this.clients.get(ref);
    if (!client) {
      this.logger.warn(`ref ${ref} 无可用连接，跳过消息`);
      this.recordDelivery(false, 'no-connection', `凭据分组 ${ref} 没有可用连接`, msg, ref);
      return;
    }
    let card: { outTrackId: string; cardInstanceId: string } | null = null;
    try {
      card = await this.card.create(ctx, client, '查询中', '🔎 查询中… 请稍候…');
    } catch (e) {
      this.logger.warn('AI 卡片创建失败，降级 webhook markdown: ' + (e as Error).message);
      const r = await this.queryWithTimeout(msg, ref);
      const ok = r ? await this.sendReply(msg.sessionWebhook, r, client) : false;
      this.recordDelivery(ok, 'webhook-fallback', (e as Error).message, msg, ref);
      return;
    }

    const reply = await this.queryWithTimeout(msg, ref);
    this.logger.debug(`[card-debug] reply state=${reply?.state} title=${this.pickTitle(reply)} content=${(reply?.content ?? 'NULL').replace(/\n/g, ' ').slice(0, 160)}`);
    try {
      const content = reply?.content ?? '（无返回）';
      const title = this.pickTitle(reply);
      if (this.registry.typingEnabledForRef(ref)) {
        await this.card.streamTyping(card.cardInstanceId, client, content, { isError: reply?.state === 'error' });
        await this.card.finish(card.cardInstanceId, client, title, content);
      } else {
        await this.card.finish(card.cardInstanceId, client, title, content);
      }
      this.recordDelivery(true, 'card', '', msg, ref);
    } catch (e) {
      this.logger.error('AI 卡片终态失败，降级 webhook: ' + (e as Error).message);
      const ok = reply ? await this.sendReply(msg.sessionWebhook, reply, client) : false;
      this.recordDelivery(ok, 'card-then-webhook', (e as Error).message, msg, ref);
    }
  }

  /**
   * 记录回复的投递结果。
   *
   * 「回复已生成」和「用户已收到」是两件事：卡片投放失败、webhook 降级也失败时，
   * 会话监控里仍然能看到那条回复，但用户手里什么都没有。
   * 这里把投递结果单独记一条，监控与日志页能一眼看出差别。
   */
  private recordDelivery(
    ok: boolean,
    stage: string,
    error: string,
    msg: IncomingMessage,
    ref: string,
  ): void {
    this.diag.record('deliver', ok ? '回复已投递' : `回复未投递：${error || stage}`, {
      channel: 'dingtalk',
      ref,
      sessionId: msg.sessionId || msg.conversationId,
      level: ok ? 'info' : 'error',
      detail: { stage, ok, error: error || '' },
    });
  }

  /** 统一查询一次，超时返回「查询超时」终态回复（绝不无限停在「查询中」）。 */
  private async queryWithTimeout(msg: IncomingMessage, ref: string): Promise<BotReply> {
    const timeoutSec = this.registry.timeoutForRef(ref);
    let reply: BotReply | void;
    try {
      reply = await Promise.race([
        this.registry.dispatch(msg, ref),
        new Promise<BotReply>((_, reject) =>
          setTimeout(() => reject(new Error('timeout')), timeoutSec * 1000),
        ),
      ]);
    } catch {
      return {
        kind: 'markdown',
        content:
          `⏳ 查询超时（超过 ${timeoutSec} 秒）。\n` +
          '可能是风神接口响应慢或登录态失效，请稍后重试。',
        title: '查询超时',
        state: 'timeout',
      };
    }
    return (
      reply ?? { kind: 'markdown', content: '（无返回）', title: '查询结果', state: 'ok' }
    );
  }

  private pickTitle(r?: BotReply): string {
    if (!r) return '查询结果';
    if (r.title) return r.title;
    if (r.state === 'timeout') return '查询超时';
    if (r.state === 'error') return '查询失败';
    return '查询结果';
  }

  /**
   * Stream 原生回复（降级通道，走 sessionWebhook，使用对应凭据的 token）。
   *
   * 返回投递结果：降级通道失败必须让人看见——
   * 以前这里既不检查 HTTP 状态、webhook 缺失时也直接 return，
   * 结果就是「回复已生成、会话监控里有，钉钉却什么都没收到」。
   */
  private async sendReply(webhook: string, reply: BotReply, client: DWClient): Promise<boolean> {
    if (!webhook) {
      this.logger.warn('降级回复失败：入站消息没有 sessionWebhook，无法投递');
      return false;
    }
    if (!client) {
      this.logger.warn('降级回复失败：凭据分组没有可用的 Stream 连接');
      return false;
    }
    try {
      const token = await client.getAccessToken();
      const body =
        reply.kind === 'markdown'
          ? { msgtype: 'markdown', markdown: { title: reply.title || '运力达成查询', text: reply.content } }
          : { msgtype: 'text', text: { content: reply.content } };
      const resp = await fetch(webhook, {
        method: 'POST',
        headers: {
          'content-type': 'application/json',
          'x-acs-dingtalk-access-token': String(token),
        },
        body: JSON.stringify(body),
      });
      const raw = await resp.text().catch(() => '');
      if (!resp.ok) {
        this.logger.error(`回复发送失败 HTTP ${resp.status}: ${raw.slice(0, 300)}`);
        return false;
      }
      return true;
    } catch (e) {
      this.logger.error('回复发送失败: ' + (e as Error).message);
      return false;
    }
  }

  /**
   * 主动向会话发一条消息（会话提醒到点时用）。
   *
   * 没有入站消息就没有 sessionWebhook，只能走钉钉的主动发送接口：
   *  - 群聊：POST /v1.0/robot/groupMessages/send（openConversationId）
   *  - 单聊：POST /v1.0/robot/oToMessages/batchSend（userIds）
   * token 取自该凭据分组的 Stream 连接，robotCode 取自渠道配置（缺 robot_code 时回落 AppKey）。
   */
  async sendMessage(params: ProactiveSendParams): Promise<ProactiveSendResult> {
    const client = this.clients.get(params.ref);
    if (!client) {
      return { ok: false, detail: `凭据分组 ${params.ref} 没有可用的 Stream 连接` };
    }
    const group = this.clientProvider.getGroup(params.ref);
    const robotCode = resolveRobotCode('', group?.extra, group?.clientId);
    if (!robotCode) {
      return { ok: false, detail: '缺少 robotCode，无法主动发送（请在渠道配置里补 robot_code）' };
    }
    const text = String(params.text || '').trim();
    if (!text) return { ok: false, detail: '消息内容为空' };

    const url = params.targetType === 'group'
      ? 'https://api.dingtalk.com/v1.0/robot/groupMessages/send'
      : 'https://api.dingtalk.com/v1.0/robot/oToMessages/batchSend';
    const body = params.targetType === 'group'
      ? {
        robotCode,
        openConversationId: params.targetId,
        msgKey: 'sampleText',
        msgParam: JSON.stringify({ content: text }),
      }
      : {
        robotCode,
        userIds: [params.targetId],
        msgKey: 'sampleText',
        msgParam: JSON.stringify({ content: text }),
      };

    try {
      const token = await client.getAccessToken();
      const resp = await fetch(url, {
        method: 'POST',
        headers: {
          'content-type': 'application/json',
          'x-acs-dingtalk-access-token': String(token),
        },
        body: JSON.stringify(body),
      });
      const raw = await resp.text().catch(() => '');
      if (!resp.ok) {
        const detail = `钉钉主动发送失败 HTTP ${resp.status}: ${raw.slice(0, 200)}`;
        this.logger.warn(detail);
        return { ok: false, detail };
      }
      return { ok: true, detail: '已通过钉钉主动发送接口投递' };
    } catch (e) {
      const detail = `钉钉主动发送异常: ${(e as Error).message}`;
      this.logger.warn(detail);
      return { ok: false, detail };
    }
  }
}
