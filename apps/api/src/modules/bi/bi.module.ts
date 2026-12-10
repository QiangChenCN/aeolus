import { Module } from '@nestjs/common';
import { AuthModule } from '../auth/auth.module';
import { ComputeModule } from '../compute/compute.module';
import { DingtalkModule } from '../dingtalk/dingtalk.module';
import { BiController } from './bi.controller';
import { BiSchemaService } from './bi-schema';
import { BiAuditService } from './governance/bi-audit.service';
import { BiAuditReadInterceptor } from './governance/bi-audit-read.interceptor';
import { BiGovernanceService } from './governance/bi-governance.service';
import { BiPermissionService } from './perm/bi-permission.service';
import { BiDatasourceService } from './datasource/bi-datasource.service';
import { BiDatasetService } from './dataset/bi-dataset.service';
import { BiRlsService } from './bi-rls';
import { BiQueryService } from './query/bi-query.service';
import { BiExportService } from './query/bi-export.service';
import { BiTableCalcService } from './query/bi-table-calc.service';
import { BiChartService } from './chart/bi-chart.service';
import { BiDashboardService } from './dashboard/bi-dashboard.service';
import { BiJobQueueService } from './scheduler/bi-job-queue.service';
import { BiNotifyService } from './alert/bi-notify.service';
import { BiAlertService } from './alert/bi-alert.service';
import { BiReportService } from './scheduler/bi-report.service';

@Module({
  imports: [AuthModule, ComputeModule, DingtalkModule],
  controllers: [BiController],
  providers: [
    BiSchemaService,
    BiAuditService,
    BiAuditReadInterceptor,
    BiPermissionService,
    BiGovernanceService,
    BiDatasourceService,
    BiDatasetService,
    BiRlsService,
    BiQueryService,
    BiExportService,
    BiTableCalcService,
    BiChartService,
    BiDashboardService,
    BiJobQueueService,
    BiNotifyService,
    BiAlertService,
    BiReportService,
  ],
  exports: [
    BiSchemaService,
    BiAuditService,
    BiPermissionService,
    BiGovernanceService,
    BiDatasourceService,
    BiDatasetService,
    BiRlsService,
    BiQueryService,
    BiChartService,
    BiDashboardService,
    BiJobQueueService,
    BiNotifyService,
    BiAlertService,
    BiReportService,
  ],
})
export class BiModule {}
