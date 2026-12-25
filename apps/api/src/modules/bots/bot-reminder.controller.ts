import { Body, Controller, Delete, Get, Param, Post, Query } from '@nestjs/common';
import { RequirePerm } from '../../common/decorators/require-perm.decorator.js';
import { BotReminderService, BotReminderScheduleType } from './bot-reminder.service.js';
import { BotReminderScheduler } from './bot-reminder.scheduler.js';
import { BotConfigService } from './bot-config.service.js';

/**
 * 会话提醒端点（对齐 LangBot 的 conversation 调度任务 + ChatReminders 入口）。
 *
 * 上游的提醒是 scheduled_tasks 表里 owner_type='conversation' 的任务：
 * 会话监控页只读展示与取消，创建在调度页。本项目没有调度页，
 * 故这里把「列表 / 新建 / 取消 / 立即执行」放在机器人模块内自成闭环。
 */
@Controller('api/bot/bots/:id/reminders')
export class BotReminderController {
  constructor(
    private readonly reminders: BotReminderService,
    private readonly scheduler: BotReminderScheduler,
    private readonly cfg: BotConfigService,
  ) {}

  /** 提醒列表（可按会话过滤）。 */
  @RequirePerm('admin:bot')
  @Get()
  async list(@Param('id') id: string, @Query('session_id') sessionId?: string) {
    const rows = await this.reminders.list({
      botId: String(id),
      sessionId: sessionId ? String(sessionId) : undefined,
    });
    return { ok: true, reminders: rows, total: rows.length };
  }

  /** 新建一条提醒。 */
  @RequirePerm('admin:bot')
  @Post()
  async create(
    @Param('id') id: string,
    @Body()
    body: {
      session_id?: string;
      sessionId?: string;
      name?: string;
      message?: string;
      schedule_type?: string;
      scheduleType?: string;
      cron_expression?: string;
      cronExpression?: string;
      interval_seconds?: number;
      intervalSeconds?: number;
      run_at?: string;
      runAt?: string;
      timezone?: string;
    },
  ) {
    const botId = String(id || '').trim();
    const def = this.cfg.getBot(botId);
    if (!def) return { ok: false, error: '机器人不存在' };
    const sessionId = String(body?.session_id ?? body?.sessionId ?? '').trim();
    const target = sessionTargetOf(sessionId);
    if (!target) return { ok: false, error: '无法从会话 id 解析投递目标' };
    const scheduleType = String(
      body?.schedule_type ?? body?.scheduleType ?? 'once',
    ) as BotReminderScheduleType;
    if (!['once', 'interval', 'cron'].includes(scheduleType)) {
      return { ok: false, error: 'schedule_type 只能是 once / interval / cron' };
    }
    try {
      const record = await this.reminders.create({
        botId,
        botName: def.name,
        sessionId,
        targetType: target.target_type,
        targetId: target.target_id,
        name: String(body?.name || ''),
        message: String(body?.message || ''),
        scheduleType,
        cronExpression: body?.cron_expression ?? body?.cronExpression ?? null,
        intervalSeconds: body?.interval_seconds ?? body?.intervalSeconds ?? null,
        runAt: body?.run_at ?? body?.runAt ?? null,
        timezone: body?.timezone,
      });
      return { ok: true, reminder: record };
    } catch (e) {
      return { ok: false, error: (e as Error).message };
    }
  }

  /** 取消（归档）一条提醒。 */
  @RequirePerm('admin:bot')
  @Delete(':uuid')
  async cancel(@Param('id') id: string, @Param('uuid') uuid: string) {
    const record = await this.reminders.cancel(String(id), String(uuid));
    if (!record) return { ok: false, error: '提醒不存在' };
    return { ok: true, reminder: record };
  }

  /** 立即执行一次（验证提醒确实能跑通）。 */
  @RequirePerm('admin:bot')
  @Post(':uuid/run')
  async run(@Param('id') id: string, @Param('uuid') uuid: string) {
    const rows = await this.reminders.list({ botId: String(id) });
    const record = rows.find((r) => r.id === String(uuid));
    if (!record) return { ok: false, error: '提醒不存在' };
    const result = await this.scheduler.runReminder(record);
    return { ok: result.status === 'sent', status: result.status, detail: result.detail };
  }
}

/**
 * 会话 id → 投递目标（对齐前端 sessionTarget 与上游 schedules/helpers.ts）。
 *
 *  - groupmember_<len>_<群 id>_<成员 id> → 群（目标是整群）
 *  - group_<群 id> → 群
 *  - person_<用户 id> → 人
 */
export function sessionTargetOf(sessionId: string): { target_type: 'person' | 'group'; target_id: string } | null {
  const id = String(sessionId || '');
  if (id.startsWith('groupmember_')) {
    const rest = id.slice('groupmember_'.length);
    const separator = rest.indexOf('_');
    if (separator <= 0) return null;
    const length = Number(rest.slice(0, separator));
    const chars = Array.from(rest.slice(separator + 1));
    if (!Number.isInteger(length) || chars[length] !== '_') return null;
    return { target_type: 'group', target_id: chars.slice(0, length).join('') };
  }
  const plain = /^(group|person)_(.+)$/.exec(id);
  return plain ? { target_type: plain[1] as 'person' | 'group', target_id: plain[2] } : null;
}
