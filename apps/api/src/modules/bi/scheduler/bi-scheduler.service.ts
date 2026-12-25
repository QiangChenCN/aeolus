import { Injectable, Logger, OnModuleDestroy, OnModuleInit } from '@nestjs/common';
import * as os from 'node:os';
import { PgService } from '../../pg/pg.service.js';
import { BiAlertService } from '../alert/bi-alert.service.js';
import { BiJobQueueService, type BiJob } from './bi-job-queue.service.js';
import { BiReportService } from './bi-report.service.js';
import { BiPreaggService } from './bi-preagg.service.js';
import { nextCronTime, parseCron } from './cron.util.js';

const HEARTBEAT_ID = 'bi-worker';

/** BI 独立 worker 主循环：5s 入队/抢占，10s 心跳；只在 main-bi-worker 进程装配。 */
@Injectable()
export class BiSchedulerService implements OnModuleInit, OnModuleDestroy {
  private readonly logger = new Logger(BiSchedulerService.name);
  private readonly workerId = `bi-${os.hostname()}-${process.pid}`;
  private readonly pollMs = 5000;
  private readonly beatMs = 10_000;
  private tickTimer: NodeJS.Timeout | undefined;
  private beatTimer: NodeJS.Timeout | undefined;
  private stopped = false;

  constructor(
    private readonly pg: PgService,
    private readonly jobs: BiJobQueueService,
    private readonly alerts: BiAlertService,
    private readonly reports: BiReportService,
    private readonly preagg: BiPreaggService,
  ) {}

  onModuleInit(): void {
    this.logger.log(`BI worker 启动（id=${this.workerId}），开始调度告警与报表`);
    this.tickTimer = setInterval(() => void this.tick(), this.pollMs);
    this.beatTimer = setInterval(() => void this.beat(), this.beatMs);
    void this.beat();
    void this.tick();
  }

  onModuleDestroy(): void {
    this.stopped = true;
    if (this.tickTimer) clearInterval(this.tickTimer);
    if (this.beatTimer) clearInterval(this.beatTimer);
    this.logger.log('BI worker 正在停止');
  }

  async status(): Promise<Record<string, unknown>> {
    const row = await this.pg.queryOne<{ worker_id: string; beat_at: string }>(
      'SELECT worker_id, beat_at::text FROM bi_worker_heartbeat WHERE id = $1',
      [HEARTBEAT_ID],
    );
    const ageMs = row ? Date.now() - new Date(row.beat_at).getTime() : Number.POSITIVE_INFINITY;
    return {
      alive: ageMs <= 30_000,
      workerId: row?.worker_id || null,
      lastBeatAt: row?.beat_at || null,
      ageMs: Number.isFinite(ageMs) ? ageMs : null,
      pendingJobs: await this.jobs.pendingCount(),
    };
  }

  private async beat(): Promise<void> {
    try {
      await this.pg.query(
        `INSERT INTO bi_worker_heartbeat (id, worker_id, beat_at) VALUES ($1,$2,now())
         ON CONFLICT (id) DO UPDATE SET worker_id=excluded.worker_id, beat_at=excluded.beat_at`,
        [HEARTBEAT_ID, this.workerId],
      );
    } catch (e) {
      this.logger.error('BI worker 心跳写入失败：' + (e as Error).message);
    }
  }

  private async tick(): Promise<void> {
    if (this.stopped) return;
    try {
      await this.jobs.recoverStale();
      await this.enqueueDueAlerts();
      await this.enqueueDueReports();
      await this.enqueueDuePreagg();
      const batch = await this.jobs.claim(10, this.workerId);
      for (const job of batch) {
        try {
          await this.runJob(job);
          await this.jobs.complete(job.id);
        } catch (e) {
          const message = (e as Error).message || String(e);
          this.logger.error(`BI job ${job.id}/${job.kind} 执行失败：${message}`);
          await this.jobs.fail(job.id, message);
        }
      }
    } catch (e) {
      this.logger.error('BI worker tick 失败：' + (e as Error).message);
    }
  }

  private async runJob(job: BiJob): Promise<void> {
    const payload = job.payload || {};
    if (job.kind === 'alert.evaluate') {
      await this.alerts.evaluate(String(payload.ruleId || ''));
      return;
    }
    if (job.kind === 'report.run') {
      await this.reports.run(String(payload.reportId || ''));
      return;
    }
    if (job.kind === 'preagg.refresh') {
      await this.preagg.refresh(String(payload.ruleId || ''));
      return;
    }
    this.logger.warn(`忽略未知 BI job 类型：${job.kind}`);
  }

  private async enqueueDueAlerts(): Promise<void> {
    const rows = await this.pg.query<{ id: string; condition: string | Record<string, any>; last_evaluated_at: string | null }>(
      `SELECT id, condition, last_evaluated_at FROM bi_alert_rule WHERE enabled = true`,
    );
    const now = Date.now();
    for (const row of rows) {
      let condition: Record<string, any> = {};
      try {
        condition = typeof row.condition === 'string' ? JSON.parse(row.condition) : row.condition || {};
      } catch {
        condition = {};
      }
      const everyMs = Math.min(1440, Math.max(1, Number(condition.everyMinutes) || 5)) * 60_000;
      const last = row.last_evaluated_at ? new Date(row.last_evaluated_at).getTime() : 0;
      if (now - last < everyMs) continue;
      await this.jobs.enqueue('alert.evaluate', { ruleId: row.id });
      await this.pg.query('UPDATE bi_alert_rule SET last_evaluated_at=now() WHERE id=$1', [row.id]);
    }
  }

  private async enqueueDueReports(): Promise<void> {
    const rows = await this.pg.query<{
      id: string; cron: string | null; last_run_at: string | null; next_run_at: string | null;
    }>(
      `SELECT id, cron, last_run_at, next_run_at FROM bi_report WHERE enabled = true AND cron IS NOT NULL`,
    );
    const now = new Date();
    for (const row of rows) {
      const cron = String(row.cron || '');
      if (!parseCron(cron)) continue;
      const due = row.next_run_at
        ? new Date(row.next_run_at).getTime() <= now.getTime()
        : row.last_run_at
          ? (nextCronTime(cron, new Date(row.last_run_at))?.getTime() ?? Infinity) <= now.getTime()
          : true;
      if (!due) continue;
      await this.jobs.enqueue('report.run', { reportId: row.id });
      await this.pg.query('UPDATE bi_report SET next_run_at=$2 WHERE id=$1', [row.id, nextCronTime(cron, now)]);
    }
  }

  private async enqueueDuePreagg(): Promise<void> {
    for (const rule of await this.preagg.due()) {
      await this.jobs.enqueue(
        'preagg.refresh', { ruleId: rule.id }, new Date(), `preagg:${rule.id}`,
      );
    }
  }
}
