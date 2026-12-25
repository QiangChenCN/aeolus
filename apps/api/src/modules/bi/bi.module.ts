import { Module } from '@nestjs/common';
import { AuthModule } from '../auth/auth.module.js';
import { ComputeModule } from '../compute/compute.module.js';
import { DingtalkModule } from '../dingtalk/dingtalk.module.js';
import {
  BiAlertController,
  BiCoreController,
  BiGovernanceController,
  BiOpenApiAdminController,
  BiQueryController,
  BiVisualController,
} from './bi.controller.js';
import { BiSchemaService } from './bi-schema.js';
import { BiAuditService } from './governance/bi-audit.service.js';
import { BiAuditReadInterceptor } from './governance/bi-audit-read.interceptor.js';
import { BiGovernanceService } from './governance/bi-governance.service.js';
import { BiPermissionService } from './perm/bi-permission.service.js';
import { BiDatasourceService } from './datasource/bi-datasource.service.js';
import { BiDatasetService } from './dataset/bi-dataset.service.js';
import { BiRlsService } from './bi-rls.js';
import { BiQueryService } from './query/bi-query.service.js';
import { BiQueryCacheService } from './query/bi-query-cache.service.js';
import { BiExportService } from './query/bi-export.service.js';
import { BiTableCalcService } from './query/bi-table-calc.service.js';
import { BiChartService } from './chart/bi-chart.service.js';
import { BiDashboardService } from './dashboard/bi-dashboard.service.js';
import { BiJobQueueService } from './scheduler/bi-job-queue.service.js';
import { BiPreaggService } from './scheduler/bi-preagg.service.js';
import { BiNotifyService } from './alert/bi-notify.service.js';
import { BiAlertService } from './alert/bi-alert.service.js';
import { BiReportService } from './scheduler/bi-report.service.js';
import { BiApiKeyService } from './openapi/bi-api-key.service.js';
import { BiApiKeyGuard } from './openapi/bi-api-key.guard.js';
import { BiWebhookService } from './openapi/bi-webhook.service.js';
import { BiPluginService } from './openapi/bi-plugin.service.js';
import { BiOpenApiController } from './openapi/bi-openapi.controller.js';
import { BiNlService } from './semantic/bi-nl.service.js';
import { BiAiAgentService } from './ai/bi-ai-agent.service.js';
import { BiAiService } from './ai/bi-ai.service.js';
import { BiAiController } from './ai/bi-ai.controller.js';
import { BiOpsService } from './ops/bi-ops.service.js';
import { BiOpsController } from './ops/bi-ops.controller.js';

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
