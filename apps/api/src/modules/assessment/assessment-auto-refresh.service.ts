import { Injectable, Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { VisitFetchService } from './visit-fetch.service.js';
import {
  AssessmentRefreshCoordinatorService,
  AssessmentRefreshOutcome,
} from './assessment-refresh-coordinator.service.js';

/**
 * 考核看板「后台同步执行器」—— 只负责执行一次取数并提供调度时钟，不再自带定时器。
 *
 * 调度由 `BackgroundSyncSchedulerService` 全天固定周期统一触发；前端「自动刷新」开关
 * 只控制前端自身行为（SSE 断开时的回退轮询），不会关闭服务端同步。
 * 取数落盘后失效 Python 缓存并广播 `updated`，所有在线前端实时回读。
 */
@Injectable()
export class AssessmentAutoRefreshService {
  private readonly logger = new Logger(AssessmentAutoRefreshService.name);
  private lastFetch = 0;
  private nextFetchAt = 0;
  /** 当前生效周期：由后台同步主驱动作业的周期写入，前端开关不影响。 */
  private intervalSec: number;

  constructor(
    private readonly visitSvc: VisitFetchService,
    private readonly refresher: AssessmentRefreshCoordinatorService,
    private readonly config: ConfigService,
  ) {
    const sec = Number(this.config.get<string>('ASSESSMENT_AUTO_REFRESH_SEC') || '600');
    this.intervalSec = Number.isFinite(sec) && sec > 0 ? sec : 600;
  }

  /** 由后台同步调度器在每次触发时写入权威时钟与周期，供前端倒计时与回退轮询。 */
  markRun(startedAtMs: number, nextAtMs: number, intervalSec?: number): void {
    this.lastFetch = startedAtMs;
    this.nextFetchAt = nextAtMs;
    if (intervalSec && Number.isFinite(intervalSec) && intervalSec > 0) {
      this.intervalSec = intervalSec;
    }
  }

  /** 供 GET / SSE 下发调度时钟：前端据此按绝对到期时刻倒计时。 */
  getConfig(): {
    enabled: boolean;
    intervalSec: number;
    server_time_ms: number;
    last_fetch_ms: number | null;
    next_fetch_at: number | null;
  } {
    return {
      enabled: true, // 后台固定周期同步始终开启，与前端开关解耦
      intervalSec: this.intervalSec,
      server_time_ms: Date.now(),
      last_fetch_ms: this.lastFetch > 0 ? this.lastFetch : null,
      next_fetch_at: this.nextFetchAt > 0 ? this.nextFetchAt : null,
    };
  }

  /** 走统一协调器取数（与手动刷新单飞）→ 商家拜访取数。 */
  async refreshAll(date: string): Promise<AssessmentRefreshOutcome> {
    const r = await this.refresher.refresh(date);
    if (!r.ok) {
      this.logger.warn(
        `考核看板自动取数两路均未成功：${r.violation.error || r.violation.msg} / ${r.delivery.error || r.delivery.msg}`,
      );
    }
    // 商家拜访取数（尽力而为，失败不影响主流程）：落历史库，供历史区间聚合读取。
    try {
      const visit = await this.visitSvc.fetchAndLand(undefined, date);
      if (!visit.ok) this.logger.warn('考核看板商家拜访取数未成功：' + visit.msg);
    } catch (ve) {
      this.logger.warn('考核看板商家拜访取数异常：' + (ve as Error).message);
    }
    return r;
  }
}
