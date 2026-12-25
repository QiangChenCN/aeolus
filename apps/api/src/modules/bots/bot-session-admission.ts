import { Injectable } from '@nestjs/common';
import { randomUUID } from 'crypto';
import { BotMessageContext, BotMiddleware, stageEnabled } from './bot-pipeline.js';
import { BotRunService } from './bot-run.service.js';
import { BotDiagnosticsService } from './bot-diagnostics.service.js';
import { sessionIdOf } from './bot-policy.js';

/**
 * 会话忙提示文案（逐字对齐 LangBot 的 zh_Hans.json：
 * "A session task is running. This message was not applied. Please retry when it finishes."）。
 */
export const SESSION_BUSY_TEXT = '会话正在执行任务，本条消息未处理。请等任务完成后重试。';

/**
 * 会话准入中间件（对齐 LangBot 的 SessionAdmission / SessionBusy）。
 *
 * 语义：同一个会话上同时只允许一个任务在跑。后到的消息不做处理，
 * 直接回一句「会话忙」，等前一个任务结束再重试。
 *
 * 为什么必须有：同一会话的并发处理会互相踩踏——模型上下文交错、
 * 回复顺序错乱、清空上下文时把正在用的上下文删掉。
 *
 * 在途判定不是靠内存计数，而是靠执行台账（BotRunService）：
 * 进程重启后仍能认出「上一轮遗留的在途任务」。
 */
@Injectable()
export class SessionAdmissionMiddleware implements BotMiddleware {
  readonly name = 'sessionAdmission';

  constructor(
    private readonly runs: BotRunService,
    private readonly diag: BotDiagnosticsService,
  ) {}

  async handle(ctx: BotMessageContext, next: () => Promise<void>): Promise<void> {
    const sessionId = sessionIdOf(ctx.msg);
    // 准入阶段可关：关掉后不再做「会话忙」拦截（同一会话的消息会并发处理）。
    // 执行台账照常登记——那是运行历史，不该因为关掉拦截就不记了。
    if (stageEnabled(ctx, 'admission') && await this.runs.isBusy(sessionId)) {
      ctx.reply = { kind: 'text', content: SESSION_BUSY_TEXT, state: 'error' };
      this.diag.record('busy', '会话正在执行任务，本条消息未处理', {
        channel: ctx.ref,
        ref: ctx.ref,
        sessionId,
        detail: { session: sessionId },
      });
      return;
    }

    const runId = randomUUID();
    await this.runs.begin({
      runId,
      sessionId,
      conversationId: ctx.msg.conversationId,
    });
    try {
      await next();
      const route = ctx.metadata.routeRoute as { botId?: string } | undefined;
      await this.runs.finish(runId, 'succeeded', '', route?.botId || '');
    } catch (e) {
      await this.runs.finish(runId, 'failed', (e as Error).message);
      throw e;
    }
  }
}
