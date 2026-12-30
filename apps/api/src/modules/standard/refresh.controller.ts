import { RequirePerm } from '../../common/decorators/require-perm.decorator.js';
import { Body, Controller, Get, Post, Req } from '@nestjs/common';
import type { Request } from 'express';
import { RefreshRunnerService } from '../../infra/fetch/runners/refresh-runner.service.js';
import { RawCacheService, RAW_KINDS, RawKind } from '../../infra/fetch/storage/raw-cache.service.js';
import {
  AttendanceRealtimeStoreService,
  ATTENDANCE_KIND,
} from '../../infra/fetch/storage/attendance-realtime-store.service.js';

/**
 * 全量刷新入口（`/api/standard/refresh-all` + `-status`）。
 *
 * 原先由 Nest 代理给 Python `dashboard/standard/refresh_all.py`，现已原生化：
 * 编排在 `RefreshRunnerService`（阶段调度 / 状态机 / 日志 / 单飞），计算在 Python
 * （`/api/compute/{violations,rider-dimension,achievement}`）。
 *
 * 频控（60s/用户 + 15s 全局间隔）、数据权限收敛（受限用户只刷可见站点，收敛为空必须 403）
 * 与单飞语义都实现在 runner 里 —— 因为 `ProxyController` 的 `standard/{*path}` 通配也会
 * 命中这个路径，两处必须走同一份逻辑。本控制器只做 HTTP 粘合。
 */
@Controller('api')
export class RefreshController {
  constructor(
    private readonly runner: RefreshRunnerService,
    private readonly raw: RawCacheService,
    private readonly attStore: AttendanceRealtimeStoreService,
  ) {}

  @RequirePerm('data:refresh')
  @Post('standard/refresh-all')
  start(
    @Req() req: Request,
    @Body() body: { teams?: unknown; start?: string; end?: string },
  ) {
    return this.runner.startFromRequest(req, body);
  }

  @RequirePerm('view')
  @Get('standard/refresh-all-status')
  status(@Req() req: Request) {
    return { ok: true, status: this.runner.status(req) };
  }

  /**
   * 原始层写端点（手动回填用）。
   *
   * `kind=att` 走实时考勤专用表（清空重写，不经 RawCacheService），
   * 其余 kind（当前只有 sched）落 `runtime/raw/sched_*.json`。
   *
   * 运单（orders）与违规（violation）已收敛到 PG 表，不再有 JSON 原始层 kind。
   */
  @RequirePerm('view')
  @Post('standard/raw')
  async saveRaw(
    @Body()
    body: {
      kind?: string;
      team?: string;
      date?: string;
      payload?: unknown;
    },
  ) {
    const kind = String(body?.kind || '');
    const team = String(body?.team ?? '').trim();
    const date = String(body?.date ?? '').trim();
    // att 不是 JSON raw kind，但保留入口做手动回填：直接路由到专用表。
    const accepted: string[] = [...RAW_KINDS, ATTENDANCE_KIND];
    if (!accepted.includes(kind)) {
      return { ok: false, error: `kind 非法：${body?.kind}（可用 ${accepted.join('/')}）` };
    }
    if (!team || !date) return { ok: false, error: '缺少 team 或 date' };
    try {
      let saved: boolean;
      if (kind === ATTENDANCE_KIND) {
        saved = await this.attStore.replaceSnapshot(team, date, body?.payload);
        if (saved) await this.raw.invalidateResults([team], date);
      } else {
        saved = this.raw.saveRaw(kind as RawKind, team, body?.payload, date);
      }
      return { ok: true, saved, skipped: !saved ? 'payload 为空，按约定不写' : null };
    } catch (e) {
      return { ok: false, error: (e as Error).message };
    }
  }
}
