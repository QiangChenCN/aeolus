import { Module } from '@nestjs/common';
import { AuthModule } from '../auth/auth.module';
import { PgModule } from '../pg/pg.module';
import { RiderRosterDetailStoreService } from './rider-roster-detail-store.service';
import { RidersController } from './riders.controller';
import { RidersService } from './riders.service';
import { RiderImportService } from './rider-import.service';
import { RiderEmploymentHistoryService } from './rider-employment-history.service';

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
