import { Injectable, Logger, OnModuleInit } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { createHash } from 'crypto';
import * as fs from 'fs';
import * as path from 'path';
import { PgService } from '../../../modules/pg/pg.service.js';
import { dirs } from '../../../config/paths.js';

/**
 * 全局取数协调器。
 *
 * 目标：把「真正打上游」的调用收口到唯一入口，跨进程做 singleflight + 快照复用，
 * 让多人同时请求同一份数据时只有一个真实上游请求。
 *
 * 状态存放：
 *  · PG `fetch_request` —— 跨进程互斥、忙等、审计；
 *  · runtime/fetch-cache/*.json —— 大结果落盘（不让 PG 存大 JSON）；
 *  · 进程内 Map —— 同进程热点加速。
 */
const PG_DDL = `
CREATE TABLE IF NOT EXISTS fetch_request (
  req_key TEXT PRIMARY KEY,
  status TEXT NOT NULL CHECK (status IN ('running','success','error')),
  owner TEXT NOT NULL DEFAULT '',
  scope_json TEXT,
  result_path TEXT,
  error TEXT,
  lease_until BIGINT NOT NULL DEFAULT 0,
  created_at BIGINT NOT NULL,
  finished_at BIGINT
);
CREATE INDEX IF NOT EXISTS idx_fetch_request_status ON fetch_request(status, created_at);
`;

interface QueueItem {
  priority: number;
  run: () => void;
}

interface ScopedRequest<R, T> {
  scope?: string[];
  resolve: (value: T) => void;
  reject: (err: unknown) => void;
}

interface PendingScope<R, T> {
  requests: ScopedRequest<R, T>[];
  timer: ReturnType<typeof setTimeout>;
  ttlMs?: number;
  fetch: (union?: string[]) => Promise<R>;
  rowsOf: (result: R) => unknown[];
  teamOf: (row: unknown) => string | undefined;
  project: (result: R, rows: unknown[]) => T;
}

interface ClaimRow {
  req_key: string;
  status: 'running' | 'success' | 'error';
  result_path: string | null;
  error: string | null;
  lease_until: string;
  finished_at: string | null;
}

export interface CoordinateOptions<T> {
  /** 数据键：应包含数据源、日期、参数；不应包含数据权限 scope。 */
  key: string;
  /** 本次请求的可见站点（审计 + 第二阶段并集合并使用）。 */
  scope?: string[];
  /**
   * 快照有效期；0 表示**不做结果复用**（写操作 / 强制重取）——
   * 既不读进程内缓存也不写，只保留 singleflight。>0 才允许命中/写入缓存。
   */
  ttlMs?: number;
  /** 优先级；数值越大越先拿到上游配额。 */
  priority?: number;
  /** 真正打上游的函数。 */
  fetch: () => Promise<T>;
}

@Injectable()
export class FetchCoordinatorService implements OnModuleInit {
  private readonly logger = new Logger(FetchCoordinatorService.name);
  private readonly inflight = new Map<string, Promise<unknown>>();
  private readonly cache = new Map<string, { value: unknown; expiresAt: number }>();
  private readonly pendingScopes = new Map<string, PendingScope<unknown, unknown>>();
  private readonly queue: QueueItem[] = [];
  private active = 0;
  private readonly maxActive: number;
  private readonly cacheDir: string;
  private readonly waitMaxMs: number;
  private readonly pollMs = 250;

  constructor(
    private readonly pg: PgService,
    private readonly config: ConfigService,
  ) {
    this.cacheDir = dirs.runtime('fetch-cache');
    this.waitMaxMs = Number(this.config.get('FETCH_COORD_WAIT_MS')) || 10 * 60 * 1000;
    this.maxActive = Math.max(1, Number(this.config.get('FETCH_COORD_MAX_ACTIVE')) || 2);
    fs.mkdirSync(this.cacheDir, { recursive: true });
  }

  async onModuleInit(): Promise<void> {
    if (!this.pg.isEnabled) {
      this.logger.warn('PgService 未启用：FetchCoordinator 退化为单进程 singleflight');
      return;
    }
    await this.pg.query(PG_DDL);
  }

  async run<T>(opts: CoordinateOptions<T>): Promise<T> {
    const hash = createHash('sha256').update(opts.key).digest('hex').slice(0, 32);
    const ttl = Math.max(0, Number(opts.ttlMs) || 0);
    const now = Date.now();

    // ttl<=0 表示「不做结果复用」（写操作 / ?force=1 强制重取）：
    // 既不读进程内缓存也不写，只保留 singleflight。
    // 此前实现无论 ttl 都读缓存，导致 ttl=0 的调用方拿到的仍是旧快照 —— 与本字段的契约相悖。
    const hit = ttl > 0 ? this.cache.get(hash) : undefined;
    if (hit && hit.expiresAt > now) return hit.value as T;

    const local = this.inflight.get(hash);
    if (local) return local as Promise<T>;

    const task = this.schedule(Number(opts.priority) || 0, () => this.execute(hash, opts, ttl))
      .finally(() => {
        this.inflight.delete(hash);
      });
    this.inflight.set(hash, task);
    return task;
  }

  /** 进程内优先级队列：高优先级取数先拿上游配额，避免交互刷新被后台任务淹没。 */
  private schedule<T>(priority: number, fn: () => Promise<T>): Promise<T> {
    return new Promise<T>((resolve, reject) => {
      this.queue.push({
        priority,
        run: () => {
          fn().then(resolve, reject).finally(() => {
            this.active -= 1;
            this.pump();
          });
        },
      });
      this.pump();
    });
  }

  private pump(): void {
    while (this.active < this.maxActive && this.queue.length) {
      this.queue.sort((a, b) => b.priority - a.priority);
      const item = this.queue.shift()!;
      this.active += 1;
      item.run();
    }
  }

  /**
   * 带 scope 并集的取数：短时间窗口内到达的请求合并为一次上游调用，
   * 站点集合取并集，各请求方只拿到自己可见的那部分。
   */
  runScoped<R, T>(
    opts: {
      key: string;
      scope?: string[];
      ttlMs?: number;
      coalesceMs?: number;
      fetch: (union?: string[]) => Promise<R>;
      rowsOf: (result: R) => unknown[];
      teamOf: (row: unknown) => string | undefined;
      project: (result: R, rows: unknown[]) => T;
    },
  ): Promise<T> {
    return new Promise<T>((resolve, reject) => {
      let pending = this.pendingScopes.get(opts.key) as PendingScope<R, T> | undefined;
      if (!pending) {
        const timer = setTimeout(
          () => void this.flushScoped(opts.key),
          Math.max(0, Number(opts.coalesceMs) || 200),
        );
        pending = {
          requests: [],
          timer,
          ttlMs: opts.ttlMs,
          fetch: opts.fetch,
          rowsOf: opts.rowsOf,
          teamOf: opts.teamOf,
          project: opts.project,
        };
        this.pendingScopes.set(opts.key, pending as unknown as PendingScope<unknown, unknown>);
      }
      pending.requests.push({ scope: opts.scope, resolve, reject });
    });
  }

  private async flushScoped<R, T>(key: string): Promise<void> {
    const pending = this.pendingScopes.get(key) as PendingScope<R, T> | undefined;
    if (!pending) return;
    this.pendingScopes.delete(key);
    const requests = pending.requests;
    const unlimited = requests.some((r) => !r.scope || r.scope.length === 0);
    const union = unlimited
      ? undefined
      : [...new Set(requests.flatMap((r) => r.scope || []))].sort();
    try {
      const full = await this.run({
        key: `${key}:${union ? union.join(',') : 'all'}`,
        scope: union,
        ttlMs: pending.ttlMs,
        fetch: () => pending.fetch(union),
      });
      const allRows = pending.rowsOf(full);
      for (const req of requests) {
        if (!req.scope || req.scope.length === 0) {
          req.resolve(pending.project(full, allRows));
          continue;
        }
        const allowed = new Set(req.scope);
        req.resolve(pending.project(full, allRows.filter((row) => {
          const t = pending.teamOf(row);
          return t == null || allowed.has(String(t));
        })));
      }
    } catch (e) {
      for (const req of requests) req.reject(e);
    }
  }

  private async execute<T>(hash: string, opts: CoordinateOptions<T>, ttl: number): Promise<T> {
    if (!this.pg.isEnabled) return opts.fetch();

    const ownerId = process.env.HOSTNAME || `pid-${process.pid}`;
    const scopeJson = JSON.stringify(opts.scope ?? []);
    const file = path.join(this.cacheDir, `${hash}.json`);
    const started = Date.now();
    // 租约到期时刻必须晚于 started：原先写的是 started 本身，导致任何后来者都能立刻抢锁；
    // 与 waitForOwner 的等待上限取同一窗口，进程被杀后最多 10 分钟可由后来者接管。
    const leaseUntil = started + this.waitMaxMs;

    // 必须是 INSERT...ON CONFLICT：fetch_request 的行由第一个请求现场创建，
    // 单纯 UPDATE 一张空表永远返回 0 行，调用方会进入 waitForOwner 空等到超时
    // （标准达成刷新即因此长期卡在「刷新中…」）。
    const claimed = await this.pg.queryOne<{ req_key: string }>(
      `INSERT INTO fetch_request AS fr
          (req_key, status, owner, scope_json, lease_until, created_at)
        VALUES ($1, 'running', $2, $3, $4, $5)
        ON CONFLICT (req_key) DO UPDATE
          SET status='running', owner=$2, scope_json=$3, lease_until=$4,
              created_at=$5, finished_at=NULL, error=NULL, result_path=NULL
        WHERE fr.status <> 'running' OR fr.lease_until < $5
        RETURNING req_key`,
      [hash, ownerId, scopeJson, leaseUntil, started],
    );

    if (!claimed) return this.waitForOwner<T>(hash, file, ttl);

    try {
      const value = await opts.fetch();
      this.writeResult(file, value);
      await this.pg.query(
        `UPDATE fetch_request
            SET status='success', result_path=$2, finished_at=$3, lease_until=0, error=NULL
          WHERE req_key=$1`,
        [hash, file, Date.now()],
      );
      if (ttl > 0) this.cache.set(hash, { value, expiresAt: Date.now() + ttl });
      return value;
    } catch (e) {
      const msg = e instanceof Error ? e.message : String(e);
      await this.pg.query(
        `UPDATE fetch_request SET status='error', error=$2, finished_at=$3, lease_until=0 WHERE req_key=$1`,
        [hash, msg.slice(0, 2000), Date.now()],
      );
      throw e;
    }
  }

  private async waitForOwner<T>(hash: string, file: string, ttl: number): Promise<T> {
    const deadline = Date.now() + this.waitMaxMs;
    while (Date.now() < deadline) {
      const row = await this.pg.queryOne<ClaimRow>(
        `SELECT req_key, status, result_path, error, lease_until, finished_at
           FROM fetch_request WHERE req_key=$1`,
        [hash],
      );
      if (row?.status === 'success' && row.result_path) {
        const value = this.readResult<T>(row.result_path);
        if (ttl > 0) this.cache.set(hash, { value, expiresAt: Date.now() + ttl });
        return value;
      }
      if (row?.status === 'error') {
        throw new Error(row.error || '上游取数失败（其他进程）');
      }
      await new Promise((r) => setTimeout(r, this.pollMs));
    }
    throw new Error(`等待上游取数超时：${hash}`);
  }

  private writeResult(file: string, value: unknown): void {
    fs.mkdirSync(path.dirname(file), { recursive: true });
    const tmp = `${file}.${process.pid}.${Date.now()}.tmp`;
    fs.writeFileSync(tmp, this.encodeResult(value), { encoding: 'utf-8', mode: 0o600 });
    fs.renameSync(tmp, file);
  }

  private readResult<T>(file: string): T {
    const parsed = JSON.parse(fs.readFileSync(file, 'utf-8'));
    return this.decodeResult<T>(parsed);
  }

  /**
   * 磁盘快照编码：Buffer（xlsx / csv 等二进制原文）走 base64 包装。
   * 直接 JSON.stringify(Buffer) 会变成数字数组（体积膨胀 3~4 倍且无法还原成 Buffer）。
   */
  private encodeResult(value: unknown): string {
    if (Buffer.isBuffer(value)) {
      return JSON.stringify({ __b64__: value.toString('base64') });
    }
    return JSON.stringify(value);
  }

  private decodeResult<T>(parsed: unknown): T {
    if (
      parsed &&
      typeof parsed === 'object' &&
      typeof (parsed as { __b64__?: unknown }).__b64__ === 'string'
    ) {
      return Buffer.from((parsed as { __b64__: string }).__b64__, 'base64') as unknown as T;
    }
    return parsed as T;
  }
}
