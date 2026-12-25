import { Module } from '@nestjs/common';
import { RootConfigModule } from '../../config/root-config.module.js';
import { PgModule } from '../pg/pg.module.js';
import { JobsModule } from '../jobs/jobs.module.js';
import { TaskExecutorService } from '../jobs/task-executor.service.js';
import { WorkerService } from '../jobs/worker.service.js';
// 复用 TasksModule：提供 TaskRegistryService / TaskHandlersService / 各流水线 provider
// （流水线依赖 Fetch/Dingtalk/Media/Render 等模块，TasksModule 已装配好）。
// TasksController / TaskRunnerService(产物) 一并被实例化但本进程不监听 HTTP，无副作用。
import { TasksModule } from '../tasks/tasks.module.js';
import { DingtalkIdModule } from '../dingtalk-id/dingtalk-id.module.js';

/**
 * worker 进程装配体：只含「抢任务 + 执行」所需依赖，不暴露 HTTP、不含 CronModule
 * （避免与 API 的 CronScheduler 重复点火）。
 *
 * RootConfigModule 必须导入：本进程的根模块就是 WorkerModule（没有 AppModule），
 * 缺了它 PgService 等依赖注入 ConfigService 会直接 DI 失败。
 */
@Module({
  imports: [RootConfigModule, PgModule, JobsModule, DingtalkIdModule, TasksModule],
  providers: [TaskExecutorService, WorkerService],
})
export class WorkerModule {}
