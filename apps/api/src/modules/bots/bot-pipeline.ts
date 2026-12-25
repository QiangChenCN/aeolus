import { Inject, Injectable, Logger, Optional } from '@nestjs/common';
import { BOTS, Bot, BotReply, IncomingMessage } from './bot.interface.js';
import { BotConfigService, normalizeChannelType } from './bot-config.service.js';
import { BotManifestService } from './bot-manifest.service.js';
import { BotDiagnosticsService } from './bot-diagnostics.service.js';
import { chatContextOf, matchBinding } from './bot-route-match.js';
import { type RouteTraceInput } from './bot-route-status.js';
import { BotToolCallService } from './bot-tool-call.service.js';
import { type PipelineConfig } from './bot-pipeline-config.js';
import { resolvePipelineConfig, processorIdsOf } from './bot-pipeline-resolve.js';
import { type BotPipelineService } from './bot-pipeline.service.js';

/** 消息在管线中流转的上下文；中间件只通过它交换结果。 */
export interface BotMessageContext {
  msg: IncomingMessage;
  ref: string;
  reply?: BotReply;
  metadata: Record<string, unknown>;
  /**
   * 各阶段的启用开关（来自流水线配置）。
   *
   * 由会话作用域中间件在入站时解析一次并固定——同一条消息在整条管线里
   * 看到的是同一套开关，不会因中途改配置而前后不一致。
   */
  stages?: Record<string, boolean>;
  /**
   * 处理器编排表（来自流水线配置的 processors 段）。
   *
   * flags：处理器 id → 是否参与分发（未出现 = 参与）；
   * order：处理器 id → 调用顺序（未出现 = 沿用路由命中顺序）。
   */
  processors?: { flags: Record<string, boolean>; order: Record<string, number> };
  /**
   * 会话作用域解析出的命中路由（分发阶段据此识别 pipeline 目标）。
   * 与 pipelineConfig 配套：两者都是「入站时实时解析一次」的结果，整条管线共用。
   */
  pipelineMatch?: {
    defId: string;
    bindingId: string;
    targetType: string;
    targetUuid: string;
  };
  /** 命中路由的生效流水线配置（pipeline 目标 = 独立实体实时配置，否则 = bot 定义配置）。 */
  pipelineConfig?: PipelineConfig;
}

/** 某阶段是否启用（没配置视为启用）。 */
export function stageEnabled(ctx: BotMessageContext, stage: string): boolean {
  return ctx.stages?.[stage] !== false;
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
    // 预处理阶段可关：关掉后不做去重（由配置显式承担重复消息风险）。
    if (!stageEnabled(ctx, 'preproc')) {
      await next();
      return;
    }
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
        sessionId: ctx.msg.conversationId,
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
      // 错误要能定位到具体会话：用真实 session id（msg.sessionId），不是 conversationId。
      this.diag.record('error', `消息处理异常: ${message}`, {
        channel: ctx.ref, ref: ctx.ref,
        sessionId: ctx.msg.sessionId || ctx.msg.conversationId,
        detail: { messageId: ctx.msg.msgId || '' },
      });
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
    private readonly toolCalls: BotToolCallService,
    @Optional() private readonly pipelines?: BotPipelineService,
  ) {}

  async handle(ctx: BotMessageContext, next: () => Promise<void>): Promise<void> {
    this.diag.record('message_in', `收到消息 ${ctx.msg.msgId || '(no msgId)'}`, {
      channel: ctx.ref,
      ref: ctx.ref,
      sessionId: ctx.msg.conversationId,
      detail: {
        text: String(ctx.msg.rawText || '').slice(0, 120),
        // 图片对象键：诊断层据此把 BotLog.images 填上，前端渲染真实缩略图。
        ...(ctx.msg.images?.length ? { images: ctx.msg.images } : {}),
        // 消息组件链：还原原始消息形态（图片/@/引用/文件）。
        ...(ctx.msg.elements?.length ? { elements: ctx.msg.elements } : {}),
      },
    });
    // 处理阶段可关：关掉后不按路由分发（消息仍会记录，只是不再交给处理器）。
    if (!stageEnabled(ctx, 'process')) {
      await next();
      return;
    }
    let matched = 0;
    const invoked = new Set<Bot>();
    /**
     * 调用一个处理器，并把它记成一条真实的工具调用（source=plugin）。
     *
     * 上游的「工具调用」来自 LLM 的 function-calling；本项目没有那套机制，
     * 但处理器执行本身就是会话里真实发生的、被测量耗时的能力调用，
     * 落进同一张工具调用表后，会话监控页的「工具调用」卡片才有真实数据来源。
     */
    const invoke = async (bot: Bot, source: string, ownerBotId = ''): Promise<void> => {
      invoked.add(bot);
      this.diag.record('dispatch', `分发给 ${bot.botId}（${source}）`, {
        channel: ctx.ref,
        ref: ctx.ref,
        botId: bot.botId,
        sessionId: ctx.msg.conversationId,
      });
      const started = Date.now();
      try {
        const reply = await bot.onMessage(ctx.msg);
        if (reply) ctx.reply = reply;
        await this.toolCalls.record({
          toolName: bot.botId,
          toolSource: 'plugin',
          durationMs: Date.now() - started,
          status: 'success',
          botId: ownerBotId,
          sessionId: ctx.msg.sessionId || '',
          messageId: ctx.msg.msgId || '',
          args: { source, text: String(ctx.msg.rawText || '').slice(0, 200) },
          result: reply ? { kind: reply.kind, state: reply.state || 'ok' } : null,
        });
      } catch (e) {
        this.logger.error(`bot ${bot.botId} 处理消息异常: ${(e as Error).message}`);
        this.diag.record('error', `bot ${bot.botId} 处理异常: ${(e as Error).message}`, {
          channel: ctx.ref,
          ref: ctx.ref,
          botId: bot.botId,
          sessionId: ctx.msg.sessionId || ctx.msg.conversationId,
          detail: { messageId: ctx.msg.msgId || '' },
        });
        await this.toolCalls.record({
          toolName: bot.botId,
          toolSource: 'plugin',
          durationMs: Date.now() - started,
          status: 'error',
          botId: ownerBotId,
          sessionId: ctx.msg.sessionId || '',
          messageId: ctx.msg.msgId || '',
          args: { source, text: String(ctx.msg.rawText || '').slice(0, 200) },
          errorMessage: (e as Error).message || String(e),
        });
      }
    };

    // 编译期实例（历史行为）：按 manifest 启停 + 凭据绑定匹配。
    for (const bot of this.bots) {
      if (!this.manifest.getEnabled(bot.botId)) continue;
      if (this.manifest.getCredentialsRef(bot.botId) !== ctx.ref) continue;
      if (!channelMatches(bot, ctx.ref, this.cfg)) {
        this.logger.warn(`bot ${bot.botId} 渠道与凭据 ${ctx.ref} 不一致，跳过分发`);
        continue;
      }
      await invoke(bot, 'manifest');
    }

    // v3 定义（新建 bot）：按 bot 定义启停 + ref + event_bindings 命中处理器。
    // 只执行编译期 BOTS 中真实存在的处理器，避免配置里写一个不存在的 target 就伪造回复。
    // 匹配口径与消息策略共用 bot-route-match，两处不会算出不同的目标。
    // 路由决策同时写成 trace（对齐 LangBot 的 _record_event_route_trace），供匹配记录聚合。
    const routeCtx = chatContextOf(ctx.msg.rawText, ctx.msg.conversationType, {
      chatId: ctx.msg.conversationId,
      msgType: ctx.msg.msgtype,
    });
    const traceMeta = {
      ref: ctx.ref,
      sessionId: ctx.msg.conversationId,
      // 流水线运行日志按消息聚合命中/投递/失败，这里带上真实 msgId（对齐 LangBot 的 message_id）。
      messageId: ctx.msg.msgId || '',
    };
    // 命中路由先收集起来，等编排表（启用 + 顺序）定了再按序分发。
    const pending: Array<{
      bot: Bot; defId: string; base: Omit<RouteTraceInput, 'status'>; seq: number;
    }> = [];
    for (const def of this.cfg.listBots()) {
      if (!def.enable || this.cfg.credentialsRefOf(def.id) !== ctx.ref) continue;
      const group = this.cfg.getGroup(ctx.ref);
      if (group && normalizeChannelType(group.type) !== normalizeChannelType(def.adapter)) continue;
      const hit = matchBinding(def.event_bindings, routeCtx);
      if (!hit) continue;
      const binding = hit.binding;
      const base: Omit<RouteTraceInput, 'status'> = {
        botId: def.id,
        eventType: 'message.received',
        bindingId: binding.id,
        eventPattern: binding.event_pattern,
        targetType: binding.target_type,
        targetUuid: binding.target_uuid,
        order: binding.order,
        enabled: binding.enabled,
        details: traceMeta,
      };
      // matched：事件命中该路由（在投递前记录）。
      this.diag.recordRouteTrace({ ...base, status: 'matched' });
      matched++;
      // 24h 计数：主路由（第一条命中）默认归 plugin，若后续 LLM 兜底会改写为 ai。
      if (!ctx.metadata.routeRoute) {
        ctx.metadata.routeRoute = {
          botId: def.id, bindingId: binding.id, category: 'plugin' as const,
        };
      }
      if (binding.target_type === 'pipeline') {
        // pipeline 目标：target_uuid 是流水线 id，不是处理器 id。
        // 生效配置优先复用会话作用域已解析的那份（同一条路由、同一份实时配置）；
        // 多路由命中、该路由不是被会话作用域选中的那条时，实时再查一次。
        const reuse = ctx.pipelineMatch
          && ctx.pipelineMatch.defId === def.id
          && ctx.pipelineMatch.bindingId === binding.id
          && ctx.pipelineMatch.targetType === 'pipeline'
          && ctx.pipelineMatch.targetUuid === binding.target_uuid;
        let config = reuse ? ctx.pipelineConfig : undefined;
        if (!config) {
          const resolved = await resolvePipelineConfig(binding, def.pipeline_config, this.pipelines);
          if (!resolved.fromPipeline) {
            // 流水线查不到：记为失败，不静默把它当处理器 id 去找（对齐 LangBot processor_not_found 的思路）。
            this.diag.recordRouteTrace({
              ...base, status: 'failed', failureCode: 'pipeline_not_found', reason: '所选流水线不存在。',
            });
            continue;
          }
          config = resolved.config;
        }
        const processorIds = processorIdsOf(config);
        if (!processorIds.length) {
          this.diag.recordRouteTrace({
            ...base, status: 'failed', failureCode: 'pipeline_no_processors', reason: '该流水线没有配置处理器。',
          });
          continue;
        }
        for (const pid of processorIds) {
          const processor = this.bots.find((b) => b.botId === pid);
          const procBase: Omit<RouteTraceInput, 'status'> = {
            ...base, details: { ...traceMeta, processorId: pid },
          };
          if (!processor) {
            // 流水线编排里点了不存在的处理器（对齐 LangBot processor_not_found）。
            this.diag.recordRouteTrace({
              ...procBase, status: 'failed',
              failureCode: 'processor_not_found', reason: '所选处理器不可用。',
            });
            continue;
          }
          pending.push({ bot: processor, defId: def.id, base: procBase, seq: pending.length });
        }
        continue;
      }
      const processor = this.bots.find((b) => b.botId === hit.targetUuid);
      if (!processor) {
        // failed：配置的处理器不存在（对齐 LangBot processor_not_found）。
        this.diag.recordRouteTrace({
          ...base, status: 'failed', failureCode: 'processor_not_found', reason: '所选处理器不可用。',
        });
        continue;
      }
      pending.push({ bot: processor, defId: def.id, base, seq: pending.length });
    }

    // 编排：编排表里关掉的处理器不参与分发；多个处理器按编排顺序调用，
    // 没有配顺序的沿用路由命中顺序（既有行为不变）。
    const processorFlags = ctx.processors?.flags || {};
    const processorOrder = ctx.processors?.order || {};
    const ordered = pending
      .map((p, i) => ({
        ...p,
        i,
        order: Number.isFinite(processorOrder[p.bot.botId])
          ? Number(processorOrder[p.bot.botId])
          : Number.MAX_SAFE_INTEGER,
      }))
      .sort((a, b) => (a.order - b.order) || (a.i - b.i));
    for (const item of ordered) {
      if (processorFlags[item.bot.botId] === false) {
        // failed：处理器在本机器人的编排里被停用（对齐 LangBot 的扩展未启用）。
        this.diag.recordRouteTrace({
          ...item.base,
          status: 'failed',
          failureCode: 'processor_disabled',
          reason: '该处理器已在本机器人的编排里停用。',
        });
        continue;
      }
      if (!invoked.has(item.bot)) await invoke(item.bot, `bot:${item.defId}`, item.defId);
      // delivered：处理器已收到事件。
      this.diag.recordRouteTrace({ ...item.base, status: 'delivered' });
    }
    if (!matched) {
      this.diag.record('dispatch', `ref=${ctx.ref} 无匹配实例`, {
        channel: ctx.ref,
        ref: ctx.ref,
        sessionId: ctx.msg.conversationId,
      });
      // not_matched：没有任何路由命中，按 ref 归属到相关启用 bot。
      for (const def of this.cfg.listBots()) {
        if (!def.enable || this.cfg.credentialsRefOf(def.id) !== ctx.ref) continue;
        this.diag.recordRouteTrace({
          botId: def.id, status: 'not_matched', eventType: 'message.received',
          failureCode: 'route_not_found', reason: '没有路由命中此事件。', details: traceMeta,
        });
      }
    }
    if (ctx.reply) {
      this.diag.record('reply', `回复 ${ctx.reply.kind} / ${ctx.reply.state || 'ok'}`, {
        channel: ctx.ref,
        ref: ctx.ref,
        sessionId: ctx.msg.conversationId,
        detail: { content: String(ctx.reply.content || '').slice(0, 160) },
      });
    }
    await next();
  }
}

/** 轻量责任链：按顺序执行中间件，中间件可通过不调用 next() 中断。 */
export class BotMessagePipeline {
  constructor(
    private readonly middlewares: BotMiddleware[],
    private readonly diag?: BotDiagnosticsService,
  ) {}

  async run(ctx: BotMessageContext): Promise<BotReply | void> {
    const chain = async (index: number): Promise<void> => {
      if (index >= this.middlewares.length) return;
      await this.middlewares[index].handle(ctx, () => chain(index + 1));
    };
    await chain(0);
    // 一条消息只定稿一次分类：各决策点只写 ctx.metadata.routeRoute，这里统一落计数。
    const route = ctx.metadata.routeRoute as
      | { botId: string; bindingId: string; category: 'ai' | 'command' | 'plugin' | 'policy' }
      | undefined;
    if (route && this.diag) {
      this.diag.recordRouteCount({
        msgId: ctx.msg.msgId || `${ctx.ref}:${ctx.msg.conversationId}`,
        botId: route.botId,
        bindingId: route.bindingId,
        category: route.category,
      });
    }
    return ctx.reply;
  }
}
