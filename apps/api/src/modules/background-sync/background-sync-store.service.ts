import { Injectable, Logger, OnModuleInit } from '@nestjs/common';
import { PgService } from '../pg/pg.service.js';
import { DDL_CRON_KV } from '../pg/ddl.js';
import {
  BACKGROUND_SYNC_JOBS,
  BackgroundSyncJobKey,
  BackgroundSyncJobState,
  BackgroundSyncRunRecord,
  isValidStartTime,
} from './background-sync-jobs.js';

const RUNS_KEY = 'bg_sync:runs';
const MAX_RUNS = 200;

function emptyState(): BackgroundSyncJobState {
  return {
    last_run_at: null,
    last_run_at_ms: null,
    next_run_at_ms: null,
    last_status: null,
    last_message: '',
    duration_ms: null,
    rows: null,
  };
}

/** 北京时间 `YYYY-MM-DD HH:MM:SS`。 */
export function beijingStamp(ms: number = Date.now()): string {
  return new Date(ms + 8 * 3600 * 1000).toISOString().replace('T', ' ').slice(0, 19);
}

/**
 * 后台同步状态持久化 —— 复用项目通用 KV 表 `cron_kv`，不新建表（免迁移）。
 * PG 未启用时降级为进程内内存态，不影响启动。
 */
@Injectable()
export class BackgroundSyncStoreService implements OnModuleInit {
  private readonly logger = new Logger(BackgroundSyncStoreService.name);
  private readonly states = new Map<BackgroundSyncJobKey, BackgroundSyncJobState>();
  private readonly intervals = new Map<BackgroundSyncJobKey, number>();
  private readonly startTimes = new Map<BackgroundSyncJobKey, string>();
  private runs: BackgroundSyncRunRecord[] = [];

  constructor(private readonly pg: PgService) {}

  async onModuleInit(): Promise<void> {
    await this.init();
    await this.load();
  }

  async init(): Promise<void> {
    try {
      await this.pg.query(DDL_CRON_KV);
    } catch (e) {
      this.logger.warn(`后台同步 KV 表初始化失败，使用内存态：${(e as Error).message}`);
    }
  }

  private async load(): Promise<void> {
    try {
      const rows = await this.pg.query<{ key: string; value: string }>(
        "SELECT key, value FROM cron_kv WHERE key LIKE 'bg_sync:%'",
      );
      const active = new Set<string>(BACKGROUND_SYNC_JOBS.map((j) => j.key));
      for (const r of rows) {
        if (r.key === RUNS_KEY) {
          const parsed = JSON.parse(r.value);
          if (Array.isArray(parsed)) {
            this.runs = (parsed as BackgroundSyncRunRecord[])
              .filter((rec) => active.has(rec.job_key))
              .slice(0, MAX_RUNS);
          }
        } else if (r.key.startsWith('bg_sync:job:')) {
          const key = r.key.slice('bg_sync:job:'.length);
          if (active.has(key)) this.states.set(key as BackgroundSyncJobKey, { ...emptyState(), ...JSON.parse(r.value) });
        } else if (r.key.startsWith('bg_sync:interval:')) {
          const key = r.key.slice('bg_sync:interval:'.length);
          const sec = Number(r.value);
          if (active.has(key) && Number.isFinite(sec) && sec > 0) {
            this.intervals.set(key as BackgroundSyncJobKey, sec);
          }
        } else if (r.key.startsWith('bg_sync:start:')) {
          const key = r.key.slice('bg_sync:start:'.length);
          const val = JSON.parse(r.value);
          if (active.has(key) && isValidStartTime(val)) {
            this.startTimes.set(key as BackgroundSyncJobKey, val);
          }
        }
      }
    } catch (e) {
      this.logger.warn(`后台同步状态读取失败，使用内存态：${(e as Error).message}`);
    }
  }

  getState(key: BackgroundSyncJobKey): BackgroundSyncJobState {
    return this.states.get(key) || emptyState();
  }

  async saveState(key: BackgroundSyncJobKey, state: BackgroundSyncJobState): Promise<void> {
    this.states.set(key, state);
    await this.put(`bg_sync:job:${key}`, state);
  }

  /** 返回覆盖后的周期（秒）；未覆盖返回 null，由作业默认值兜底。 */
  getIntervalSec(key: BackgroundSyncJobKey): number | null {
    return this.intervals.get(key) ?? null;
  }

  async setIntervalSec(key: BackgroundSyncJobKey, sec: number | null): Promise<void> {
    const k = `bg_sync:interval:${key}`;
    if (sec == null) {
      this.intervals.delete(key);
      await this.del(k);
      return;
    }
    this.intervals.set(key, sec);
    await this.put(k, sec);
  }

  /** 返回覆盖后的北京时间 HH:MM；未覆盖返回 null，由作业默认值兜底。 */
  getStartTime(key: BackgroundSyncJobKey): string | null {
    return this.startTimes.get(key) ?? null;
  }

  async setStartTime(key: BackgroundSyncJobKey, value: string | null): Promise<void> {
    const k = `bg_sync:start:${key}`;
    if (value == null) {
      this.startTimes.delete(key);
      await this.del(k);
      return;
    }
    this.startTimes.set(key, value);
    await this.put(k, value);
  }

  listRuns(limit = 60): BackgroundSyncRunRecord[] {
    return this.runs.slice(0, Math.max(1, Math.min(MAX_RUNS, limit)));
  }

  async appendRun(rec: BackgroundSyncRunRecord): Promise<void> {
    this.runs = [rec, ...this.runs].slice(0, MAX_RUNS);
    await this.put(RUNS_KEY, this.runs);
  }

  private async put(key: string, value: unknown): Promise<void> {
    try {
      await this.pg.query(
        `INSERT INTO cron_kv (key, value) VALUES ($1, $2)
         ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value`,
        [key, JSON.stringify(value)],
      );
    } catch (e) {
      this.logger.warn(`后台同步状态写入失败（内存态保留）：${(e as Error).message}`);
    }
  }

  private async del(key: string): Promise<void> {
    try {
      await this.pg.query('DELETE FROM cron_kv WHERE key = $1', [key]);
    } catch (e) {
      this.logger.warn(`后台同步配置删除失败（内存态保留）：${(e as Error).message}`);
    }
  }
}
