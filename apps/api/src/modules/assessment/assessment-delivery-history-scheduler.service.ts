import { Injectable, Logger, OnModuleInit } from '@nestjs/common';
import { DeliveryHistoryStoreService } from '../delivery/delivery-history-store.service.js';
import { AssessmentDetailStoreService } from './assessment-detail-store.service.js';
import { backfillDates } from './assessment-date.util.js';
import { UpstreamFetchGateService } from '../../common/upstream-fetch-gate.service.js';
import { DailyBackfillStatusService } from '../../common/daily-backfill-status.service.js';

/**
 * 考核看板历史运单回补水位任务。
 *
 * 2026-12-12 起 `delivery` 表下线：历史运单统一存 `delivery_history`，由运单明细看板的
 * `DeliveryHistoryService`（默认每日 04:00 滚动 T-1~T-7，周期可配置，整日覆盖）单一写入。本任务不再取数
 * 写库（避免与其并发写同一张表），改为检查 `delivery_history` 各日期是否已有完整全天数据，
 * 有则打回补水位 `assessment_backfill_state.delivery_ok`，供 Python 计算侧放行该历史日。
 *
 * 水位粒度仍是「运单 + 违规」两路独立，违规回补任务另在 `AssessmentViolationHistorySchedulerService`。
 */
@Injectable()
export class AssessmentDeliveryHistorySchedulerService implements OnModuleInit {
  private readonly logger = new Logger(AssessmentDeliveryHistorySchedulerService.name);

  /** 回补深度：前 7 天（T-1 ~ T-7）。 */
  private static readonly BACKFILL_DAYS = 7;

  constructor(
    private readonly historyStore: DeliveryHistoryStoreService,
    private readonly detail: AssessmentDetailStoreService,
    private readonly gate: UpstreamFetchGateService,
    private readonly dailyStatus: DailyBackfillStatusService,
  ) {}

  onModuleInit(): void {
    this.logger.log('考核历史运单回补水位已就绪（按配置周期检查 delivery_history → 打水位）');
  }

  /** 检查前 7 天运单历史并打水位（由定时取数调度器按周期触发）。 */
  async dailyBackfill(): Promise<void> {
    const days = AssessmentDeliveryHistorySchedulerService.BACKFILL_DAYS;
    const dates = backfillDates(days);
    const started = Date.now();
    const okDays = await this.gate.runExclusive('cron:assessment-delivery-history', async () => {
      this.logger.log(`历史运单水位检查开始：${dates[0]} ~ ${dates[dates.length - 1]}`);
      const stats = await this.historyStore.statsOf(dates);
      let ok = 0;
      for (const s of stats) {
        if (s.rows > 0) {
          await this.detail.markBackfill('delivery', s.date, s.rows);
          ok += 1;
        } else {
          this.logger.warn(`历史运单水位 ${s.date}：delivery_history 无数据，等待其滚动任务写入`);
        }
      }
      this.logger.log(`历史运单水位检查完成：${ok}/${dates.length} 天有数据`);
      return ok;
    });
    if (okDays === null) {
      await this.dailyStatus.record(
        'assessment-delivery-history', 'skipped', '上游取数闸门忙，本轮跳过', null, Date.now() - started,
      );
      return;
    }
    const msg = `历史运单水位检查完成：${okDays}/${dates.length} 天有数据`;
    await this.dailyStatus.record(
      'assessment-delivery-history', okDays === dates.length ? 'success' : 'failed',
      msg, okDays, Date.now() - started,
    );
  }
}
