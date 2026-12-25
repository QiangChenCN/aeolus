import { Module } from '@nestjs/common';
import { DingtalkModule } from '../dingtalk/dingtalk.module.js';
import { GroupsController } from './groups.controller.js';
import { GroupsService } from './groups.service.js';

@Module({
  imports: [DingtalkModule],
  controllers: [GroupsController],
  providers: [GroupsService],
})
export class GroupsModule {}
