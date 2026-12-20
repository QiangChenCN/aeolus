import { Injectable } from '@nestjs/common';
import { BotMessageContext, BotMiddleware } from './bot-pipeline';
import { BotConfigService } from './bot-config.service';
import { BotDefinitionView } from './bot-console.types';
import { chatContextOf } from './bot-route-match';
import {
  buildGroupMemberSessionId, groupContextOf, processorFlagsOf, processorOrderOf, stageFlagsOf,
  type GroupContext,
} from './bot-pipeline-config';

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
 */
@Injectable()
export class SessionScopeMiddleware implements BotMiddleware {
  readonly name = 'sessionScope';

  constructor(private readonly cfg: BotConfigService) {}

  async handle(ctx: BotMessageContext, next: () => Promise<void>): Promise<void> {
    const def = this.resolveBot(ctx);
    ctx.msg.sessionId = this.resolveSessionId(ctx, def);
    // 阶段开关与会话作用域同源：都来自这台机器人生效的流水线配置。
    ctx.stages = stageFlagsOf(def?.pipeline_config);
    // 处理器编排表（启用 + 顺序）同样来自流水线配置：
    // 分发阶段据此决定谁参与、按什么顺序被调用。
    ctx.processors = {
      flags: processorFlagsOf(def?.pipeline_config),
      order: processorOrderOf(def?.pipeline_config),
    };
    await next();
  }

  /** 当前消息生效的机器人定义（与会话归属同一套取法）。 */
  private resolveBot(ctx: BotMessageContext): BotDefinitionView | null {
    const routeCtx = chatContextOf(ctx.msg.rawText, ctx.msg.conversationType, {
      chatId: ctx.msg.conversationId,
      msgType: ctx.msg.msgtype,
    });
    // 先按命中的路由找 bot，找不到就退回该凭据分组下任一启用的 bot——
    // 保证会话作用域与阶段开关说的是同一个机器人。
    return (
      this.cfg.resolveTargetBot(ctx.ref, routeCtx) ||
      this.cfg
        .listBots()
        .find((b) => b.enable && this.cfg.credentialsRefOf(b.id) === ctx.ref) ||
      null
    );
  }

  /** 解析当前消息的会话作用域配置。 */
  private groupContextOf(ctx: BotMessageContext): GroupContext {
    return groupContextOf(this.resolveBot(ctx)?.pipeline_config);
  }

  /** 算出会话 ID。 */
  private resolveSessionId(ctx: BotMessageContext, def?: BotDefinitionView | null): string {
    const msg = ctx.msg;
    const sender = msg.senderStaffId || msg.senderId || 'unknown';
    if (msg.conversationType !== '2') return `person_${sender}`;
    const groupId = msg.conversationId || 'unknown';
    const scope = def
      ? groupContextOf(def.pipeline_config)
      : this.groupContextOf(ctx);
    if (scope === 'group') return `group_${groupId}`;
    return buildGroupMemberSessionId(groupId, sender);
  }
}
