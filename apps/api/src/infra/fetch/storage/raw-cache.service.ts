import { Injectable, Logger } from '@nestjs/common';
import * as fs from 'fs';
import * as path from 'path';
import { dirs } from '../../../config/paths.js';
import { CacheGenerationService } from './cache-generation.service.js';
// 兼容历史深导入（多个看板 controller 从本文件 import todayYmd）：统一由 common/date.util 提供。
export { todayYmd, nowStamp } from '../../../common/date.util.js';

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
 * kind 语义（2026-12-30 收敛后只剩 sched 一类文件）：
 *   · sched     排班目标展平行        list[dict]
 * 运单明细唯一落点是 PG `biz.delivery_realtime`（当天）+ `biz.delivery_history`（历史），
 * 不再落 JSON；违规处罚明细唯一落点是 PG `biz.violation_realtime` / `biz.violation`，
 * 不再落 JSON —— 两者的遗留 raw 文件已删除，这里也不再保留对应 kind。
 *
 * 实时考勤不在此列：它只写 `biz.attendance_realtime`，本服务不再具备落该 JSON 的能力。
 *
 * 注意：**结果层**（`dashboard/standard/cache/{rider,ach}_*.json`）已**删除**——
 * 全仓无任何读取方（Python 无 `CACHE.load(` 调用、前端/Nest 亦不读），是 write-only 死物。
 */
export const RAW_KINDS = ['sched'] as const;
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
   * 读原始层（与 `saveRaw` 对称）：文件不存在 / 损坏返回 null。
   *
   * 供 Nest 侧读取 Python 计算层的同一份输入（如标准达成播报读排班原始层），
   * 路径与写入方共用 `rawPath`，避免两处路径逻辑分叉。
   */
  readRaw<T = unknown>(kind: RawKind, team: string, date: string): T | null {
    const p = this.rawPath(kind, team, date);
    if (!fs.existsSync(p)) return null;
    try {
      return JSON.parse(fs.readFileSync(p, 'utf-8')) as T;
    } catch (e) {
      this.logger.error(`读取原始层失败 ${kind}_${team}_${date}: ${(e as Error).message}`);
      return null;
    }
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
   * 写站点违规明细 —— **已删除**（2026-12-30 收敛）。
   *
   * 违规处罚明细的唯一落点是 PG `biz.violation_realtime`（当天快照）与 `biz.violation`（历史），
   * 由 `ViolationStoreService` / `RealtimeStoreService` 写入；读侧（Python 计算层）也只认这两张表。
   * 原先额外落一份 `runtime/raw/violation_*.json`，全仓已无任何读取方（Python 测试
   * `test_data_scope.py` 明确断言「共享 raw/violation_* 即使落盘存在也读不到」），属死落点。
   */

  /**
   * 数据变化后递增共享 generation；Python 命中结果缓存前会自行校验代号。
   *
   * 调用时机：`saveRaw` 写成功后默认自动调用；写 PG 的看板刷新显式调用。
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
