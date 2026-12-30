import { Module } from '@nestjs/common';
import { AuthModule } from '../auth/auth.module.js';
import { StreamingModule } from '../streaming/streaming.module.js';
import { FetchModule } from '../../infra/fetch/fetch.module.js';
import { DingtalkModule } from '../dingtalk/dingtalk.module.js';
import { MediaModule } from '../media/media.module.js';
import { NotifyModule } from '../notify/notify.module.js';
import { RenderModule } from '../render/render.module.js';
import { JobsModule } from '../jobs/jobs.module.js';
import { DeliveryModule } from '../delivery/delivery.module.js';
import { TaskRunnerService } from './task-runner.service.js';
import { TaskRegistryService } from './task-registry.service.js';
import { TaskHandlersService } from './task-handlers.service.js';
import { TasksController } from './tasks.controller.js';
import { OrangeStormPipeline } from './pipelines/orange-storm.pipeline.js';
import { RuleDocPipeline } from './pipelines/rule-doc.pipeline.js';
import { TaskBoardPipeline } from './pipelines/task-board.pipeline.js';
import { AppealReminderPipeline } from './pipelines/appeal-reminder.pipeline.js';
import { AttendancePipeline } from './pipelines/attendance.pipeline.js';
import { PeriodShortfallPipeline } from './pipelines/period-shortfall.pipeline.js';
import { TaskEquipmentPipeline } from './pipelines/task-equipment.pipeline.js';
import { OrangeStormAppealPipeline } from './pipelines/orange-storm-appeal.pipeline.js';
import { StandardBroadcastPipeline } from './pipelines/standard-broadcast.pipeline.js';

@Module({
  imports: [
    AuthModule,
    StreamingModule,
    FetchModule,
    DingtalkModule,
    MediaModule,
    NotifyModule,
    RenderModule,
    JobsModule,
    DeliveryModule,
  ],
  controllers: [TasksController],
  providers: [
    TaskRunnerService,
    TaskRegistryService,
    TaskHandlersService,
    OrangeStormPipeline,
    RuleDocPipeline,
    TaskBoardPipeline,
    AppealReminderPipeline,
    AttendancePipeline,
    PeriodShortfallPipeline,
    TaskEquipmentPipeline,
    OrangeStormAppealPipeline,
    StandardBroadcastPipeline,
  ],
  exports: [TaskRunnerService, TaskRegistryService, TaskHandlersService],
})
export class TasksModule {}
