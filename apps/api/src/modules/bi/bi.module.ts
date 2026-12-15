import { Module } from '@nestjs/common';
import { AuthModule } from '../auth/auth.module';
import { ComputeModule } from '../compute/compute.module';
import { DingtalkModule } from '../dingtalk/dingtalk.module';
import {
  BiAlertController,
  BiCoreController,
  BiGovernanceController,
  BiOpenApiAdminController,
  BiQueryController,
  BiVisualController,
} from './bi.controller';
import { BiSchemaService } from './bi-schema';
import { BiAuditService } from './governance/bi-audit.service';
import { BiAuditReadInterceptor } from './governance/bi-audit-read.interceptor';
import { BiGovernanceService } from './governance/bi-governance.service';
import { BiPermissionService } from './perm/bi-permission.service';
import { BiDatasourceService } from './datasource/bi-datasource.service';
import { BiDatasetService } from './dataset/bi-dataset.service';
import { BiRlsService } from './bi-rls';
import { BiQueryService } from './query/bi-query.service';
import { BiQueryCacheService } from './query/bi-query-cache.service';
import { BiExportService } from './query/bi-export.service';
import { BiTableCalcService } from './query/bi-table-calc.service';
import { BiChartService } from './chart/bi-chart.service';
import { BiDashboardService } from './dashboard/bi-dashboard.service';
import { BiJobQueueService } from './scheduler/bi-job-queue.service';
import { BiPreaggService } from './scheduler/bi-preagg.service';
import { BiNotifyService } from './alert/bi-notify.service';
import { BiAlertService } from './alert/bi-alert.service';
import { BiReportService } from './scheduler/bi-report.service';
import { BiApiKeyService } from './openapi/bi-api-key.service';
import { BiApiKeyGuard } from './openapi/bi-api-key.guard';
import { BiWebhookService } from './openapi/bi-webhook.service';
import { BiPluginService } from './openapi/bi-plugin.service';
import { BiOpenApiController } from './openapi/bi-openapi.controller';
import { BiNlService } from './semantic/bi-nl.service';
import { BiAiAgentService } from './ai/bi-ai-agent.service';
import { BiAiService } from './ai/bi-ai.service';
import { BiAiController } from './ai/bi-ai.controller';
import { BiOpsService } from './ops/bi-ops.service';
import { BiOpsController } from './ops/bi-ops.controller';

@Module({
  imports: [AuthModule, ComputeModule, DingtalkModule],
  controllers: [
    BiCoreController,
    BiQueryController,
    BiVisualController,
    BiAlertController,
    BiGovernanceController,
    BiOpenApiAdminController,
    BiOpenApiController,
    BiAiController,
    BiOpsController,
  ],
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
    BiQueryCacheService,
    BiExportService,
    BiTableCalcService,
    BiChartService,
    BiDashboardService,
    BiJobQueueService,
    BiPreaggService,
    BiNotifyService,
    BiAlertService,
    BiReportService,
    BiApiKeyService,
    BiApiKeyGuard,
    BiWebhookService,
    BiPluginService,
    BiNlService,
    BiAiAgentService,
    BiAiService,
    BiOpsService,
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
    BiQueryCacheService,
    BiChartService,
    BiDashboardService,
    BiJobQueueService,
    BiPreaggService,
    BiNotifyService,
    BiAlertService,
    BiReportService,
    BiApiKeyService,
    BiWebhookService,
    BiPluginService,
    BiNlService,
    BiAiAgentService,
    BiAiService,
    BiOpsService,
  ],
})
export class BiModule {}
