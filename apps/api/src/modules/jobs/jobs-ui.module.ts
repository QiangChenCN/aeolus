import { Module } from '@nestjs/common';
import { StreamingModule } from '../streaming/streaming.module.js';
import { JobsModule } from './jobs.module.js';
import { TaskEventMirrorService } from './task-event-mirror.service.js';

/**
 * API 侧任务模块：在共享 JobsModule 之上，补充「PG→SSE 镜像器」
 * （仅 API 进程需要，worker 不需要）。不含任何执行能力。
 */
@Module({
  imports: [JobsModule, StreamingModule],
  providers: [TaskEventMirrorService],
})
export class JobsUiModule {}
