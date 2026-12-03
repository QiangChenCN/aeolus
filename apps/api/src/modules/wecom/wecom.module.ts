import { Module } from '@nestjs/common';
import { WecomController } from './wecom.controller';
import { WecomCliService } from './wecom-cli.service';
import { WecomConfigService } from './wecom-config.service';

@Module({
  controllers: [WecomController],
  providers: [WecomConfigService, WecomCliService],
  exports: [WecomConfigService, WecomCliService],
})
export class WecomModule {}
