import { Injectable, Logger, OnModuleInit, OnModuleDestroy } from '@nestjs/common';
import { decryptFile, type WsFrame } from '@wecom/aibot-node-sdk';
import { BotRegistryService } from '../bot-registry.service.js';
import { BotReply, IncomingMessage } from '../bot.interface.js';
import { BotConfigService } from '../bot-config.service.js';
import { ChannelConnection, ChannelGateway, GatewayReloadResult } from '../channel.interface.js';
import { WecomClientProvider } from './wecom-client.provider.js';
import { BotMediaService } from '../bot-media.service.js';
import { buildWecomElements } from './wecom-elements.js';

type WsClient = ReturnType<WecomClientProvider['getClient']>;
type TextFrame = WsFrame<{
  msgid?: string;
  aibotid?: string;
  chatid?: string;
  chattype?: string;
  from?: { userid?: string };
  msgtype?: string;
  text?: { content?: string };
  [key: string]: unknown;
}>;

/**
 * 企业微信智能机器人长连接网关：基于官方 `@wecom/aibot-node-sdk` 的 WSClient 收消息。
 *
 * 对齐钉钉 Stream 多连接网关：每个「已配置且被启用 bot 引用」的凭据分组各自建一条
 * 长连接；入站消息携带来源 ref，`registry.dispatch(msg, ref)` 只路由给绑定该分组的 bot。
 *
 * 第一版能力：文本消息收发 + markdown 回复 + 实例绑定。流式/模板卡片留到第二版。
 * 回复走 SDK 的 reply(frame, {msgtype:'markdown', markdown:{content}})（默认 cmd
 * aibot_respond_msg，透传回调 req_id，SDK 内部串行队列 + 回执等待）。
 *
 * 入站消息除文本外还订阅图片/图文混排/文件/语音（对齐 LangBot 的 wecombot
 * 适配器）：媒体是加密下载的（url + aeskey），由 BotMediaService 下载解密后
 * 落对象存储，回填对象键——会话监控才能渲染真实附件。
 *
 * 注意：企微规定同一机器人同一时间只能有一个有效长连接，新连接会踢掉旧连接；
 * SDK 内置心跳（30s）、指数退避重连与断线事件，本项目只在配置变更时全量 reload 重建。
 */
@Injectable()
export class WecomBotGateway implements OnModuleInit, OnModuleDestroy, ChannelGateway {
  readonly channel = 'wecom';
  private readonly logger = new Logger(WecomBotGateway.name);
  /** 凭据分组 ref → 该分组专属的长连接 client。 */
  private readonly clients = new Map<string, NonNullable<WsClient>>();

  constructor(
    private readonly clientProvider: WecomClientProvider,
    private readonly cfg: BotConfigService,
    private readonly registry: BotRegistryService,
    private readonly media: BotMediaService,
  ) {}

  onModuleInit(): void {
    if (!this.cfg.isBotEnabled()) {
      this.logger.warn('机器人已禁用（botEnabled=false），企微网关不启动');
      return;
    }
    this.connectAll();
  }

  /** 应建连的分组：企微渠道凭据可用（已启用且完整）且被启用 bot 引用。 */
  private refsToConnect(): string[] {
    const avail = new Set(this.clientProvider.availableRefs());
    const used = this.registry.activeRefs();
    return used.filter((r) => avail.has(r));
  }

  private connectRef(ref: string): void {
    const client = this.clientProvider.getClient(ref);
    if (!client) {
      this.logger.warn(`凭据分组 ${ref} 缺少企微凭据或渠道不符，跳过建连`);
      return;
    }
    this.clients.set(ref, client);
    // 订阅入站消息类型：文本 + 图片/图文混排/文件/语音。
    // 只订阅文本会让图片消息完全无响应——对齐 LangBot 的 wecombot 适配器，
    // 这里把媒体类型一并接住，交给媒体服务落库后再进业务处理。
    for (const event of ['message.text', 'message.image', 'message.mixed', 'message.file', 'message.voice']) {
      client.on(event as 'message.text', (frame: TextFrame) => {
        void this.handle(frame, ref);
      });
    }
    client.on('authenticated', () => this.logger.log(`企微长连接已认证 ref=${ref}`));
    client.on('disconnected', (reason: string) =>
      this.logger.warn(`企微长连接断开 ref=${ref}: ${reason || '未知原因'}`),
    );
    client.on('error', (e: Error) =>
      this.logger.error(`企微长连接异常 ref=${ref}: ${e?.message || String(e)}`),
    );
    client.connect();
    this.logger.log(`企微长连接网关已启动 ref=${ref}`);
  }

  private connectAll(): void {
    for (const ref of this.refsToConnect()) this.connectRef(ref);
    this.logger.log(`企微长连接网关共建立 ${this.clients.size} 个连接`);
  }

  /** 热重载：凭据内容变化后全量断连重建。 */
  async reload(): Promise<GatewayReloadResult> {
    if (!this.cfg.isBotEnabled()) {
      this.detachAll();
      return { ok: true, started: false, detail: '机器人已禁用，企微网关未启动' };
    }
    this.clientProvider.invalidate();
    this.detachAll();
    this.connectAll();
    const n = this.clients.size;
    return {
      ok: true,
      started: n > 0,
      detail: n > 0 ? `企微已重连 ${n} 个连接` : '无可用企微凭据或未被引用，企微网关未启动',
    };
  }

  /** 增量同步：实例启停 / 绑定变化时只建/断变化的 ref。 */
  async sync(desiredRefs: string[]): Promise<GatewayReloadResult> {
    if (!this.cfg.isBotEnabled()) {
      this.detachAll();
      return { ok: true, started: false, detail: '机器人已禁用，企微网关未启动' };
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
        ? `企微增量同步：新建 ${added}，断开 ${removed}，当前 ${n} 个连接`
        : `企微连接无变化（${n} 个）`,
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
    // 断开后失效缓存，避免再次启用时复用已断开的 WSClient（企微同机器人只允许一条有效长连接）。
    this.clientProvider.invalidateRef(ref);
  }

  private detachAll(): void {
    for (const ref of [...this.clients.keys()]) this.detachRef(ref);
  }

  /** 当前是否至少有一条真实建立的连接（以 SDK isConnected 为准）。 */
  isConnected(): boolean {
    return Array.from(this.clients.values()).some((c) => c.isConnected);
  }

  /** 连接明细（前端展示每个凭据分组的连接状态）。 */
  listConnections(): ChannelConnection[] {
    const active = new Set(this.registry.activeRefs());
    const avail = new Set(this.clientProvider.availableRefs());
    const refs = new Set<string>([...active, ...avail]);
    return [...refs].map((ref) => {
      const client = this.clients.get(ref);
      return {
        ref,
        clientId: this.clientProvider.getClientId(ref),
        connected: client?.isConnected ?? false,
        missingCredential: active.has(ref) && !avail.has(ref),
      };
    });
  }

  onModuleDestroy(): void {
    this.detachAll();
  }

  private toIncoming(frame: TextFrame, messageId: string, botName = ''): IncomingMessage {
    const b = frame.body || {};
    const elements = buildWecomElements(b as unknown as Record<string, unknown>, { botName });
    // 正文取元素链里的 Plain 拼接（图片等无正文的消息为空串）。
    const rawText = elements
      .filter((e) => e.type === 'Plain')
      .map((e) => e.text ?? '')
      .join('')
      .trim();
    return {
      rawText,
      elements,
      conversationId: b.chatid ?? '',
      msgId: b.msgid ?? messageId,
      senderNick: '',
      senderStaffId: b.from?.userid ?? '',
      sessionWebhook: '',
      robotCode: b.aibotid ?? '',
      msgtype: b.msgtype ?? 'text',
      conversationType: b.chattype === 'group' ? '2' : '1',
      senderId: b.from?.userid ?? '',
      senderCorpId: '',
      // 平台事件调试：保留适配器收到的原始负载（诊断层按字节上限裁剪）。
      rawEvent: { type: 'MessageReceived', adapter: 'wecom', data: b as unknown as Record<string, unknown> },
    };
  }

  /**
   * 企微媒体解密（url + aeskey 成对，AES-256-CBC）。
   *
   * 解不开返回 null——媒体服务据此降级保留原始直链，不阻断消息处理。
   */
  private decryptMedia(el: { aesKey?: string }, buffer: Buffer): { buffer: Buffer } | null {
    const key = el?.aesKey;
    if (!key) return null;
    try {
      return { buffer: decryptFile(buffer, key) };
    } catch (e) {
      this.logger.warn(`企微媒体解密失败: ${(e as Error).message}`);
      return null;
    }
  }

  private async handle(frame: TextFrame, ref: string): Promise<void> {
    const reqId = frame.headers?.req_id ?? '';
    const messageId = frame.body?.msgid ?? reqId;
    try {
      // 机器人在企微里的显示名（凭据分组标签）用于剥离群聊里的 @机器人。
      const botName = this.cfg.getGroup(ref)?.label || '';
      const msg = this.toIncoming(frame, messageId, botName);
      // 附件落库（下载 → 解密 → 对象存储），失败只降级。
      await this.media.enrich(msg, { decrypt: (el, buf) => this.decryptMedia(el, buf) });
      const reply = await this.queryWithTimeout(msg, ref);
      const client = this.clients.get(ref);
      if (!client) {
        this.logger.warn(`ref ${ref} 无可用连接，跳过回复`);
        return;
      }
      await client.reply(frame, {
        msgtype: 'markdown',
        markdown: {
          content: reply?.content ?? '（无返回）',
          title: reply?.title || '查询结果',
        },
      });
    } catch (e) {
      this.logger.error(`处理企微入站消息异常 ref=${ref}: ${(e as Error).message}`);
    }
  }

  /** 统一查询一次，超时返回「查询超时」终态回复（绝不无限等待）。 */
  private async queryWithTimeout(msg: IncomingMessage, ref: string): Promise<BotReply> {
    const timeoutSec = this.registry.timeoutForRef(ref);
    let reply: BotReply | void;
    // 计时器必须在 finally 里清掉：否则正常返回后定时器仍挂着，
    // 长连接进程会攒下一堆无效句柄。
    let timer: ReturnType<typeof setTimeout> | undefined;
    try {
      reply = await Promise.race([
        this.registry.dispatch(msg, ref),
        new Promise<BotReply>((_, reject) => {
          timer = setTimeout(() => reject(new Error('timeout')), timeoutSec * 1000);
        }),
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
    } finally {
      if (timer) clearTimeout(timer);
    }
    return (
      reply ?? { kind: 'markdown', content: '（无返回）', title: '查询结果', state: 'ok' }
    );
  }
}
