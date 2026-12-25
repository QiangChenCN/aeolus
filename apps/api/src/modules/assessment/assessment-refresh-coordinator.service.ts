import { Injectable, Logger } from '@nestjs/common';
import { AssessmentViolationFetchService } from './assessment-violation-fetch.service.js';
import { AssessmentDeliveryFetchService } from './assessment-delivery-fetch.service.js';
import { AssessmentCacheService } from './assessment-cache.service.js';
import { AssessmentEventBus } from './assessment-events.service.js';

export interface AssessmentRefreshOutcome {
  ok: boolean;
  violation: { ok: boolean; msg?: string; error?: string };
  delivery: { ok: boolean; msg?: string; error?: string };
  /** 各阶段耗时（毫秒）；只用于日志/排障，前端可忽略。 */
  durations_ms: { violation: number; delivery: number; total: number };
}

/**
 * 考核看板「同一天刷新」单飞：手动按钮与服务端自动 tick 共用一次取数。
 *
 * 为什么需要：手动刷新与自动 tick 各自直接打风神，重叠时会同时触发两次全站运单导出。
 * 风神导出按任务 id 认领，两个请求互相抢任务 / 排队，实测能把一次刷新从 5~15s
 * 拖到 30~180s。这里把「取数 → 落库 → 缓存失效 → SSE 广播」收口到一处，
 * 同日期的后来者直接复用在途 Promise，不再重复导出。
 */
@Injectable()
export class AssessmentRefreshCoordinatorService {
  private readonly logger = new Logger(AssessmentRefreshCoordinatorService.name);
  private readonly inFlight = new Map<string, Promise<AssessmentRefreshOutcome>>();

  constructor(
    private readonly violationSvc: AssessmentViolationFetchService,
    private readonly deliverySvc: AssessmentDeliveryFetchService,
    private readonly cacheSvc: AssessmentCacheService,
    private readonly events: AssessmentEventBus,
  ) {}

  isRefreshing(date: string): boolean {
    return this.inFlight.has(date);
  }

  refresh(date: string): Promise<AssessmentRefreshOutcome> {
    const running = this.inFlight.get(date);
    if (running) {
      this.logger.log(`考核看板刷新 ${date} 合并到已有在途刷新`);
      return running;
    }

    const started = Date.now();
    let p: Promise<AssessmentRefreshOutcome>;
    p = (async () => {
      const startedFetch = Date.now();
      // 两路必须并行：违规 CSV 与运单异步导出互不依赖，串行会让刷新耗时直接翻倍。
      const [v, d] = await Promise.all([
        this.violationSvc
          .fetchAndLand([], date)
          .catch((e) => ({ ok: false, error: (e as Error).message })),
        this.deliverySvc
          .fetchAndLand(date)
          .catch((e) => ({ ok: false, error: (e as Error).message })),
      ]);
      const violationMs = Date.now() - startedFetch;
      const deliveryMs = violationMs;

      const ok = v.ok || d.ok;
      if (ok) {
        // 取数落盘后递增共享 generation，否则 Python 一直命中进程内旧缓存，
        // 表现就是「刷新了但数字没变」。失效与 SSE 必须在两路都落盘后各做一次。
        await this.cacheSvc.invalidate(date);
        this.events.emitUpdated(date);
      }
      const result: AssessmentRefreshOutcome = {
        ok,
        violation: { ok: v.ok, msg: (v as any).msg, error: (v as any).error },
        delivery: { ok: d.ok, msg: (d as any).msg, error: (d as any).error },
        durations_ms: {
          violation: violationMs,
          delivery: deliveryMs,
          total: Date.now() - started,
        },
      };
      this.logger.log(
        `考核看板刷新 ${date} 完成：${result.durations_ms.total}ms` +
          `（违规 ${violationMs}ms / 运单 ${deliveryMs}ms，violation.ok=${v.ok}, delivery.ok=${d.ok}）`,
      );
      return result;
    })().finally(() => {
      if (this.inFlight.get(date) === p) this.inFlight.delete(date);
    });

    this.inFlight.set(date, p);
    return p;
  }
}
