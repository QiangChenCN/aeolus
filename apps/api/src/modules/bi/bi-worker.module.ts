import { Module } from '@nestjs/common';
import { RootConfigModule } from '../../config/root-config.module.js';
import { PgModule } from '../pg/pg.module.js';
import { BiModule } from './bi.module.js';
import { BiSchedulerService } from './scheduler/bi-scheduler.service.js';

/**
 * BI 调度 worker 的装配体：复用 BI 业务服务，但不监听 HTTP。
 * 调度器只在此模块注册，避免 AppModule 里的 API 进程重复触发告警/报表。
 */
@Module({
  imports: [RootConfigModule, PgModule, BiModule],
  providers: [BiSchedulerService],
})
export class BiWorkerModule {}
