import { Module } from '@nestjs/common';
import { PhotoRectifyController } from './photo-rectify.controller.js';
import { PhotoRectifyService } from './photo-rectify.service.js';

@Module({
  controllers: [PhotoRectifyController],
  providers: [PhotoRectifyService],
})
export class PhotoRectifyModule {}
