import { Injectable, Logger, OnModuleInit } from '@nestjs/common';
import { AssessmentViolationFetchService } from './assessment-violation-fetch.service.js';
import { backfillDates } from './assessment-date.util.js';
import { UpstreamFetchGateService } from '../../common/upstream-fetch-gate.service.js';
import { DailyBackfillStatusService } from '../../common/daily-backfill-status.service.js';

/**
 * 考核看板历史违规处罚明细回补定时任务。
 *
 * 手动 / 自动刷新只写实时表 `violation_realtime`（当天最后一次刷新前的处罚明细，
 * 属残缺快照），历史表 `violation` 不再随刷新写入；本任务默认每日 04:00（北京时间，
 * 周期可配置）统一回补前 7 天（T-1 ~ T-7）的全天违规明细，historyOnly 只写历史表、不碰今日实时表。
 *
 * 设计要点（与运单回补 AssessmentDeliveryHistorySchedulerService 同构）：
 *   · 回补 7 天而非仅 T-1：容忍某天回补失败 / 服务停机跨天，次日自动重补；
 *   · 逐日串行取数，避免并发触发风神限流；单日失败不中断其余日期；
 *   · 取数窗口为全天（00:00 ~ 23:59:59），处罚明细在次日回补时已完结，历史聚合
 *     不再混入「截至刷新时刻」的残缺口径。
 */
@Injectable()
export class AssessmentViolationHistorySchedulerService implements OnModuleInit {
  private readonly logger = new Logger(AssessmentViolationHistorySchedulerService.name);

  /** 回补深度：前 7 天（T-1 ~ T-7）。 */
  private static readonly BACKFILL_DAYS = 7;

  constructor(
    private readonly violation: AssessmentViolationFetchService,
    private readonly gate: UpstreamFetchGateService,
    private readonly dailyStatus: DailyBackfillStatusService,
  ) {}

  onModuleInit(): void {
    this.logger.log('考核历史违规回补已就绪（按配置周期回补前 7 天 → violation）');
  }

  /** 回补前 7 天的全天违规明细到历史表（由定时取数调度器按周期触发）。 */
  async dailyBackfill(): Promise<void> {
    const started = Date.now();
    const days = AssessmentViolationHistorySchedulerService.BACKFILL_DAYS;
    const okDays = await this.gate.runExclusive('cron:assessment-violation-history', async () => {
      this.logger.log(`历史违规回补开始：T-1 ~ T-${days}`);
      let ok = 0;
      for (const ds of backfillDates(days)) {
        try {
          // 违规取数为全站口径，fetchAndLand 忽略 teams 入参，这里传空即可。
          const r = await this.violation.fetchAndLand([], ds, { historyOnly: true });
          if (r.ok) {
            ok += 1;
            this.logger.log(`历史违规回补 ${ds}：${r.msg}`);
          } else {
            this.logger.warn(`历史违规回补 ${ds} 失败：${r.msg}（保留原数据，次日重补）`);
          }
        } catch (e) {
          this.logger.error(`历史违规回补 ${ds} 异常：${(e as Error).message}（继续后续日期）`);
        }
      }
      this.logger.log(`历史违规回补完成：成功 ${ok}/${days} 天`);
      return ok;
    });
    if (okDays === null) {
      await this.dailyStatus.record(
        'assessment-violation-history', 'skipped', '上游取数闸门忙，本轮跳过', null, Date.now() - started,
      );
      return;
    }
    const msg = `历史违规回补完成：成功 ${okDays}/${days} 天`;
    await this.dailyStatus.record(
      'assessment-violation-history', okDays === days ? 'success' : 'failed',
      msg, okDays, Date.now() - started,
    );
  }
}
