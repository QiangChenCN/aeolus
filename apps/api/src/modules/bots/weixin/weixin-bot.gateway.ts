import { Injectable, Logger, OnModuleDestroy, OnModuleInit } from '@nestjs/common';
import { BotRegistryService } from '../bot-registry.service.js';
import { BotReply, IncomingMessage } from '../bot.interface.js';
import { BotConfigService } from '../bot-config.service.js';
import { WEIXIN_CHANNEL_TYPE } from '../channel-manifest.js';
import { BotMediaService } from '../bot-media.service.js';
import { ChannelConnection, ChannelGateway, GatewayReloadResult } from '../channel.interface.js';
import { WeixinClientProvider } from './weixin-client.provider.js';
import { SESSION_EXPIRED_ERRCODE, WeixinClient, WeixinRawMessage } from './weixin-client.js';
import { parseInbound } from './weixin-messages.js';

/** 单个凭据分组的轮询状态。 */
interface PollState {
  stop: boolean;
  /** 游标（上游返回的 get_updates_buf）。 */
  buf: string;
  /** 轮询协程是否活着。 */
  alive: boolean;
}

/**
 * 个人微信（OpenClaw 官方助手）消息运行时网关。
 *
 * 协议与 LangBot 的 openclaw_weixin.py 同源：登录之后靠 getUpdates 长轮询取消息，
 * 回复走 sendmessage（必须带 context_token）。
 *
 * 与钉钉/企微网关的差别：那两个是「长连接回调」，这个是「主动长轮询」，
 * 所以每个凭据分组跑一个轮询协程，退避策略与 LangBot 一致（1s → 10s 封顶）。
 *
 * 扫码登录在 qr-login/weixin.provider.ts 里已经实现（同一套 ilink 协议），
 * 这里只补登录之后的收发消息。
 */
@Injectable()
export class WeixinBotGateway implements OnModuleInit, OnModuleDestroy, ChannelGateway {
  readonly channel = WEIXIN_CHANNEL_TYPE;
  private readonly logger = new Logger(WeixinBotGateway.name);
  /** 凭据分组 ref → 轮询状态。 */
  private readonly states = new Map<string, PollState>();
  /** 凭据分组 ref → 客户端。 */
  private readonly clients = new Map<string, WeixinClient>();

  constructor(
    private readonly clientProvider: WeixinClientProvider,
    private readonly cfg: BotConfigService,
    private readonly registry: BotRegistryService,
    private readonly media: BotMediaService,
  ) {}

  onModuleInit(): void {
    if (!this.cfg.isBotEnabled()) {
      this.logger.warn('机器人已禁用（botEnabled=false），微信网关不启动');
      return;
    }
    this.connectAll();
  }

  /** 应建连的分组：微信渠道凭据可用且被启用 bot 引用。 */
  private refsToConnect(): string[] {
    const avail = new Set(this.clientProvider.availableRefs());
    const used = this.registry.activeRefs();
    return used.filter((r) => avail.has(r));
  }

  private connectAll(): void {
    for (const ref of this.refsToConnect()) this.connectRef(ref);
    this.logger.log(`微信长轮询网关共建立 ${this.states.size} 个轮询`);
  }

  private connectRef(ref: string): void {
    const client = this.clientProvider.getClient(ref);
    if (!client) {
      this.logger.warn(`凭据分组 ${ref} 缺少微信令牌或渠道不符，跳过建连`);
      return;
    }
    this.clients.set(ref, client);
    const state: PollState = { stop: false, buf: '', alive: true };
    this.states.set(ref, state);
    void this.pollLoop(ref, client, state);
    this.logger.log(`微信长轮询已启动 ref=${ref} account=${this.clientProvider.getAccountId(ref) || '-'}`);
  }

  /** 轮询主循环（退避策略对齐 LangBot：1s 起，10s 封顶）。 */
  private async pollLoop(ref: string, client: WeixinClient, state: PollState): Promise<void> {
    let backoff = 1000;
    const maxBackoff = 10_000;
    const timeoutMs = this.clientProvider.getPollTimeoutMs(ref);
    while (!state.stop) {
      try {
        const resp = await client.getUpdates(state.buf, timeoutMs);
        const expired =
          resp.errcode === SESSION_EXPIRED_ERRCODE || resp.ret === SESSION_EXPIRED_ERRCODE;
        if (expired) {
          this.logger.error(`微信会话已过期（errcode=${resp.errcode ?? resp.ret}），请重新扫码登录`);
          state.stop = true;
          break;
        }
        const hasError = (resp.errcode !== undefined && resp.errcode !== 0)
          || (resp.ret !== undefined && resp.ret !== 0);
        if (hasError) {
          this.logger.warn(
            '微信 getUpdates 失败 ret=%s errcode=%s errmsg=%s',
            resp.ret,
            resp.errcode,
            resp.errmsg ?? '',
          );
          await this.sleep(backoff);
          backoff = Math.min(backoff * 2, maxBackoff);
          continue;
        }
        backoff = 1000;
        if (resp.get_updates_buf) state.buf = resp.get_updates_buf;
        for (const raw of resp.msgs || []) {
          try {
            await this.handle(raw, ref, client);
          } catch (e) {
            this.logger.warn(`处理微信入站消息异常 ref=${ref}: ${(e as Error).message}`);
          }
        }
      } catch (e) {
        if (state.stop) break;
        this.logger.warn(`微信轮询异常 ref=${ref}: ${(e as Error).message}`);
        await this.sleep(backoff);
        backoff = Math.min(backoff * 2, maxBackoff);
      }
    }
    state.alive = false;
  }

  private sleep(ms: number): Promise<void> {
    return new Promise((r) => setTimeout(r, ms));
  }

  /** 处理一条入站微信消息并回复。 */
  private async handle(
    raw: WeixinRawMessage,
    ref: string,
    client: WeixinClient,
  ): Promise<void> {
    const inbound = parseInbound(raw);
    if (!inbound) return;

    const msg: IncomingMessage = {
      rawText: inbound.rawText,
      elements: inbound.elements,
      conversationId: inbound.conversationId,
      msgId: inbound.msgId,
      senderNick: '',
      senderStaffId: inbound.senderId,
      sessionWebhook: '',
      robotCode: this.clientProvider.getAccountId(ref),
      msgtype: 'text',
      conversationType: inbound.conversationType,
      senderId: inbound.senderId,
      senderCorpId: '',
      rawEvent: { type: 'MessageReceived', adapter: 'weixin', data: raw as unknown as Record<string, unknown> },
    };

    // 附件落库：图片落对象存储，日志与会话监控才能渲染真实图片。
    await this.media.enrich(msg);

    const reply = await this.queryWithTimeout(msg, ref);
    await client.sendText(inbound.senderId, reply.content, inbound.contextToken);
  }

  /** 统一查询一次，超时返回「查询超时」终态回复。 */
  private async queryWithTimeout(msg: IncomingMessage, ref: string): Promise<BotReply> {
    const timeoutSec = this.registry.timeoutForRef(ref);
    let timer: ReturnType<typeof setTimeout> | undefined;
    try {
      const reply = await Promise.race([
        this.registry.dispatch(msg, ref),
        new Promise<BotReply>((_, reject) => {
          timer = setTimeout(() => reject(new Error('timeout')), timeoutSec * 1000);
        }),
      ]);
      return reply ?? { kind: 'markdown', content: '（无返回）', title: '查询结果', state: 'ok' };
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
      // 超时定时器必须在 finally 里清掉：否则每条消息都留下一个挂着的句柄，
      // 进程退不干净、也白占着事件循环。
      if (timer) clearTimeout(timer);
    }
  }

  /** 热重载：凭据变化后全量停止并重建轮询。 */
  async reload(): Promise<GatewayReloadResult> {
    if (!this.cfg.isBotEnabled()) {
      this.detachAll();
      return { ok: true, started: false, detail: '机器人已禁用，微信网关未启动' };
    }
    this.detachAll();
    this.connectAll();
    const n = this.states.size;
    return {
      ok: true,
      started: n > 0,
      detail: n > 0 ? `微信已重建 ${n} 个轮询` : '无可用微信凭据或未被引用，微信网关未启动',
    };
  }

  /** 增量同步：只建/停变化的 ref。 */
  async sync(desiredRefs: string[]): Promise<GatewayReloadResult> {
    if (!this.cfg.isBotEnabled()) {
      this.detachAll();
      return { ok: true, started: false, detail: '机器人已禁用，微信网关未启动' };
    }
    const avail = new Set(this.clientProvider.availableRefs());
    const desired = new Set(desiredRefs.filter((r) => avail.has(r)));
    let removed = 0;
    for (const ref of [...this.states.keys()]) {
      if (!desired.has(ref)) {
        this.detachRef(ref);
        removed += 1;
      }
    }
    let added = 0;
    for (const ref of desired) {
      if (!this.states.has(ref)) {
        this.connectRef(ref);
        added += 1;
      }
    }
    const n = this.states.size;
    return {
      ok: true,
      started: n > 0,
      detail: added || removed
        ? `微信增量同步：新建 ${added}，停止 ${removed}，当前 ${n} 个轮询`
        : '微信轮询无变化（当前 ' + n + ' 个）',
    };
  }

  private detachRef(ref: string): void {
    const state = this.states.get(ref);
    if (state) state.stop = true;
    this.states.delete(ref);
    this.clients.delete(ref);
  }

  private detachAll(): void {
    for (const ref of [...this.states.keys()]) this.detachRef(ref);
  }

  /** 当前是否有活跃轮询。 */
  isConnected(): boolean {
    return [...this.states.values()].some((s) => s.alive);
  }

  /** 连接明细（前端展示每个凭据分组的连接状态）。 */
  listConnections(): ChannelConnection[] {
    const active = new Set(this.registry.activeRefs());
    const avail = new Set(this.clientProvider.availableRefs());
    const refs = new Set<string>([...active, ...avail]);
    return [...refs].map((ref) => {
      const state = this.states.get(ref);
      return {
        ref,
        clientId: this.clientProvider.getAccountId(ref),
        connected: state?.alive ?? false,
        missingCredential: active.has(ref) && !avail.has(ref),
      };
    });
  }

  onModuleDestroy(): void {
    this.detachAll();
  }
}
