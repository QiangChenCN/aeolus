import { Inject, Injectable, Logger } from '@nestjs/common';
import { BOTS, Bot, BotReply, IncomingMessage } from './bot.interface';
import { BotConfigService, normalizeChannelType } from './bot-config.service';
import { BotManifestService } from './bot-manifest.service';
import { BotDiagnosticsService } from './bot-diagnostics.service';

/** 消息在管线中流转的上下文；中间件只通过它交换结果。 */
export interface BotMessageContext {
  msg: IncomingMessage;
  ref: string;
  reply?: BotReply;
  metadata: Record<string, unknown>;
}

/** 责任链中间件：调用 next() 继续，或直接返回以中断。 */
export interface BotMiddleware {
  readonly name: string;
  handle(ctx: BotMessageContext, next: () => Promise<void>): Promise<void>;
}

/** 渠道一致性：凭据不存在时不拦截（由网关标记 missingCredential）。 */
export function channelMatches(bot: Bot, ref: string, cfg: BotConfigService): boolean {
  const group = cfg.getGroup(ref);
  if (!group) return true;
  return normalizeChannelType(group.type) === normalizeChannelType(bot.type);
}

/** 重复消息防护：同一连接同一 msgId 在窗口内只处理一次。借鉴 LangBot 的会话串行与幂等思路。 */
@Injectable()
export class DedupeMiddleware implements BotMiddleware {
  readonly name = 'dedupe';
  private readonly seen = new Map<string, number>();
  private readonly ttlMs = 60_000;
  private readonly maxEntries = 2000;

  constructor(private readonly diag: BotDiagnosticsService) {}

  async handle(ctx: BotMessageContext, next: () => Promise<void>): Promise<void> {
    const msgId = ctx.msg.msgId;
    if (!msgId) {
      await next();
      return;
    }
    const key = `${ctx.ref}:${msgId}`;
    const now = Date.now();
    const prev = this.seen.get(key);
    if (prev !== undefined && now - prev < this.ttlMs) {
      this.diag.record('duplicate', `重复消息已忽略 msgId=${msgId}`, {
        channel: ctx.ref,
        ref: ctx.ref,
        detail: { msgId },
      });
      return;
    }
    this.seen.set(key, now);
    if (this.seen.size > this.maxEntries) {
      for (const [k, t] of this.seen) {
        if (now - t > this.ttlMs || this.seen.size > this.maxEntries) this.seen.delete(k);
      }
    }
    await next();
  }
}

/** 异常隔离：任何中间件/处理器异常都不冒泡到 IM 长连接。 */
@Injectable()
export class ErrorBoundaryMiddleware implements BotMiddleware {
  readonly name = 'errorBoundary';

  constructor(private readonly diag: BotDiagnosticsService) {}

  async handle(ctx: BotMessageContext, next: () => Promise<void>): Promise<void> {
    try {
      await next();
    } catch (e) {
      const message = (e as Error).message || String(e);
      this.diag.record('error', `消息处理异常: ${message}`, { channel: ctx.ref, ref: ctx.ref });
    }
  }
}

/**
 * 分发中间件：数据化路由（ref + 渠道 + 启用态），替代原先散落在注册表里的循环。
 * 一个 ref 可绑定多个 bot，按注册顺序执行，最后一个非空回复胜出（保持历史行为）。
 */
@Injectable()
export class DispatchMiddleware implements BotMiddleware {
  readonly name = 'dispatch';
  private readonly logger = new Logger(DispatchMiddleware.name);

  constructor(
    @Inject(BOTS) private readonly bots: Bot[],
    private readonly manifest: BotManifestService,
    private readonly cfg: BotConfigService,
    private readonly diag: BotDiagnosticsService,
  ) {}

  async handle(ctx: BotMessageContext, next: () => Promise<void>): Promise<void> {
    this.diag.record('message_in', `收到消息 ${ctx.msg.msgId || '(no msgId)'}`, {
      channel: ctx.ref,
      ref: ctx.ref,
      detail: { text: String(ctx.msg.rawText || '').slice(0, 120) },
    });
    let matched = 0;
    for (const bot of this.bots) {
      if (!this.manifest.getEnabled(bot.botId)) continue;
      if (this.manifest.getCredentialsRef(bot.botId) !== ctx.ref) continue;
      if (!channelMatches(bot, ctx.ref, this.cfg)) {
        this.logger.warn('bot %s 渠道与凭据 %s 不一致，跳过分发', bot.botId, ctx.ref);
        continue;
      }
      matched++;
      this.diag.record('dispatch', `分发给 ${bot.botId}`, {
        channel: ctx.ref,
        ref: ctx.ref,
        botId: bot.botId,
      });
      try {
        const reply = await bot.onMessage(ctx.msg);
        if (reply) ctx.reply = reply;
      } catch (e) {
        this.logger.error('bot %s 处理消息异常: %s', bot.botId, (e as Error).message);
        this.diag.record('error', `bot ${bot.botId} 处理异常: ${(e as Error).message}`, {
          channel: ctx.ref,
          ref: ctx.ref,
          botId: bot.botId,
        });
      }
    }
    if (!matched) {
      this.diag.record('dispatch', `ref=${ctx.ref} 无匹配实例`, { channel: ctx.ref, ref: ctx.ref });
    }
    if (ctx.reply) {
      this.diag.record('reply', `回复 ${ctx.reply.kind} / ${ctx.reply.state || 'ok'}`, {
        channel: ctx.ref,
        ref: ctx.ref,
        detail: { content: String(ctx.reply.content || '').slice(0, 160) },
      });
    }
    await next();
  }
}

/** 轻量责任链：按顺序执行中间件，中间件可通过不调用 next() 中断。 */
export class BotMessagePipeline {
  constructor(private readonly middlewares: BotMiddleware[]) {}

  async run(ctx: BotMessageContext): Promise<BotReply | void> {
    const chain = async (index: number): Promise<void> => {
      if (index >= this.middlewares.length) return;
      await this.middlewares[index].handle(ctx, () => chain(index + 1));
    };
    await chain(0);
    return ctx.reply;
  }
}
