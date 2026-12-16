import { Module } from '@nestjs/common';
import { FetchModule } from '../../infra/fetch/fetch.module';
import { DeliveryModule } from '../delivery/delivery.module';
import { AssessmentViolationFetchService } from './assessment-violation-fetch.service';
import { AssessmentViolationHistorySchedulerService } from './assessment-violation-history-scheduler.service';
import { AssessmentDeliveryFetchService } from './assessment-delivery-fetch.service';
import { AssessmentDeliveryHistorySchedulerService } from './assessment-delivery-history-scheduler.service';
import { AssessmentCooldownService } from './assessment-cooldown.service';
import { AssessmentCacheService } from './assessment-cache.service';
import { AssessmentEventBus, InMemoryAssessmentEventBus } from './assessment-events.service';
import { AssessmentAutoRefreshService } from './assessment-auto-refresh.service';
import { AssessmentRefreshCoordinatorService } from './assessment-refresh-coordinator.service';
import { AssessmentHistoryStoreService } from './assessment-history-store.service';
import { AssessmentDetailStoreService } from './assessment-detail-store.service';
import { VisitFetchService } from './visit-fetch.service';
import { AssessmentController } from './assessment.controller';
import { AssessmentInternalController } from './assessment-internal.controller';

/**
 * 考核看板模块（独立看板：取数 / 计算代码自管，不与其他看板共用）。
 *
 * 取数层在 Nest（违规/运单写入 PG 实时表），计算层在 Python `analytics/domains/assessment/`
 * （其自身目录，基础库 cache/order_rules/
 * teams_config 保留共用）。
 *
 * 注入 `FetchModule` 仅为复用取数基础设施 `ViolationFetchService`（风神 HTTP + GBK 解码 primitive，
 * 等同数据层 cache 的角色）—— 解析 / 分组 / 落盘命名空间均为本模块独立实现。
 */
@Module({
  imports: [FetchModule, DeliveryModule],
  controllers: [AssessmentInternalController, AssessmentController],
  providers: [
    AssessmentViolationFetchService,
    AssessmentViolationHistorySchedulerService,
    AssessmentDeliveryFetchService,
    AssessmentDeliveryHistorySchedulerService,
    AssessmentCooldownService,
    AssessmentCacheService,
    { provide: AssessmentEventBus, useClass: InMemoryAssessmentEventBus },
    AssessmentAutoRefreshService,
    AssessmentRefreshCoordinatorService,
    AssessmentHistoryStoreService,
    AssessmentDetailStoreService,
    VisitFetchService,
  ],
  exports: [
    AssessmentViolationFetchService,
    AssessmentDeliveryFetchService,
    AssessmentCooldownService,
    AssessmentCacheService,
    AssessmentEventBus,
    AssessmentAutoRefreshService,
    AssessmentHistoryStoreService,
    AssessmentDetailStoreService,
    VisitFetchService,
  ],
})
export class AssessmentModule {}
