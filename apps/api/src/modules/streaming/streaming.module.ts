import { Module } from '@nestjs/common';
import { AuthModule } from '../auth/auth.module';
import { StreamingService } from './streaming.service';
import { StreamingController } from './streaming.controller';

@Module({
  imports: [AuthModule],
  controllers: [StreamingController],
  providers: [StreamingService],
  exports: [StreamingService],
})
export class StreamingModule {}
