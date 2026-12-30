import { Injectable, Logger, OnModuleDestroy, OnModuleInit } from '@nestjs/common';
import { todayYmd } from '../../common/date.util.js';
import { UpstreamFetchGateService } from '../../common/upstream-fetch-gate.service.js';
import { AssessmentEventBus } from '../assessment/assessment-events.service.js';
import { AssessmentAutoRefreshService } from '../assessment/assessment-auto-refresh.service.js';
import { BackgroundSyncStoreService, beijingStamp } from './background-sync-store.service.js';
import {
  BACKGROUND_SYNC_JOBS,
  MAX_SYNC_INTERVAL_SEC,
  MIN_SYNC_INTERVAL_SEC,
  isValidStartTime,
  BackgroundSyncJobDef,
  BackgroundSyncJobState,
} from './background-sync-jobs.js';
import { UpstreamSourceSyncService } from './upstream-source-sync.service.js';

interface JobOutcome {
  ok: boolean;
  message: string;
  rows: number | null;
}

/** 落盘后需要向考核/服务质量看板推 SSE `updated` 的作业（其余作业不影响其指标）。 */
const QUALITY_BOARD_JOBS = new Set([
  'orders',
  'violation',
  'visit',
  'delivery-history',
  'assessment-violation-history',
  'assessment-delivery-history',
]);

/**
 * 上游数据源固定周期同步调度器（全天运行，与前端「自动刷新」开关完全解耦）。
 *
 * 每 10s 检查一次到期的同步作业，**一轮内把所有到期作业都跑完**（2026-12-30 修复）：
 * 此前一轮只挑一个作业，多个作业同周期（都设 60s、都从 08:00 起）时，排序靠前的作业
 * 每轮必占 tick，靠后的作业被永久饿死 —— 表现为「设了 1 分钟却十几分钟才刷新一次」。
 *
 * 一轮内：所有到期作业按顺序执行（上游作业共享风神/Quark 上游，由
 * UpstreamFetchGateService 串行化，避免抢会话）。取数 / 落盘 / 缓存失效由
 * `UpstreamSourceSyncService` 完成；状态与运行记录落 `cron_kv`，重启后保留上次/下次执行时间。
 */
@Injectable()
export class BackgroundSyncSchedulerService implements OnModuleInit, OnModuleDestroy {
  private readonly logger = new Logger(BackgroundSyncSchedulerService.name);
  private static readonly TICK_MS = 10_000;

  private timer: ReturnType<typeof setInterval> | null = null;
  private bootTimer: ReturnType<typeof setTimeout> | null = null;
  private running = false;

  constructor(
    private readonly store: BackgroundSyncStoreService,
    private readonly sourceSync: UpstreamSourceSyncService,
    private readonly gate: UpstreamFetchGateService,
    private readonly events: AssessmentEventBus,
    private readonly autoRefresh: AssessmentAutoRefreshService,
  ) {}

  onModuleInit(): void {
    this.timer = setInterval(() => void this.tick(), BackgroundSyncSchedulerService.TICK_MS);
    // 启动后留出模块初始化时间，再触发首轮到期作业，避免冷启动与日补撞车。
    this.bootTimer = setTimeout(() => void this.tick(), 3000);
    this.logger.log(
      `定时取数作业调度已启动：${BACKGROUND_SYNC_JOBS.map((j) => `${j.key}=${j.intervalSec}s`).join(', ')}`,
    );
  }

  onModuleDestroy(): void {
    if (this.timer) clearInterval(this.timer);
    if (this.bootTimer) clearTimeout(this.bootTimer);
    this.timer = null;
    this.bootTimer = null;
  }

  isRunning(): boolean {
    return this.running;
  }

  /** 作业清单 + 生效周期 / 开始时间 + 各作业持久化状态 + 最近运行记录。 */
  getStatus() {
    return {
      ok: true,
      running: this.running,
      gate: this.gate.current(),
      jobs: BACKGROUND_SYNC_JOBS.map((j) => ({
        key: j.key,
        name: j.name,
        intervalSec: this.intervalOf(j),
        defaultIntervalSec: j.intervalSec,
        startTime: this.startTimeOf(j),
        defaultStartTime: j.startTime,
        description: j.description,
        target: j.target,
        ...this.store.getState(j.key),
      })),
      runs: this.store.listRuns(),
    };
  }

  /** 热调整单个源的周期（落 cron_kv，无需重启；传 null 恢复默认）。 */
  async setIntervalSec(
    key: string,
    sec: number | null,
  ): Promise<{ ok: boolean; error?: string; intervalSec?: number }> {
    const job = BACKGROUND_SYNC_JOBS.find((j) => j.key === key);
    if (!job) return { ok: false, error: `未知同步作业：${key}` };
    const target = sec == null ? job.intervalSec : Number(sec);
    if (!Number.isFinite(target) || target < MIN_SYNC_INTERVAL_SEC || target > MAX_SYNC_INTERVAL_SEC) {
      return {
        ok: false,
        error: `刷新间隔须在 ${MIN_SYNC_INTERVAL_SEC / 60} 分钟 ~ ${MAX_SYNC_INTERVAL_SEC / 3600} 小时之间`,
      };
    }
    await this.store.setIntervalSec(job.key, sec == null ? null : Math.round(target));
    // 立即按新周期与开始时间重算下次执行，无需重启。
    await this.recomputeNextRun(job);
    this.logger.log(`定时取数 ${job.key} 周期已设为 ${Math.round(target)}s，下次执行 ${beijingStamp(this.store.getState(job.key).next_run_at_ms || Date.now())}`);
    return { ok: true, intervalSec: Math.round(target) };
  }

  /** 热调整开始时间（北京时间 HH:MM，传 null 恢复默认）。 */
  async setStartTime(
    key: string,
    value: string | null,
  ): Promise<{ ok: boolean; error?: string; startTime?: string }> {
    const job = BACKGROUND_SYNC_JOBS.find((j) => j.key === key);
    if (!job) return { ok: false, error: `未知同步作业：${key}` };
    if (value != null && !isValidStartTime(value)) {
      return { ok: false, error: '开始时间格式须为 HH:MM（00:00 ~ 23:59，北京时间）' };
    }
    await this.store.setStartTime(job.key, value);
    await this.recomputeNextRun(job);
    const result = this.startTimeOf(job);
    this.logger.log(`定时取数 ${job.key} 开始时间已设为 ${result}，下次执行 ${beijingStamp(this.store.getState(job.key).next_run_at_ms || Date.now())}`);
    return { ok: true, startTime: result };
  }

  private async recomputeNextRun(job: BackgroundSyncJobDef): Promise<void> {
    const state = this.store.getState(job.key);
    const next = this.nextRunAt(job, { ...state, next_run_at_ms: null });
    await this.store.saveState(job.key, { ...state, next_run_at_ms: next });
  }

  private intervalOf(job: BackgroundSyncJobDef): number {
    return this.store.getIntervalSec(job.key) ?? job.intervalSec;
  }

  private startTimeOf(job: BackgroundSyncJobDef): string {
    return this.store.getStartTime(job.key) ?? job.startTime;
  }

  /** 手动立即执行某个源（受全局单飞保护）。 */
  async runNow(key: string): Promise<{ ok: boolean; error?: string; run?: unknown }> {
    const job = BACKGROUND_SYNC_JOBS.find((j) => j.key === key);
    if (!job) return { ok: false, error: `未知同步作业：${key}` };
    if (this.running) return { ok: false, error: '已有同步作业在执行中，请稍后重试' };
    this.running = true;
    try {
      const rec = await this.execute(job, 'manual');
      return {
        ok: rec.status === 'success',
        error: rec.status === 'success' ? undefined : (rec.message || '同步未完成'),
        run: rec,
      };
    } finally {
      this.running = false;
    }
  }

  /**
   * 一轮调度：把**所有**到期作业跑完。
   *
   * 2026-12-30 修复：原实现一轮只挑一个作业，多个同周期作业会互相饿死。
   */
  private async tick(): Promise<void> {
    if (this.running) return;
    const now = Date.now();
    const due = BACKGROUND_SYNC_JOBS
      .slice()
      .sort((a, b) => this.startTimeOf(a).localeCompare(this.startTimeOf(b)))
      .filter((j) => now >= this.nextRunAt(j, this.store.getState(j.key)));
    if (!due.length) return;
    this.running = true;
    try {
      for (const job of due) await this.execute(job, 'schedule');
    } finally {
      this.running = false;
    }
  }

  /**
   * 以北京时间每天 startTime（HH:MM）为锚点，按 intervalSec 步进求下一次触发时刻。
   * 例如 15 分钟 + 08:05 → 08:05 / 08:20 / 08:35 ...；1 天 + 03:00 → 每日 03:00。
   *
   * 尚未产生过 next_run_at_ms 的作业（刚启动）：排到**下一个**未来槽位，
   * 避免进程重启瞬间把所有作业（含每日日补）一次性打向上游。
   */
  private nextRunAt(job: BackgroundSyncJobDef, state: BackgroundSyncJobState): number {
    if (state.next_run_at_ms && Number.isFinite(state.next_run_at_ms)) return state.next_run_at_ms;
    const step = this.intervalOf(job) * 1000;
    const [hh, mm] = this.startTimeOf(job).split(':').map(Number);
    const bjOffset = 8 * 3600 * 1000;
    const now = Date.now();
    const dayStart = Math.floor((now + bjOffset) / 86400000) * 86400000 - bjOffset;
    const anchor = dayStart + (hh * 3600 + mm * 60) * 1000;
    let t = anchor + Math.ceil((now - anchor) / step) * step;
    if (t <= now) t += step;
    return t;
  }

  /**
   * 本次执行对应的「计划槽位」：锚点对齐的、最近一个不晚于 startedAt 的时刻。
   * 下次执行时刻 = 计划槽位 + 周期（跳过已过去的槽位），
   * 因此执行耗时跨过槽位时既不会「贴脸立刻重跑」，也不会漏掉后续周期。
   */
  private currentSlot(job: BackgroundSyncJobDef, startedAt: number): number {
    const step = this.intervalOf(job) * 1000;
    const [hh, mm] = this.startTimeOf(job).split(':').map(Number);
    const bjOffset = 8 * 3600 * 1000;
    const dayStart = Math.floor((startedAt + bjOffset) / 86400000) * 86400000 - bjOffset;
    const anchor = dayStart + (hh * 3600 + mm * 60) * 1000;
    return anchor + Math.floor((startedAt - anchor) / step) * step;
  }

  private async execute(job: BackgroundSyncJobDef, trigger: 'schedule' | 'manual') {
    const startedAt = Date.now();
    const step = this.intervalOf(job) * 1000;
    let nextAt = this.currentSlot(job, startedAt) + step;
    while (nextAt <= startedAt) nextAt += step;
    const runningState: BackgroundSyncJobState = {
      ...this.store.getState(job.key),
      last_run_at: beijingStamp(startedAt),
      last_run_at_ms: startedAt,
      next_run_at_ms: nextAt,
      last_status: 'running',
      last_message: '',
      duration_ms: null,
      rows: null,
    };
    await this.store.saveState(job.key, runningState);
    // 运单作业是服务质量看板的主驱动：把后台权威时钟与真实周期下发给前端倒计时。
    if (job.key === 'orders') {
      this.autoRefresh.markRun(startedAt, nextAt, this.intervalOf(job));
    }
    let outcome: JobOutcome | null;
    try {
      outcome = await this.gate.runExclusive(`bg-sync:${job.key}`, () => this.sourceSync.sync(job.key));
    } catch (e) {
      outcome = { ok: false, message: (e as Error).message, rows: null };
    }
    const finishedAt = Date.now();
    const durationMs = finishedAt - startedAt;
    // 闸门被历史日补等任务占用：本轮跳过并 30s 后重试，不计失败、不顺延整周期。
    if (outcome === null) {
      const retryAt = finishedAt + 30_000;
      const msg = '上游取数闸门忙（历史日补等任务在途），本轮跳过，30 秒后重试';
      await this.store.saveState(job.key, {
        ...runningState,
        last_status: 'skipped',
        last_message: msg,
        next_run_at_ms: retryAt,
        duration_ms: durationMs,
      });
      const rec = {
        job_key: job.key,
        trigger,
        started_at: beijingStamp(startedAt),
        finished_at: beijingStamp(finishedAt),
        status: 'skipped' as const,
        duration_ms: durationMs,
        message: msg,
        rows: null,
      };
      await this.store.appendRun(rec);
      this.logger.warn(`上游同步 ${job.key}（${trigger}）跳过：${msg}`);
      return rec;
    }
    const status: 'success' | 'failed' = outcome.ok ? 'success' : 'failed';
    const finalState: BackgroundSyncJobState = {
      ...runningState,
      last_status: status,
      last_message: outcome.message,
      duration_ms: durationMs,
      rows: outcome.rows,
    };
    await this.store.saveState(job.key, finalState);
    // 后台同步取代了旧的考核看板自动定时器：成功落盘后必须推 SSE updated，
    // 否则 SSE 在线的前端永远收不到刷新信号，倒计时停在 0。
    if (status === 'success' && QUALITY_BOARD_JOBS.has(job.key)) {
      this.events.emitUpdated(todayYmd());
    }
    const rec = {
      job_key: job.key,
      trigger,
      started_at: beijingStamp(startedAt),
      finished_at: beijingStamp(finishedAt),
      status,
      duration_ms: durationMs,
      message: outcome.message,
      rows: outcome.rows,
    };
    await this.store.appendRun(rec);
    this.logger.log(
      `上游同步 ${job.key}（${trigger}）${status === 'success' ? '成功' : '失败'}：` +
        `${durationMs}ms ${outcome.message}`,
    );
    return rec;
  }
}
