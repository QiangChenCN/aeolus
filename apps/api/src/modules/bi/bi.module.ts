import { Module } from '@nestjs/common';
import { AuthModule } from '../auth/auth.module';
import { ComputeModule } from '../compute/compute.module';
import { BiController } from './bi.controller';
import { BiSchemaService } from './bi-schema';
import { BiAuditService } from './governance/bi-audit.service';
import { BiDatasourceService } from './datasource/bi-datasource.service';
import { BiDatasetService } from './dataset/bi-dataset.service';
import { BiRlsService } from './bi-rls';
import { BiQueryService } from './query/bi-query.service';
import { BiExportService } from './query/bi-export.service';
import { BiTableCalcService } from './query/bi-table-calc.service';
import { BiChartService } from './chart/bi-chart.service';
import { BiDashboardService } from './dashboard/bi-dashboard.service';

@Module({
  imports: [AuthModule, ComputeModule],
  controllers: [BiController],
  providers: [
    BiSchemaService,
    BiAuditService,
    BiDatasourceService,
    BiDatasetService,
    BiRlsService,
    BiQueryService,
    BiExportService,
    BiTableCalcService,
    BiChartService,
    BiDashboardService,
  ],
  exports: [
    BiSchemaService,
    BiAuditService,
    BiDatasourceService,
    BiDatasetService,
    BiRlsService,
    BiQueryService,
    BiChartService,
    BiDashboardService,
  ],
})
export class BiModule {}
