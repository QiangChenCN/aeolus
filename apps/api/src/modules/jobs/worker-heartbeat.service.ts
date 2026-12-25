import { Injectable, OnModuleInit, Logger } from '@nestjs/common';
import * as fs from 'fs';
import * as os from 'os';
import { PgService } from '../pg/pg.service.js';

const TABLE = 'worker_heartbeat';
/** 心跳周期：worker 每 10s 报一次（一次 PG upsert，成本极低，报密一点状态更实时）。 */
export const WORKER_BEAT_MS = 10_000;
/** 判定「在线」的窗口：2.5 个心跳周期 —— 容忍一次丢报，又不至于让"worker 已死"拖太久。 */
export const WORKER_ACTIVE_MS = 25_000;

export interface WorkerPresence {
  count: number;
  lastSeen: number | null; // epoch ms
  workers: string[];
}

/**
 * worker 进程心跳（PG `worker_heartbeat` 表）。
 *
 * 为什么需要：worker 是独立进程、不监听 HTTP，「任务一直排队中」是它挂了的典型表现，
 * 但此前**没有任何地方能回答 worker 是否活着** —— task_job 上的 heartbeat_at 是任务级
 * 心跳，worker 空闲（没抢到任务）时不会写任何东西，因此空闲即"不可见"。
 *
 * 这里让每个 worker 进程周期性 upsert 一行（worker_id 为主键），判断在线只需查
 * `last_seen` 在最近一个窗口内的行数。进程优雅退出时删除自己的行，避免"已停仍显示在线"。
 */
@Injectable()
export class WorkerHeartbeatService implements OnModuleInit {
  private readonly logger = new Logger(WorkerHeartbeatService.name);

  constructor(private readonly pg: PgService) {}

  async onModuleInit(): Promise<void> {
    await this.pg.query(`
      CREATE TABLE IF NOT EXISTS ${TABLE} (
        worker_id   TEXT PRIMARY KEY,
        host        TEXT,
        pid         INTEGER,
        started_at  BIGINT,
        last_seen   BIGINT
      )
    `);
  }

  /** 上报一次心跳（幂等 upsert：同一 worker_id 只保留一行）。 */
  async beat(workerId: string): Promise<void> {
    const now = Date.now();
    await this.pg.query(
      `INSERT INTO ${TABLE} (worker_id, host, pid, started_at, last_seen)
       VALUES ($1,$2,$3,$4,$4)
       ON CONFLICT (worker_id) DO UPDATE SET host=EXCLUDED.host, pid=EXCLUDED.pid, last_seen=EXCLUDED.last_seen`,
      [workerId, os.hostname(), process.pid, now],
    );
    // 顺带清理长期失联的残留行（崩溃退出没来得及删），表始终只有极少量行
    await this.pg.query(`DELETE FROM ${TABLE} WHERE last_seen < $1`, [now - 24 * 3600 * 1000]);
  }

  /** 优雅退出：抹掉自己的行，否则会残留一个"在线"的幽灵 worker。 */
  async release(workerId: string): Promise<void> {
    await this.pg.query(`DELETE FROM ${TABLE} WHERE worker_id = $1`, [workerId]);
  }

  /** 当前在线的 worker（窗口内有心跳即算在线，供健康面板展示）。 */
  async active(withinMs: number = WORKER_ACTIVE_MS): Promise<WorkerPresence> {
    const rows = await this.pg.query(
      `SELECT worker_id, last_seen FROM ${TABLE} WHERE last_seen > $1 ORDER BY last_seen DESC`,
      [Date.now() - withinMs],
    );
    const list = (rows || []) as { worker_id: string; last_seen: number }[];
    return {
      count: list.length,
      lastSeen: list.length ? Number(list[0].last_seen) : null,
      workers: list.map((r) => r.worker_id),
    };
  }

  /** 核实本机 PID 是否仍为存活的 worker 进程；其它主机不在此列，无法按 PID 判断。 */
  private isLocalWorkerAlive(pid: number): boolean {
    if (!Number.isInteger(pid) || pid <= 0) return false;
    try {
      process.kill(pid, 0); // 不存在抛 ESRCH；无权限抛 EPERM（说明进程存在，算存活）
    } catch (e) {
      return (e as NodeJS.ErrnoException).code === 'EPERM';
    }
    // Linux/WSL 下复核命令行，避免 PID 复用给无关进程导致幽灵「在线」。
    try {
      const cmdline = fs.readFileSync(`/proc/${pid}/cmdline`, 'utf8');
      if (cmdline && !cmdline.includes('main-worker')) return false;
    } catch {
      /* 无 /proc 或读不到时以 kill(pid, 0) 结果为准 */
    }
    return true;
  }

  /**
   * 真正存活的 worker（心跳窗口内且本机进程核实仍活着），并顺手清理本机死进程的残留心跳。
   *
   * 后端 SIGTERM 停机时 worker 的 release 可能来不及执行（或被 SIGKILL），
   * 只凭 last_seen 会把 25s 内的幽灵心跳误判为「已有存活 worker」，导致重启后不拉起新 worker。
   * 其他主机（多实例）的 worker 无法按本机 PID 核实，保守保留，避免误判后重复拉起。
   */
  async activeAlive(withinMs: number = WORKER_ACTIVE_MS): Promise<WorkerPresence> {
    const rows = await this.pg.query(
      `SELECT worker_id, host, pid, last_seen FROM ${TABLE} WHERE last_seen > $1 ORDER BY last_seen DESC`,
      [Date.now() - withinMs],
    );
    const list = (rows || []) as {
      worker_id: string; host: string | null; pid: number | null; last_seen: number;
    }[];
    const localHost = os.hostname();
    const alive: typeof list = [];
    for (const r of list) {
      if (r.host === localHost && !this.isLocalWorkerAlive(Number(r.pid))) {
        await this.release(r.worker_id);
        continue;
      }
      alive.push(r);
    }
    return {
      count: alive.length,
      lastSeen: alive.length ? Number(alive[0].last_seen) : null,
      workers: alive.map((r) => r.worker_id),
    };
  }
}
