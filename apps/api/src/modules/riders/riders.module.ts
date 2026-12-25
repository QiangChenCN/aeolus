import { Module } from '@nestjs/common';
import { AuthModule } from '../auth/auth.module.js';
import { PgModule } from '../pg/pg.module.js';
import { RiderRosterDetailStoreService } from './rider-roster-detail-store.service.js';
import { RidersController } from './riders.controller.js';
import { RidersService } from './riders.service.js';
import { RiderImportService } from './rider-import.service.js';
import { RiderEmploymentHistoryService } from './rider-employment-history.service.js';

/**
 * 骑手管理页。
 *
 * 骑手数据完全由本地维护（手动新增/编辑、CSV 导入），不依赖上游取数基座；
 * rider_roster 保留表名，页面直接读本地表。
 */
@Module({
  imports: [AuthModule, PgModule],
  controllers: [RidersController],
  providers: [RidersService, RiderRosterDetailStoreService, RiderImportService, RiderEmploymentHistoryService],
})
export class RidersModule {}
