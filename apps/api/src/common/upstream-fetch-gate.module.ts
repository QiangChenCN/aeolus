import { Global, Module } from '@nestjs/common';
import { UpstreamFetchGateService } from './upstream-fetch-gate.service.js';
import { DailyBackfillStatusService } from './daily-backfill-status.service.js';

/** 全局共享的上游取数闸门与日补运行状态，供后台同步与各历史日补服务注入。 */
@Global()
@Module({
  providers: [UpstreamFetchGateService, DailyBackfillStatusService],
  exports: [UpstreamFetchGateService, DailyBackfillStatusService],
})
export class UpstreamFetchGateModule {}
