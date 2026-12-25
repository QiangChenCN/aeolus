import { Module } from '@nestjs/common';
import { AuthModule } from '../auth/auth.module.js';
import { AttendPeriodFeedbackController } from './attend-period-feedback.controller.js';
import { AttendPeriodFeedbackStoreService } from './attend-period-feedback-store.service.js';

/**
 * 排班出勤后端模块。
 *
 * PgModule 是 @Global，store 直接注入 PgService 即可。
 * 反馈表由 store 在启动时自动建表，读写均由 controller 暴露。
 */
@Module({
  imports: [AuthModule],
  controllers: [AttendPeriodFeedbackController],
  providers: [AttendPeriodFeedbackStoreService],
  exports: [AttendPeriodFeedbackStoreService],
})
export class AttendPeriodModule {}
