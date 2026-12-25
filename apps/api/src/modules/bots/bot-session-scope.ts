import { Injectable, Optional } from '@nestjs/common';
import { BotMessageContext, BotMiddleware } from './bot-pipeline.js';
import { BotConfigService } from './bot-config.service.js';
import { BotDefinitionView, EventBinding } from './bot-console.types.js';
import { chatContextOf } from './bot-route-match.js';
import { resolvePipelineConfig } from './bot-pipeline-resolve.js';
import { type BotPipelineService } from './bot-pipeline.service.js';
import {
  buildGroupMemberSessionId, groupContextOf, processorFlagsOf, processorOrderOf, stageFlagsOf,
  type GroupContext, type PipelineConfig,
} from './bot-pipeline-config.js';

/**
 * 会话作用域中间件：算出入站消息的会话 ID 并写回消息。
 *
 * 为什么要在管线里算：会话 ID 取决于「群聊上下文是按成员独立还是整群共享」，
 * 而这个开关来自机器人配置（流水线配置 ai.runner.group-context）。
 * 配置在消息处理过程中可能变化，故不能每次现算——入站时算一次并固定，
 * 同一条消息在整条管线里看到的是同一个会话。
 *
 * 口径对齐 LangBot：
 *  - 私聊 → person_<发送者>
 *  - 群聊 + group-context=member（默认）→ groupmember_<len>_<群>_<成员>
 *  - 群聊 + group-context=group → group_<群>
 *
 * 配置来源（对齐 LangBot：路由指向流水线即用该流水线配置）：
 *  - 命中路由 target_type='pipeline' → 实时查独立流水线实体，改流水线无需重存机器人；
 *  - 其余 → bot 定义上的 pipeline_config（既有行为）。
 * 解析结果同时写进 ctx.stages / ctx.processors / ctx.pipelineConfig，
 * 分发阶段据此跑处理器，保证「算会话」与「分发」看的是同一份配置。
 */
@Injectable()
export class SessionScopeMiddleware implements BotMiddleware {
  readonly name = 'sessionScope';

  constructor(
    private readonly cfg: BotConfigService,
    @Optional() private readonly pipelines?: BotPipelineService,
  ) {}

  async handle(ctx: BotMessageContext, next: () => Promise<void>): Promise<void> {
    const match = this.resolveMatch(ctx);
    const def = match?.def ?? this.fallbackBot(ctx);
    const { config, fromPipeline } = await resolvePipelineConfig(
      match?.binding, def?.pipeline_config, this.pipelines,
    );

    ctx.msg.sessionId = this.resolveSessionId(ctx, config);
    // 阶段开关与会话作用域同源：都来自这台机器人生效的流水线配置。
    ctx.stages = stageFlagsOf(config);
    // 处理器编排表（启用 + 顺序）同样来自流水线配置：
    // 分发阶段据此决定谁参与、按什么顺序被调用。
    ctx.processors = {
      flags: processorFlagsOf(config),
      order: processorOrderOf(config),
    };
    // 命中 pipeline 目标且查到了实体：把这份实时配置交给分发阶段复用，
    // 不再把 target_uuid（流水线 id）当处理器 id。查不到时不写，
    // 让分发阶段明确记录 pipeline_not_found。
    if (match?.binding?.target_type === 'pipeline' && fromPipeline) {
      ctx.pipelineMatch = {
        defId: match.def.id,
        bindingId: match.binding.id,
        targetType: match.binding.target_type,
        targetUuid: match.binding.target_uuid,
      };
      ctx.pipelineConfig = config;
    }
    await next();
  }

  /** 当前消息命中的机器人与路由（与分发/策略同口径）。 */
  private resolveMatch(ctx: BotMessageContext): { def: BotDefinitionView; binding: EventBinding } | null {
    const routeCtx = chatContextOf(ctx.msg.rawText, ctx.msg.conversationType, {
      chatId: ctx.msg.conversationId,
      msgType: ctx.msg.msgtype,
    });
    return this.cfg.resolveTargetMatch(ctx.ref, routeCtx);
  }

  /** 没命中路由时的兜底机器人：该凭据分组下任一启用的 bot（保证会话/阶段同一来源）。 */
  private fallbackBot(ctx: BotMessageContext): BotDefinitionView | null {
    return (
      this.cfg
        .listBots()
        .find((b) => b.enable && this.cfg.credentialsRefOf(b.id) === ctx.ref) || null
    );
  }

  /** 算出会话 ID（群聊范围取自实时生效配置）。 */
  private resolveSessionId(ctx: BotMessageContext, config: PipelineConfig): string {
    const msg = ctx.msg;
    const sender = msg.senderStaffId || msg.senderId || 'unknown';
    if (msg.conversationType !== '2') return `person_${sender}`;
    const groupId = msg.conversationId || 'unknown';
    const scope: GroupContext = groupContextOf(config);
    if (scope === 'group') return `group_${groupId}`;
    return buildGroupMemberSessionId(groupId, sender);
  }
}
