import { Module } from '@nestjs/common';
import { DingtalkService } from './dingtalk.service.js';
import { DingtalkController } from './dingtalk.controller.js';

@Module({
  controllers: [DingtalkController],
  providers: [DingtalkService],
  exports: [DingtalkService],
})
export class DingtalkModule {}
