import { Module } from '@nestjs/common';
import { AuthModule } from '../auth/auth.module.js';
import { StreamingService } from './streaming.service.js';
import { StreamingController } from './streaming.controller.js';

@Module({
  imports: [AuthModule],
  controllers: [StreamingController],
  providers: [StreamingService],
  exports: [StreamingService],
})
export class StreamingModule {}
