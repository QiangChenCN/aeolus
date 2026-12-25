import { Inject, Injectable, Logger, OnModuleDestroy, OnModuleInit } from '@nestjs/common';
import { BotReminderService } from './bot-reminder.service.js';
import { BotConfigService, normalizeChannelType } from './bot-config.service.js';
import { BotRegistryService } from './bot-registry.service.js';
import { BotDiagnosticsService } from './bot-diagnostics.service.js';
import { ChannelGateway, GATEWAYS } from './channel.interface.js';
import { IncomingMessage } from './bot.interface.js';

/** 轮询间隔（毫秒）。 */
const TICK_MS = 30_000;

/**
 * 会话提醒调度器：到点把提醒交给机器人，并尽量发回会话。
 *
 * 投递路径（按优先级）：
 *  1. 渠道支持主动发送（当前只有钉钉实现了）→ 先让机器人按平时的路由处理这条提醒，
 *     再把它的回复通过渠道的主动发送接口发到会话。这是上游「在聊天里说话」的口径。
 *  2. 渠道不支持主动发送 → 仍然跑一遍机器人的真实处理链路（会话里会留下这次处理记录），
 *     但如实标注为 processed 而不是 sent，不谎称消息已送达。
 *
 * 上游的 scheduled_tasks 有完整的 reconciler / 时区 / 补跑策略；本项目只实现
 * 「到点触发 → 一次执行 → 推进下次」这条最小闭环，能力差异在注释里写明。
 */
@Injectable()
export class BotReminderScheduler implements OnModuleInit, OnModuleDestroy {
  private readonly logger = new Logger(BotReminderScheduler.name);
  private timer?: ReturnType<typeof setInterval>;
  /** 防止上一轮没跑完时叠加执行。 */
  private running = false;

  constructor(
    private readonly reminders: BotReminderService,
    private readonly cfg: BotConfigService,
    private readonly registry: BotRegistryService,
    private readonly diag: BotDiagnosticsService,
    @Inject(GATEWAYS) private readonly gateways: ChannelGateway[],
  ) {}

  onModuleInit(): void {
    this.timer = setInterval(() => {
      void this.tick();
    }, TICK_MS);
    // 不阻塞进程退出。
    this.timer.unref?.();
    this.logger.log(`会话提醒调度器已启动（每 ${Math.round(TICK_MS / 1000)} 秒检查一次）`);
  }

  onModuleDestroy(): void {
    if (this.timer) clearInterval(this.timer);
    this.timer = undefined;
  }

  /** 检查一次到期提醒并执行。 */
  async tick(now = new Date()): Promise<void> {
    if (this.running) return;
    this.running = true;
    try {
      const due = await this.reminders.due(now);
      for (const reminder of due) {
        await this.runReminder(reminder, now);
      }
    } catch (e) {
      this.logger.warn(`检查到期提醒失败：${(e as Error).message}`);
    } finally {
      this.running = false;
    }
  }

  /**
   * 执行一条提醒。
   *
   * 返回执行结果（sent / processed / failed），调度器据此写回运行记录。
   */
  async runReminder(
    reminder: { id: string; bot_id: string; session_id: string; target_type: 'person' | 'group'; target_id: string; message: string; name: string; schedule_type: 'once' | 'interval' | 'cron'; cron_expression: string | null; interval_seconds: number | null; run_at: string | null; timezone?: string | null },
    now = new Date(),
  ): Promise<{ status: string; detail: string }> {
    const def = this.cfg.getBot(reminder.bot_id);
    const ref = def ? this.cfg.credentialsRefOf(reminder.bot_id) : undefined;
    // 无论这次成功还是失败，都要把下次运行时间推进，否则到点的提醒会在每个 tick 重复触发。
    const nextRunAt = this.nextRunAt(reminder, now);
    if (!def || !ref) {
      const detail = def ? '机器人没有绑定凭据分组' : '机器人不存在或已被删除';
      await this.reminders.markRun(reminder.id, { status: 'failed', detail, nextRunAt });
      return { status: 'failed', detail };
    }

    // 1. 让机器人按平时的路由处理这条提醒（与用户发消息走同一条管线）。
    let replyText = '';
    let dispatchError = '';
    try {
      const reply = await this.registry.dispatch(this.toIncoming(reminder), ref);
      replyText = String(reply?.content || '').trim();
    } catch (e) {
      dispatchError = (e as Error).message || String(e);
    }

    // 2. 有主动发送能力的渠道 → 把回复发回会话。
    const gateway = this.gateways.find(
      (g) => g.channel === normalizeChannelType(def.adapter),
    );
    if (dispatchError) {
      const detail = `机器人处理提醒失败：${dispatchError}`;
      await this.reminders.markRun(reminder.id, { status: 'failed', detail, nextRunAt });
      return { status: 'failed', detail };
    }
    if (!replyText) {
      const detail = '机器人没有产出回复，无法发送';
      await this.reminders.markRun(reminder.id, { status: 'failed', detail, nextRunAt });
      return { status: 'failed', detail };
    }
    if (!gateway?.sendMessage) {
      const detail = `渠道 ${def.adapter} 不支持主动发送，本次只在会话里留下了处理记录`;
      await this.reminders.markRun(reminder.id, { status: 'processed', detail, nextRunAt });
      return { status: 'processed', detail };
    }

    const sent = await gateway.sendMessage({
      ref,
      targetType: reminder.target_type,
      targetId: reminder.target_id,
      text: replyText,
      title: reminder.name,
    });
    if (!sent.ok) {
      await this.reminders.markRun(reminder.id, { status: 'failed', detail: sent.detail, nextRunAt });
      return { status: 'failed', detail: sent.detail };
    }
    this.diag.record('message-out', `会话提醒已发送：${reminder.name}`, {
      channel: def.adapter,
      ref,
      botId: reminder.bot_id,
      sessionId: reminder.session_id,
      detail: { reminderId: reminder.id, target: reminder.target_id },
    });
    await this.reminders.markRun(reminder.id, { status: 'sent', detail: sent.detail, nextRunAt });
    return { status: 'sent', detail: sent.detail };
  }

  /**
   * 把提醒包装成一条入站消息。
   *
   * 与推送 webhook 的投递口径一致（见 BotPushDeliveryService）：
   * 消息由机器人当成「这条会话里新来的一条消息」处理，回复再发回同一个会话。
   */
  private toIncoming(reminder: { target_type: 'person' | 'group'; target_id: string; message: string; id: string }): IncomingMessage {
    return {
      rawText: reminder.message,
      conversationId: reminder.target_id,
      msgId: `reminder:${reminder.id}`,
      senderNick: '',
      senderStaffId: reminder.target_id,
      sessionWebhook: '',
      robotCode: '',
      msgtype: 'text',
      conversationType: reminder.target_type === 'group' ? '2' : '1',
      senderId: reminder.target_id,
      senderCorpId: '',
      rawEvent: {
        type: 'Reminder',
        adapter: 'reminder',
        data: { reminderId: reminder.id, text: reminder.message },
      },
    };
  }

  /** 计算下一次运行时间（调度器与手动执行共用同一套口径）。 */
  nextRunAt(reminder: {
    schedule_type: 'once' | 'interval' | 'cron';
    cron_expression: string | null;
    interval_seconds: number | null;
    run_at: string | null;
    timezone?: string | null;
  }, from = new Date()): string | null {
    return this.reminders.computeNextRun(
      {
        botId: '',
        sessionId: '',
        targetType: 'person',
        targetId: '',
        name: '',
        message: '',
        scheduleType: reminder.schedule_type,
        cronExpression: reminder.cron_expression,
        intervalSeconds: reminder.interval_seconds,
        runAt: reminder.run_at,
        timezone: reminder.timezone ?? undefined,
      },
      from,
    );
  }
}
