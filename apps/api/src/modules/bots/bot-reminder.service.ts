import { Injectable, Logger, OnModuleInit } from '@nestjs/common';
import { PgService } from '../pg/pg.service.js';
import { nextCronTime, parseCron } from './bot-reminder.cron.js';

const TABLE = 'bot_reminder';

/** 调度方式（对齐 LangBot 的 schedule_type）。 */
export type BotReminderScheduleType = 'once' | 'interval' | 'cron';

/** 状态（对齐 LangBot 的 schedule status）。 */
export type BotReminderStatus = 'active' | 'paused' | 'completed' | 'archived';

/** 一条会话提醒。 */
export interface BotReminderRecord {
  id: string;
  bot_id: string;
  bot_name: string;
  /** 归属会话（person_<用户> / group_<群> / groupmember_...）。 */
  session_id: string;
  /** 投递目标类型。 */
  target_type: 'person' | 'group';
  /** 投递目标 id（人 id / 群 id）。 */
  target_id: string;
  /** 提醒名称。 */
  name: string;
  /** 到点时交给机器人的内容。 */
  message: string;
  schedule_type: BotReminderScheduleType;
  cron_expression: string | null;
  interval_seconds: number | null;
  /** 仅一次：触发时刻。 */
  run_at: string | null;
  timezone: string;
  status: BotReminderStatus;
  /** 下次触发时刻（ISO）。 */
  next_run_at: string | null;
  last_run_at: string | null;
  /** 最近一次执行结果：sent / processed / failed。 */
  last_run_status: string | null;
  last_run_detail: string | null;
  created_at: string;
  updated_at: string;
}

/** 创建提醒的参数。 */
export interface BotReminderInput {
  botId: string;
  botName?: string;
  sessionId: string;
  targetType: 'person' | 'group';
  targetId: string;
  name: string;
  message: string;
  scheduleType: BotReminderScheduleType;
  cronExpression?: string | null;
  intervalSeconds?: number | null;
  runAt?: string | null;
  timezone?: string;
}

/**
 * 会话提醒仓库（对齐 LangBot 的 conversation 调度任务）。
 *
 * 上游的会话提醒是 scheduled_tasks 表里 owner_type='conversation' 的任务，
 * 会话监控页只读展示并可归档（见 upstream web/src/app/home/schedules/ChatReminders.tsx）。
 * 本项目没有独立的调度页，故在机器人模块内自带一套最小闭环：
 * 存储 → 到点投递 → 列表 / 新建 / 取消。
 *
 * 双写：内存 Map（进程内快查）+ PG 表（重启后仍在）。
 */
@Injectable()
export class BotReminderService implements OnModuleInit {
  private readonly logger = new Logger(BotReminderService.name);
  private readonly byId = new Map<string, BotReminderRecord>();
  private readonly maxEntries = 2000;
  private seq = 0;

  constructor(private readonly pg: PgService) {}

  async onModuleInit(): Promise<void> {
    if (!this.pg.isEnabled) {
      this.logger.warn('PgService 未启用，bot_reminder 不建表，会话提醒仅存内存');
      return;
    }
    await this.pg.query(`
      CREATE TABLE IF NOT EXISTS ${TABLE} (
        id                TEXT PRIMARY KEY,
        bot_id            TEXT NOT NULL,
        bot_name          TEXT,
        session_id        TEXT NOT NULL,
        target_type       TEXT NOT NULL,
        target_id         TEXT NOT NULL,
        name              TEXT NOT NULL,
        message           TEXT NOT NULL DEFAULT '',
        schedule_type     TEXT NOT NULL,
        cron_expression   TEXT,
        interval_seconds  INTEGER,
        run_at            TEXT,
        timezone          TEXT NOT NULL DEFAULT 'Asia/Shanghai',
        status            TEXT NOT NULL DEFAULT 'active',
        next_run_at       TEXT,
        last_run_at       TEXT,
        last_run_status   TEXT,
        last_run_detail   TEXT,
        created_at        TEXT NOT NULL,
        updated_at        TEXT NOT NULL
      )
    `);
    await this.pg.query(
      `CREATE INDEX IF NOT EXISTS idx_bot_reminder_due ON ${TABLE} (status, next_run_at)`,
    );
    await this.pg.query(
      `CREATE INDEX IF NOT EXISTS idx_bot_reminder_session ON ${TABLE} (session_id)`,
    );
  }

  /**
   * 创建提醒。
   *
   * 校验不通过抛错（参数非法不该静默建一条跑不起来的提醒）。
   */
  async create(input: BotReminderInput): Promise<BotReminderRecord> {
    const botId = String(input.botId || '').trim();
    const sessionId = String(input.sessionId || '').trim();
    const targetId = String(input.targetId || '').trim();
    const name = String(input.name || '').trim();
    const message = String(input.message || '').trim();
    if (!botId) throw new Error('缺少机器人 id');
    if (!sessionId) throw new Error('缺少会话 id');
    if (!targetId) throw new Error('缺少投递目标');
    if (!name) throw new Error('提醒名称不能为空');
    if (!message) throw new Error('提醒内容不能为空');
    if (!['person', 'group'].includes(input.targetType)) throw new Error('投递目标类型只能是 person / group');

    const now = new Date();
    const nextRunAt = this.computeNextRun(input, now);
    if (!nextRunAt) throw new Error('无法计算下次运行时间，请检查时间设置');

    const id = `rm-${now.getTime().toString(36)}-${(this.seq++).toString(36)}`;
    const record: BotReminderRecord = {
      id,
      bot_id: botId,
      bot_name: String(input.botName || ''),
      session_id: sessionId,
      target_type: input.targetType,
      target_id: targetId,
      name,
      message,
      schedule_type: input.scheduleType,
      cron_expression: input.cronExpression ? String(input.cronExpression) : null,
      interval_seconds: input.intervalSeconds ? Math.floor(input.intervalSeconds) : null,
      run_at: input.runAt ? String(input.runAt) : null,
      timezone: String(input.timezone || 'Asia/Shanghai'),
      status: 'active',
      next_run_at: nextRunAt,
      last_run_at: null,
      last_run_status: null,
      last_run_detail: null,
      created_at: now.toISOString(),
      updated_at: now.toISOString(),
    };

    this.byId.set(id, record);
    if (this.byId.size > this.maxEntries) {
      const oldest = this.byId.keys().next().value;
      if (oldest) this.byId.delete(oldest);
    }
    await this.persist(record);
    return record;
  }

  /** 提醒列表（按机器人 / 会话过滤；默认只返回未归档的）。 */
  async list(opts: {
    botId?: string;
    sessionId?: string;
    includeArchived?: boolean;
  } = {}): Promise<BotReminderRecord[]> {
    let rows = await this.loadAll();
    if (opts.botId) rows = rows.filter((r) => r.bot_id === opts.botId);
    if (opts.sessionId) rows = rows.filter((r) => r.session_id === opts.sessionId);
    if (!opts.includeArchived) rows = rows.filter((r) => r.status !== 'archived');
    rows.sort((a, b) => {
      const at = a.next_run_at ? Date.parse(a.next_run_at) : Number.MAX_SAFE_INTEGER;
      const bt = b.next_run_at ? Date.parse(b.next_run_at) : Number.MAX_SAFE_INTEGER;
      return at - bt;
    });
    return rows;
  }

  /** 取消（归档）提醒；返回是否命中。 */
  async cancel(botId: string, id: string): Promise<BotReminderRecord | null> {
    const rows = await this.loadAll();
    const hit = rows.find((r) => r.id === id && (!botId || r.bot_id === botId));
    if (!hit) return null;
    const next: BotReminderRecord = {
      ...hit,
      status: 'archived',
      next_run_at: null,
      updated_at: new Date().toISOString(),
    };
    this.byId.set(next.id, next);
    await this.persist(next);
    return next;
  }

  /** 到点的提醒（status=active 且 next_run_at 已到）。 */
  async due(now = new Date()): Promise<BotReminderRecord[]> {
    const rows = await this.loadAll();
    const ts = now.getTime();
    return rows.filter((r) => {
      if (r.status !== 'active' || !r.next_run_at) return false;
      const at = Date.parse(r.next_run_at);
      return Number.isFinite(at) && at <= ts;
    });
  }

  /**
   * 记录一次执行结果，并推进到下一次。
   *
   * status：sent（已发到会话）/ processed（走本项目的入站降级链路）/ failed。
   */
  async markRun(
    id: string,
    result: { status: string; detail?: string; nextRunAt?: string | null },
  ): Promise<BotReminderRecord | null> {
    const rows = await this.loadAll();
    const hit = rows.find((r) => r.id === id);
    if (!hit) return null;
    const now = new Date().toISOString();
    const next: BotReminderRecord = {
      ...hit,
      status: hit.schedule_type === 'once' ? 'completed' : hit.status,
      last_run_at: now,
      last_run_status: result.status,
      last_run_detail: result.detail ? String(result.detail).slice(0, 500) : null,
      next_run_at: result.nextRunAt ?? (hit.schedule_type === 'once' ? null : hit.next_run_at),
      updated_at: now,
    };
    this.byId.set(next.id, next);
    await this.persist(next);
    return next;
  }

  /** 计算下次运行时间；无法计算时返回 null。 */
  computeNextRun(input: BotReminderInput, from: Date): string | null {
    if (input.scheduleType === 'once') {
      const at = input.runAt ? Date.parse(input.runAt) : NaN;
      if (!Number.isFinite(at)) return null;
      // 仅一次的提醒必须指向未来，否则没有意义。
      return at > from.getTime() ? new Date(at).toISOString() : null;
    }
    if (input.scheduleType === 'interval') {
      const seconds = Math.floor(Number(input.intervalSeconds) || 0);
      if (seconds < 60) return null;
      return new Date(from.getTime() + seconds * 1000).toISOString();
    }
    const spec = parseCron(String(input.cronExpression || ''));
    if (!spec) return null;
    const next = nextCronTime(spec, from, String(input.timezone || 'Asia/Shanghai'));
    return next ? next.toISOString() : null;
  }

  /** 读全部记录：优先 PG，并合并内存里 PG 还没写进去的记录。 */
  private async loadAll(): Promise<BotReminderRecord[]> {
    const memory = [...this.byId.values()];
    if (this.pg.isEnabled) {
      try {
        const rows = await this.pg.query<Record<string, string | number | null>>(
          `SELECT id, bot_id, bot_name, session_id, target_type, target_id, name, message,
                  schedule_type, cron_expression, interval_seconds, run_at, timezone,
                  status, next_run_at, last_run_at, last_run_status, last_run_detail,
                  created_at, updated_at
           FROM ${TABLE}`,
        );
        const fromPg = (rows || []).map((r) => ({
          id: String(r.id),
          bot_id: String(r.bot_id),
          bot_name: r.bot_name ? String(r.bot_name) : '',
          session_id: String(r.session_id),
          target_type: String(r.target_type) as 'person' | 'group',
          target_id: String(r.target_id),
          name: String(r.name),
          message: String(r.message || ''),
          schedule_type: String(r.schedule_type) as BotReminderScheduleType,
          cron_expression: r.cron_expression ? String(r.cron_expression) : null,
          interval_seconds: r.interval_seconds ? Number(r.interval_seconds) : null,
          run_at: r.run_at ? String(r.run_at) : null,
          timezone: r.timezone ? String(r.timezone) : 'Asia/Shanghai',
          status: String(r.status) as BotReminderStatus,
          next_run_at: r.next_run_at ? String(r.next_run_at) : null,
          last_run_at: r.last_run_at ? String(r.last_run_at) : null,
          last_run_status: r.last_run_status ? String(r.last_run_status) : null,
          last_run_detail: r.last_run_detail ? String(r.last_run_detail) : null,
          created_at: String(r.created_at),
          updated_at: String(r.updated_at),
        }));
        const seen = new Set(fromPg.map((r) => r.id));
        return [...fromPg, ...memory.filter((r) => !seen.has(r.id))];
      } catch (e) {
        this.logger.warn(`读取 bot_reminder 失败，回落内存：${(e as Error).message}`);
      }
    }
    return memory;
  }

  /** 写库（upsert）；失败只记日志，内存里已经是最新的。 */
  private async persist(record: BotReminderRecord): Promise<void> {
    if (!this.pg.isEnabled) return;
    try {
      await this.pg.query(
        `INSERT INTO ${TABLE}
           (id, bot_id, bot_name, session_id, target_type, target_id, name, message,
            schedule_type, cron_expression, interval_seconds, run_at, timezone,
            status, next_run_at, last_run_at, last_run_status, last_run_detail,
            created_at, updated_at)
         VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,$17,$18,$19,$20)
         ON CONFLICT (id) DO UPDATE SET
           status=EXCLUDED.status, next_run_at=EXCLUDED.next_run_at,
           last_run_at=EXCLUDED.last_run_at, last_run_status=EXCLUDED.last_run_status,
           last_run_detail=EXCLUDED.last_run_detail, updated_at=EXCLUDED.updated_at`,
        [
          record.id, record.bot_id, record.bot_name, record.session_id,
          record.target_type, record.target_id, record.name, record.message,
          record.schedule_type, record.cron_expression, record.interval_seconds,
          record.run_at, record.timezone, record.status, record.next_run_at,
          record.last_run_at, record.last_run_status, record.last_run_detail,
          record.created_at, record.updated_at,
        ],
      );
    } catch (e) {
      this.logger.warn(`写入 bot_reminder 失败（内存已记）：${(e as Error).message}`);
    }
  }
}
