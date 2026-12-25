import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import { BotConfigService } from './bot-config.service.js';
import { BotDiagnosticsService } from './bot-diagnostics.service.js';
import { BotRegistryService } from './bot-registry.service.js';
import { BotReminderService } from './bot-reminder.service.js';
import { BotReminderScheduler } from './bot-reminder.scheduler.js';
import { sessionTargetOf } from './bot-reminder.controller.js';
import { nextCronTime, parseCron } from './bot-reminder.cron.js';
import { ChannelGateway, ProactiveSendParams, ProactiveSendResult } from './channel.interface.js';

/**
 * 会话级定时提醒（对齐 LangBot 的 conversation 调度任务 + ChatReminders 入口）。
 *
 * 这里的重点是「真的会到点、真的会投递」：
 * 时间算得对不对、到点后有没有真的调用渠道的主动发送、失败时有没有如实记录。
 */
describe('会话级定时提醒', () => {
  /* ── cron 解析 ───────────────────────────────────────── */

  it('解析标准 5 段 cron', () => {
    const spec = parseCron('0 9 * * 1-5');
    expect(spec).not.toBeNull();
    expect([...(spec!.minutes)]).toEqual([0]);
    expect([...(spec!.hours)]).toEqual([9]);
    expect(spec!.daysOfWeek.has(1)).toBe(true);
    expect(spec!.daysOfWeek.has(6)).toBe(false);
    expect(spec!.domRestricted).toBe(false);
    expect(spec!.dowRestricted).toBe(true);
  });

  it('支持步进与列表', () => {
    const spec = parseCron('*/15 0,12 * * *');
    expect([...(spec!.minutes)].sort((a, b) => a - b)).toEqual([0, 15, 30, 45]);
    expect([...(spec!.hours)].sort((a, b) => a - b)).toEqual([0, 12]);
  });

  it('星期 7 归一到周日', () => {
    const spec = parseCron('0 0 * * 7');
    expect(spec!.daysOfWeek.has(0)).toBe(true);
    expect(spec!.daysOfWeek.has(7)).toBe(false);
  });

  it('非法表达式返回 null（不猜、不兜底）', () => {
    expect(parseCron('')).toBeNull();
    expect(parseCron('0 9 * *')).toBeNull();
    expect(parseCron('0 9 * * abc')).toBeNull();
    expect(parseCron('99 9 * * *')).toBeNull();
    expect(parseCron('0 9 30 2 *')).not.toBeNull();
  });

  it('算出下一次触发时间（工作日 9 点）', () => {
    const spec = parseCron('0 9 * * 1-5')!;
    // 2026-01-03 是周六 → 下一次是周一 2026-01-05 09:00
    const next = nextCronTime(spec, new Date('2026-01-03T10:00:00'));
    expect(next?.toISOString()).toBe(new Date('2026-01-05T09:00:00').toISOString());
  });

  it('同一分钟内不重复触发', () => {
    const spec = parseCron('30 8 * * *')!;
    const next = nextCronTime(spec, new Date('2026-01-03T08:30:10'));
    expect(next?.getHours()).toBe(8);
    expect(next?.getMinutes()).toBe(30);
    expect(next!.getTime()).toBeGreaterThan(new Date('2026-01-03T08:30:10').getTime());
  });

  /* ── 时区 ─────────────────────────────────────────────── */

  it('按目标时区的墙上时间求下一次触发时间', () => {
    const spec = parseCron('0 9 * * *')!;
    const from = new Date('2026-01-03T00:00:00Z');
    // 上海 UTC+8：此刻当地是 08:00 → 当天 09:00 当地 = 01:00 UTC
    expect(nextCronTime(spec, from, 'Asia/Shanghai')?.toISOString())
      .toBe('2026-01-03T01:00:00.000Z');
    // UTC：当地就是 00:00 → 当天 09:00 UTC
    expect(nextCronTime(spec, from, 'UTC')?.toISOString())
      .toBe('2026-01-03T09:00:00.000Z');
    // 纽约冬季 UTC-5：此刻当地是前一天 19:00 → 次日 09:00 当地 = 14:00 UTC
    expect(nextCronTime(spec, from, 'America/New_York')?.toISOString())
      .toBe('2026-01-03T14:00:00.000Z');
  });

  it('星期几按目标时区判定，而不是按 UTC', () => {
    const spec = parseCron('0 9 * * 1-5')!;
    // UTC 是周日 20:00；上海已经是周一 04:00（工作日）
    const from = new Date('2026-01-04T20:00:00Z');
    expect(nextCronTime(spec, from, 'Asia/Shanghai')?.toISOString())
      .toBe('2026-01-05T01:00:00.000Z');
    // UTC 口径下周日不触发，要等到下周一
    expect(nextCronTime(spec, from, 'UTC')?.toISOString())
      .toBe('2026-01-05T09:00:00.000Z');
  });

  it('夏令时切换期按当地墙上时间求值', () => {
    const spec = parseCron('0 9 * * *')!;
    // 2026-07-03 00:00 UTC → 纽约当地是 07-02 20:00（夏令时 UTC-4）→ 07-03 09:00 当地 = 13:00 UTC
    expect(nextCronTime(spec, new Date('2026-07-03T00:00:00Z'), 'America/New_York')?.toISOString())
      .toBe('2026-07-03T13:00:00.000Z');
  });

  it('时区非法时退化成 UTC，不抛错', () => {
    const spec = parseCron('0 9 * * *')!;
    const from = new Date('2026-01-03T00:00:00Z');
    expect(nextCronTime(spec, from, 'Not/AZone')?.toISOString())
      .toBe('2026-01-03T09:00:00.000Z');
  });

  /* ── 会话 id → 投递目标 ──────────────────────────────── */

  it('会话 id 解析投递目标', () => {
    expect(sessionTargetOf('group_g1')).toEqual({ target_type: 'group', target_id: 'g1' });
    expect(sessionTargetOf('person_u2')).toEqual({ target_type: 'person', target_id: 'u2' });
    expect(sessionTargetOf('groupmember_2_g1_u2')).toEqual({ target_type: 'group', target_id: 'g1' });
    expect(sessionTargetOf('乱写的')).toBeNull();
  });

  /* ── 服务 ───────────────────────────────────────────── */

  const newService = () =>
    new BotReminderService({ isEnabled: false, query: async () => [] } as never);

  const baseInput = {
    botId: 'bot-a',
    botName: '机器人A',
    sessionId: 'group_g1',
    targetType: 'group' as const,
    targetId: 'g1',
    name: '周会提醒',
    message: '周会马上开始，请准备汇报。',
    scheduleType: 'once' as const,
  };

  it('仅一次的提醒必须指向未来', async () => {
    const svc = newService();
    const future = new Date(Date.now() + 60_000).toISOString();
    const record = await svc.create({ ...baseInput, runAt: future });
    expect(record.next_run_at).toBeTruthy();
    await expect(svc.create({ ...baseInput, runAt: new Date(Date.now() - 1000).toISOString() }))
      .rejects.toThrow('无法计算下次运行时间');
  });

  it('间隔提醒按间隔推进；小于 1 分钟不建', async () => {
    const svc = newService();
    const record = await svc.create({ ...baseInput, scheduleType: 'interval', intervalSeconds: 600 });
    expect(record.next_run_at).toBeTruthy();
    await expect(svc.create({ ...baseInput, scheduleType: 'interval', intervalSeconds: 30 }))
      .rejects.toThrow();
  });

  it('cron 提醒算出下次时间；表达式非法直接报错', async () => {
    const svc = newService();
    const record = await svc.create({
      ...baseInput, scheduleType: 'cron', cronExpression: '0 9 * * 1-5',
    });
    expect(record.next_run_at).toBeTruthy();
    await expect(svc.create({
      ...baseInput, scheduleType: 'cron', cronExpression: '不是 cron',
    })).rejects.toThrow('无法计算下次运行时间');
  });

  it('cron 提醒按创建时指定的时区计算下次时间', () => {
    const svc = newService();
    const from = new Date('2026-01-03T00:00:00Z');
    const shanghai = svc.computeNextRun({
      ...baseInput, scheduleType: 'cron', cronExpression: '0 9 * * *', timezone: 'Asia/Shanghai',
    }, from);
    const utc = svc.computeNextRun({
      ...baseInput, scheduleType: 'cron', cronExpression: '0 9 * * *', timezone: 'UTC',
    }, from);
    expect(shanghai).toBe('2026-01-03T01:00:00.000Z');
    expect(utc).toBe('2026-01-03T09:00:00.000Z');
  });

  it('必填项缺失时拒绝创建', async () => {
    const svc = newService();
    await expect(svc.create({ ...baseInput, name: '  ' })).rejects.toThrow('提醒名称不能为空');
    await expect(svc.create({ ...baseInput, message: '' })).rejects.toThrow('提醒内容不能为空');
    await expect(svc.create({ ...baseInput, targetId: '' })).rejects.toThrow('缺少投递目标');
  });

  it('列表按会话过滤，取消后不再出现在默认列表里', async () => {
    const svc = newService();
    const runAt = new Date(Date.now() + 60_000).toISOString();
    const a = await svc.create({ ...baseInput, sessionId: 'group_g1', runAt });
    await svc.create({ ...baseInput, sessionId: 'group_g2', runAt });

    expect((await svc.list({ sessionId: 'group_g1' })).length).toBe(1);
    const cancelled = await svc.cancel('bot-a', a.id);
    expect(cancelled?.status).toBe('archived');
    expect((await svc.list({ sessionId: 'group_g1' })).length).toBe(0);
    expect((await svc.list({ sessionId: 'group_g1', includeArchived: true })).length).toBe(1);
  });

  it('只有到点且未取消的提醒才会被取出执行', async () => {
    const svc = newService();
    const past = new Date(Date.now() - 1000).toISOString();
    // 间隔提醒：建好后把下次时间挪到过去，制造一条已到点的记录。
    const due = await svc.create({ ...baseInput, scheduleType: 'interval', intervalSeconds: 600 });
    await svc.markRun(due.id, { status: 'sent', detail: 'x', nextRunAt: past });
    const notYet = await svc.create({
      ...baseInput, sessionId: 'group_g2', scheduleType: 'interval', intervalSeconds: 600,
    });

    const dueList = await svc.due();
    expect(dueList.map((r) => r.id)).toContain(due.id);
    expect(dueList.map((r) => r.id)).not.toContain(notYet.id);

    // 取消后不再到期
    await svc.cancel('bot-a', due.id);
    expect((await svc.due()).map((r) => r.id)).not.toContain(due.id);
  });

  it('执行后记录结果并推进下次时间', async () => {
    const svc = newService();
    const record = await svc.create({
      ...baseInput, scheduleType: 'interval', intervalSeconds: 600,
    });
    const next = new Date(Date.now() + 600_000).toISOString();
    const updated = await svc.markRun(record.id, { status: 'sent', detail: '已送达', nextRunAt: next });
    expect(updated?.last_run_status).toBe('sent');
    expect(updated?.last_run_detail).toBe('已送达');
    expect(updated?.next_run_at).toBe(next);
  });

  /* ── 调度器：到点真的投递 ───────────────────────────── */

  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'aeolus-reminder-'));
  const configFile = path.join(root, 'apps', 'api', 'config', 'bot_config.json');
  const nest = { get: (key: string) => (key === 'PROJECT_ROOT' ? root : undefined) } as never;

  const writeConfig = () => {
    fs.mkdirSync(path.dirname(configFile), { recursive: true });
    fs.writeFileSync(configFile, JSON.stringify({
      version: 3,
      botEnabled: true,
      overrides: { 'bot-a': { credentialsRef: 'ding', enabled: true } },
      credentials: [{ id: 'ding', label: '主号', clientId: 'k', secret: 's', enabled: true, type: 'dingtalk' }],
      bots: [{
        id: 'bot-a', name: '机器人A', description: '', adapter: 'dingtalk', enable: true,
        adapter_config: { type: 'dingtalk', clientId: 'k', secret: 's' },
        command_settings: { enabled: true, prefixes: ['/'], builtin: {}, admins: [] },
        event_bindings: [], message_policy: {}, sensitive_words: [],
      }],
    }));
  };

  const makeScheduler = (opts: {
    gateways: ChannelGateway[];
    dispatch?: jest.Mock;
  }) => {
    writeConfig();
    const cfg = new BotConfigService(nest);
    const reminders = newService();
    const registry = { dispatch: opts.dispatch ?? jest.fn() } as unknown as BotRegistryService;
    const scheduler = new BotReminderScheduler(
      reminders, cfg, registry, new BotDiagnosticsService(), opts.gateways,
    );
    return { cfg, reminders, scheduler };
  };

  it('到点后走机器人管线并通过渠道主动发送', async () => {
    const sends: ProactiveSendParams[] = [];
    const gateway = {
      channel: 'dingtalk',
      reload: async () => ({ ok: true, started: true, detail: '' }),
      listConnections: () => [],
      isConnected: () => true,
      sendMessage: async (p: ProactiveSendParams): Promise<ProactiveSendResult> => {
        sends.push(p);
        return { ok: true, detail: '已发送' };
      },
    } as unknown as ChannelGateway;
    const dispatch = jest.fn(async () => ({ kind: 'text' as const, content: '周会马上开始' }));
    const { reminders, scheduler } = makeScheduler({ gateways: [gateway], dispatch });

    const record = await reminders.create({
      ...baseInput,
      scheduleType: 'interval',
      intervalSeconds: 600,
    });
    const result = await scheduler.runReminder(record);
    expect(result.status).toBe('sent');
    expect(dispatch).toHaveBeenCalled();
    expect(sends).toHaveLength(1);
    expect(sends[0].targetType).toBe('group');
    expect(sends[0].targetId).toBe('g1');
    expect(sends[0].text).toBe('周会马上开始');
    expect(sends[0].ref).toBe('ding');
  });

  it('渠道不支持主动发送时如实记为 processed，不谎称已送达', async () => {
    const gateway = {
      channel: 'dingtalk',
      reload: async () => ({ ok: true, started: true, detail: '' }),
      listConnections: () => [],
      isConnected: () => true,
    } as unknown as ChannelGateway;
    const dispatch = jest.fn(async () => ({ kind: 'text' as const, content: '提醒' }));
    const { reminders, scheduler } = makeScheduler({ gateways: [gateway], dispatch });

    const record = await reminders.create({
      ...baseInput, scheduleType: 'interval', intervalSeconds: 600,
    });
    const result = await scheduler.runReminder(record);
    expect(result.status).toBe('processed');
    expect(result.detail).toContain('不支持主动发送');
  });

  it('机器人不存在时如实失败', async () => {
    const { reminders, scheduler } = makeScheduler({ gateways: [] });
    const record = await reminders.create({
      ...baseInput, botId: '不存在', scheduleType: 'interval', intervalSeconds: 600,
    });
    const result = await scheduler.runReminder(record);
    expect(result.status).toBe('failed');
    expect(result.detail).toContain('不存在');
  });

  it('调度器推进下次时间时保留提醒自身的时区', () => {
    const { scheduler } = makeScheduler({ gateways: [] });
    const from = new Date('2026-01-03T00:00:00Z');
    expect(scheduler.nextRunAt({
      schedule_type: 'cron', cron_expression: '0 9 * * *', interval_seconds: null,
      run_at: null, timezone: 'Asia/Shanghai',
    }, from)).toBe('2026-01-03T01:00:00.000Z');
    expect(scheduler.nextRunAt({
      schedule_type: 'cron', cron_expression: '0 9 * * *', interval_seconds: null,
      run_at: null, timezone: 'UTC',
    }, from)).toBe('2026-01-03T09:00:00.000Z');
  });

  it('tick 会执行到点的提醒并推进下次时间', async () => {
    const sent: string[] = [];
    const gateway = {
      channel: 'dingtalk',
      reload: async () => ({ ok: true, started: true, detail: '' }),
      listConnections: () => [],
      isConnected: () => true,
      sendMessage: async (p: ProactiveSendParams) => {
        sent.push(p.text);
        return { ok: true, detail: '已发送' };
      },
    } as unknown as ChannelGateway;
    const dispatch = jest.fn(async () => ({ kind: 'text' as const, content: '到点了' }));
    const { reminders, scheduler } = makeScheduler({ gateways: [gateway], dispatch });

    const record = await reminders.create({
      ...baseInput, scheduleType: 'interval', intervalSeconds: 600,
    });
    // 把它挪到已到期（create 不允许过去时间）。
    await reminders.markRun(record.id, {
      status: 'x', detail: '', nextRunAt: new Date(Date.now() - 1000).toISOString(),
    });

    await scheduler.tick();
    expect(sent).toEqual(['到点了']);
    const after = (await reminders.list({ sessionId: 'group_g1' }))[0];
    expect(after.last_run_status).toBe('sent');
    // 下次时间已经推到未来，不会立刻重复触发。
    expect(Date.parse(after.next_run_at)).toBeGreaterThan(Date.now());
  });
});
