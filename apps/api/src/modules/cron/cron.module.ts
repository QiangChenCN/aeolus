import { Module } from '@nestjs/common';
import { StreamingModule } from '../streaming/streaming.module.js';
import { TasksModule } from '../tasks/tasks.module.js';
import { JobsModule } from '../jobs/jobs.module.js';
import { CronStoreService } from './cron-store.service.js';
import { CronSchedulerService } from './cron-scheduler.service.js';
import { CronController } from './cron.controller.js';

@Module({
  imports: [StreamingModule, TasksModule, JobsModule],
  controllers: [CronController],
  providers: [CronStoreService, CronSchedulerService],
  exports: [CronStoreService, CronSchedulerService],
})
export class CronModule {}
