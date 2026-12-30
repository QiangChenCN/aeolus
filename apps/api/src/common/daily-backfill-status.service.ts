import { Injectable, Logger, OnModuleInit } from '@nestjs/common';
import { PgService } from '../modules/pg/pg.service.js';
import { DDL_CRON_KV } from '../modules/pg/ddl.js';

export interface DailyBackfillState {
  last_run_at: string | null;
  last_status: 'success' | 'failed' | 'skipped' | null;
  last_message: string;
  rows: number | null;
  duration_ms: number | null;
}

const KEY_PREFIX = 'bg_sync:daily:';

/** 北京时间 `YYYY-MM-DD HH:MM:SS`。 */
function beijingStamp(ms: number = Date.now()): string {
  return new Date(ms + 8 * 3600 * 1000).toISOString().replace('T', ' ').slice(0, 19);
}

function emptyState(): DailyBackfillState {
  return {
    last_run_at: null,
    last_status: null,
    last_message: '',
    rows: null,
    duration_ms: null,
  };
}

/**
 * 内置历史日补的最近运行状态（落 `cron_kv`，重启后保留）。
 *
 * 这些任务由后台同步调度器按可配置周期触发，不是用户排期（cron_item）；状态由各日补服务
 * 写入，供「自动任务」页读取，放在全局模块里避免与 BackgroundSyncModule 形成循环依赖。
 */
@Injectable()
export class DailyBackfillStatusService implements OnModuleInit {
  private readonly logger = new Logger(DailyBackfillStatusService.name);
  private readonly states = new Map<string, DailyBackfillState>();

  constructor(private readonly pg: PgService) {}

  async onModuleInit(): Promise<void> {
    try {
      await this.pg.query(DDL_CRON_KV);
      const rows = await this.pg.query<{ key: string; value: string }>(
        "SELECT key, value FROM cron_kv WHERE key LIKE 'bg_sync:daily:%'",
      );
      for (const r of rows) {
        this.states.set(r.key.slice(KEY_PREFIX.length), {
          ...emptyState(),
          ...JSON.parse(r.value),
        });
      }
    } catch (e) {
      this.logger.warn(`日补运行状态读取失败，使用内存态：${(e as Error).message}`);
    }
  }

  get(key: string): DailyBackfillState {
    return this.states.get(key) || emptyState();
  }

  async record(
    key: string,
    status: 'success' | 'failed' | 'skipped',
    message: string,
    rows: number | null = null,
    durationMs: number | null = null,
  ): Promise<void> {
    const state: DailyBackfillState = {
      last_run_at: beijingStamp(),
      last_status: status,
      last_message: message,
      rows,
      duration_ms: durationMs,
    };
    this.states.set(key, state);
    try {
      await this.pg.query(
        `INSERT INTO cron_kv (key, value) VALUES ($1, $2)
         ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value`,
        [`${KEY_PREFIX}${key}`, JSON.stringify(state)],
      );
    } catch (e) {
      this.logger.warn(`日补运行状态写入失败（内存态保留）：${(e as Error).message}`);
    }
  }
}
