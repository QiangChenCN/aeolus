import { Module } from '@nestjs/common';
import { FetchModule } from '../../infra/fetch/fetch.module.js';
import { AssessmentModule } from '../assessment/assessment.module.js';
import { DeliveryModule } from '../delivery/delivery.module.js';
import { ImContactModule } from '../im-contact/im-contact.module.js';
import { AuthModule } from '../auth/auth.module.js';
import { ComputeModule } from '../compute/compute.module.js';
import { BackgroundSyncStoreService } from './background-sync-store.service.js';
import { BackgroundSyncSchedulerService } from './background-sync-scheduler.service.js';
import { UpstreamSourceSyncService } from './upstream-source-sync.service.js';
import { BackgroundSyncController } from './background-sync.controller.js';

/** 上游数据源固定周期同步模块：按源取数落本地原始层，各看板只读本地计算。 */
@Module({
  imports: [
    FetchModule,
    AssessmentModule,
    DeliveryModule,
    ImContactModule,
    AuthModule,
    ComputeModule,
  ],
  controllers: [BackgroundSyncController],
  providers: [
    BackgroundSyncStoreService,
    UpstreamSourceSyncService,
    BackgroundSyncSchedulerService,
  ],
  exports: [BackgroundSyncSchedulerService],
})
export class BackgroundSyncModule {}
