import { Module } from '@nestjs/common';
import { WecomController } from './wecom.controller.js';
import { WecomCliService } from './wecom-cli.service.js';
import { WecomConfigService } from './wecom-config.service.js';

@Module({
  controllers: [WecomController],
  providers: [WecomConfigService, WecomCliService],
  exports: [WecomConfigService, WecomCliService],
})
export class WecomModule {}
