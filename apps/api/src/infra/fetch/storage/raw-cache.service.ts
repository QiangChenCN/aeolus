import { Injectable, Logger } from '@nestjs/common';
import * as fs from 'fs';
import * as path from 'path';
import { dirs } from '../../../config/paths';
import { CacheGenerationService } from './cache-generation.service';

/**
 * 原始数据落盘的**唯一写入方**（原 Python `dashboard/standard/cache.py::save_raw`）。
 *
 * 为什么集中到 Nest：取数已全部归 NestJS，而「原始层落盘的时机」就是「取数成功的瞬间」
 * —— 写成 Python 侧的分支等于让两个进程都知道格式。现在格式只写在这一处，
 * Python 只保留**读**（`cache.load_raw`，计算的输入端口）。
 *
 * 格式必须与迁移前逐字节兼容（下游 Python 计算直接读这些文件）：
 *   `apps/api/runtime/raw/{kind}_{team}_{date}.json`，`JSON.stringify(payload)`（无缩进、UTF-8 原样），
 *   非空才写（避免把已有数据冲成空）。
 *
 * kind 语义（与 Python `cache.RAW_KINDS` 一致）：
 *   · orders    运单明细原始行        list[dict]
 *   · sched     排班目标展平行        list[dict]
 *   · att       实时考勤原始快照      {tc, rows, fetched_at}
 *                 （tc 随数据一起落盘，重算时复用拉取时的时段，避免「拉的是午高峰、
 *                   重算按晚高峰算」的口径漂移）
 *   · violation 违规处罚明细          {date, team_id, fetched_at, fetch_ok, fetch_error, rows}
 *                 （包一层 dict，使「已刷新但 0 条」与「未刷新」可区分）
 *
 * 注意：**结果层**（`dashboard/standard/cache/{rider,ach}_*.json`）已**删除**——
 * 全仓无任何读取方（Python 无 `CACHE.load(` 调用、前端/Nest 亦不读），是 write-only 死物。
 */
export const RAW_KINDS = ['orders', 'sched', 'att', 'violation'] as const;
export type RawKind = (typeof RAW_KINDS)[number];

/**
 * 写原始层时的可选项。
 *
 * `notify`：写成功后是否递增共享 cache generation，**默认 true（安全默认）**。
 *
 * 为什么默认递增：Python 的 `_RESULT_CACHE` 是计算进程内的 memoization，Nest 直接写盘它
 * 不会自动感知。漏一次失效，看板就返回过期聚合结果（2026-09-23 排查过同类事故）。
 * 现在失效不再 HTTP 推给 Python，而是写 `cache-generation.json`；Python 在命中缓存前
 * 自己校验代号，天然适配 gunicorn 多 worker。
 */
export interface RawWriteOptions {
  notify?: boolean;
}

/** 北京时间当天 `YYYY-MM-DD`（与 Python `cache.today_ymd` 同口径）。 */
export function todayYmd(now: Date = new Date()): string {
  const d = new Date(now.getTime() + 8 * 3600 * 1000);
  const p = (n: number) => String(n).padStart(2, '0');
  return `${d.getUTCFullYear()}-${p(d.getUTCMonth() + 1)}-${p(d.getUTCDate())}`;
}

/** 北京时间 `YYYY-MM-DD HH:MM:SS`（与 Python `%Y-%m-%d %H:%M:%S` 同口径）。 */
export function nowStamp(now: Date = new Date()): string {
  const d = new Date(now.getTime() + 8 * 3600 * 1000);
  const p = (n: number) => String(n).padStart(2, '0');
  return (
    `${d.getUTCFullYear()}-${p(d.getUTCMonth() + 1)}-${p(d.getUTCDate())} ` +
    `${p(d.getUTCHours())}:${p(d.getUTCMinutes())}:${p(d.getUTCSeconds())}`
  );
}

function isEmpty(v: unknown): boolean {
  if (v == null) return true;
  if (Array.isArray(v) || typeof v === 'string') return v.length === 0;
  if (typeof v === 'object') return Object.keys(v as object).length === 0;
  return false;
}

@Injectable()
export class RawCacheService {
  private readonly logger = new Logger(RawCacheService.name);
  private readonly dataDir: string;
  /** 结果层目录（dashboard/standard/cache）——只剩 apps/api/runtime/pace_state.json 等非本服务产物。 */
  readonly cacheDir: string;

  constructor(private readonly generation: CacheGenerationService) {
    // 经统一路径契约（config/paths.json），与 services/compute 同口径、物理路径不变。
    this.dataDir = dirs.runtime('raw');
    this.cacheDir = dirs.sharedCache();
  }

  /** 原始层文件路径（供诊断）。 */
  rawPath(kind: RawKind, team: string, date: string): string {
    return path.join(this.dataDir, `${kind}_${team}_${date}.json`);
  }

  /**
   * 写原始层（对应 Python `cache.save_raw`）：非空才写，成功返回 true。
   *
   * 写成功后**默认**递增该 team/date 的共享 cache generation（见 `RawWriteOptions.notify`）：
   * 让「写了一版新数据」与「让计算进程重算」成为同一件事。写入失败只告警、不改变落盘结果。
   *
   * 与 Python 版一致的失败语义：抛错由调用方决定怎么处理（Python 原实现是吞掉返回 False，
   * 但 `save_raw` 的调用方都处于已被外层 try 包裹的刷新流程里）。
   */
  saveRaw(
    kind: RawKind,
    team: string,
    payload: unknown,
    date: string,
    opts?: RawWriteOptions,
  ): boolean {
    if (!(RAW_KINDS as readonly string[]).includes(kind)) {
      throw new Error(`未知原始数据类型: ${kind}（可用 ${RAW_KINDS.join('/')}）`);
    }
    if (isEmpty(payload)) return false;
    try {
      fs.mkdirSync(this.dataDir, { recursive: true });
      fs.writeFileSync(this.rawPath(kind, team, date), JSON.stringify(payload), 'utf-8');
    } catch (e) {
      this.logger.error(`落盘失败 ${kind}_${team}_${date}: ${(e as Error).message}`);
      throw e;
    }
    // 只在**真正写了**之后通知：空 payload 没写文件，缓存里的旧结果仍是有效的。
    if (opts?.notify !== false) {
      void this.invalidateResults([String(team)], String(date));
    }
    return true;
  }

  /**
   * 写站点违规明细（对应 Python `dashboard/realtime/violations.py::save_team`）。
   *
   * `ok=false` 表示本次拉取失败：**仍然落盘**（保留旧 rows 便于事后回查），但置
   * `fetch_ok=false`，使读侧 `load_team` 返回 None → 看板显示「—」。
   * 为什么必须记这个标记：同一天常被反复刷新，若某次失败却什么都不写，盘上留着上次
   * 成功的旧数据，看板会把它当当天数据继续算 —— 数字照常显示但已失真、全程无报错
   * （2026-09-22 排查 401 时发现的静默失真风险）。
   */
  saveViolation(
    team: string,
    date: string,
    rows: unknown[],
    ok = true,
    error?: unknown,
    opts?: RawWriteOptions,
  ): boolean {
    const err = ok ? null : String(error ?? '').slice(0, 300) || null;
    const payload = {
      date,
      team_id: String(team),
      fetched_at: nowStamp(),
      fetch_ok: !!ok,
      fetch_error: err,
      rows: rows ?? [],
    };
    return this.saveRaw('violation', String(team), payload, date, opts);
  }

  /**
   * 数据变化后递增共享 generation；Python 命中结果缓存前会自行校验代号。
   *
   * 调用时机：`saveRaw` / `saveViolation` 写成功后默认自动调用；写 PG 的看板刷新显式调用。
   * 保留 async 签名是为了不改动现有调用点；实际写入是同步的，失败只告警不影响落盘。
   */
  async invalidateResults(teams: string[], date: string): Promise<void> {
    this.generation.bump(teams, date);
  }

  /**
   * 配置变化后递增全局 generation：所有看板的口径都可能受影响，必须全量失效。
   */
  async invalidateAll(): Promise<void> {
    this.generation.bumpAll();
  }
}
