import { Controller, Get, Post, Put, Delete, Body, Param, Query, Req, Res, UseInterceptors } from '@nestjs/common';
import type { Request, Response } from 'express';
import { RequirePerm } from '../../common/decorators/require-perm.decorator';
import { requestActor, requestAllowedTeamIds } from '../../common/perm-request.util';
import { extractToken } from '../../common/token.util';
import { AuthService } from '../auth/auth.service';
import { DataPermService } from '../auth/data-perm.service';
import { BiAuditService } from './governance/bi-audit.service';
import { BiAuditReadInterceptor } from './governance/bi-audit-read.interceptor';
import { BiPermissionService } from './perm/bi-permission.service';
import { BiGovernanceService } from './governance/bi-governance.service';
import { BiDatasourceService } from './datasource/bi-datasource.service';
import { BiDatasetService } from './dataset/bi-dataset.service';
import { BiQueryService, type BiQueryContext } from './query/bi-query.service';
import { BiExportService } from './query/bi-export.service';
import { BiTableCalcService } from './query/bi-table-calc.service';
import { BiChartService } from './chart/bi-chart.service';
import { BiDashboardService } from './dashboard/bi-dashboard.service';
import { BiAlertService } from './alert/bi-alert.service';
import { BiReportService } from './scheduler/bi-report.service';
import { BiJobQueueService } from './scheduler/bi-job-queue.service';
import { BiApiKeyService } from './openapi/bi-api-key.service';
import { BiWebhookService } from './openapi/bi-webhook.service';
import { BiPluginService } from './openapi/bi-plugin.service';
import { BiNlService } from './semantic/bi-nl.service';
import { BiRlsService } from './bi-rls';

/**
 * BI API 统一入口（前缀 /api/bi）。Phase 2 覆盖查询引擎 C1–C8 与权限安全 G1–G4。
 * 所有路由显式声明 @RequirePerm，AccessGuard 启动自检会强制检查，缺一个都拒绝启动。
 */
@Controller('api/bi')
@UseInterceptors(BiAuditReadInterceptor)
export class BiController {
  constructor(
    private readonly auth: AuthService,
    private readonly dataPerm: DataPermService,
    private readonly datasources: BiDatasourceService,
    private readonly datasets: BiDatasetService,
    private readonly audit: BiAuditService,
    private readonly queries: BiQueryService,
    private readonly exporter: BiExportService,
    private readonly tableCalc: BiTableCalcService,
    private readonly charts: BiChartService,
    private readonly dashboards: BiDashboardService,
    private readonly alerts: BiAlertService,
    private readonly reports: BiReportService,
    private readonly jobs: BiJobQueueService,
    private readonly rls: BiRlsService,
    private readonly perms: BiPermissionService,
    private readonly governance: BiGovernanceService,
    private readonly apiKeys: BiApiKeyService,
    private readonly webhooks: BiWebhookService,
    private readonly plugins: BiPluginService,
    private readonly nl: BiNlService,
  ) {}

  private queryContext(req: Request): BiQueryContext {
    const token = extractToken(req);
    const session = this.auth.getSession(token);
    const user = session ? String(session.user || 'unknown') : 'anonymous';
    const role = session ? String(session.role || '') : '';
    return {
      actor: requestActor(this.auth, req),
      user,
      role,
      scope: requestAllowedTeamIds(this.auth, this.dataPerm, req),
      canSeeSensitive: !!session && this.auth.hasPerm(role, 'bi:admin'),
      token: token || undefined,
    };
  }

  @RequirePerm('bi:view')
  @Get()
  status(): { ok: boolean; phase: number; service: string } {
    return { ok: true, phase: 9, service: 'bi' };
  }

  // ---- 数据源 A1–A8 -------------------------------------------------------

  @RequirePerm('bi:admin')
  @Post('datasources')
  createDatasource(@Body() body: Record<string, any>, @Req() req: Request) {
    return this.datasources.create(body, requestActor(this.auth, req));
  }

  @RequirePerm('bi:view')
  @Get('datasources')
  listDatasources() {
    return this.datasources.list();
  }

  @RequirePerm('bi:view')
  @Get('datasources/:id')
  getDatasource(@Param('id') id: string) {
    return this.datasources.get(id);
  }

  @RequirePerm('bi:admin')
  @Put('datasources/:id')
  updateDatasource(
    @Param('id') id: string,
    @Body() body: Record<string, any>,
    @Req() req: Request,
  ) {
    return this.datasources.update(id, body, requestActor(this.auth, req));
  }

  @RequirePerm('bi:admin')
  @Delete('datasources/:id')
  removeDatasource(@Param('id') id: string, @Req() req: Request) {
    return this.datasources.remove(id, requestActor(this.auth, req));
  }

  @RequirePerm('bi:admin')
  @Post('datasources/:id/test')
  testDatasource(@Param('id') id: string, @Req() req: Request) {
    return this.datasources.test(id, requestActor(this.auth, req));
  }

  @RequirePerm('bi:view')
  @Get('datasources/:id/schema')
  datasourceSchema(
    @Param('id') id: string,
    @Query('table') table: string | undefined,
    @Req() req: Request,
  ) {
    return this.datasources.schema(id, table, requestActor(this.auth, req));
  }

  @RequirePerm('bi:view')
  @Get('datasources/:id/sample')
  datasourceSample(
    @Param('id') id: string,
    @Query('table') table: string,
    @Query('limit') limit: string | undefined,
    @Req() req: Request,
  ) {
    return this.datasources.sample(id, table, Number(limit) || 10, requestActor(this.auth, req));
  }

  // ---- 数据集与语义层 B1–B9 ----------------------------------------------

  @RequirePerm('bi:edit')
  @Post('datasets')
  createDataset(@Body() body: Record<string, any>, @Req() req: Request) {
    return this.datasets.create(body, requestActor(this.auth, req));
  }

  @RequirePerm('bi:view')
  @Get('datasets')
  listDatasets() {
    return this.datasets.list();
  }

  @RequirePerm('bi:view')
  @Get('datasets/:id')
  getDataset(@Param('id') id: string) {
    return this.datasets.get(id);
  }

  @RequirePerm('bi:edit')
  @Put('datasets/:id')
  updateDataset(
    @Param('id') id: string,
    @Body() body: Record<string, any>,
    @Req() req: Request,
  ) {
    return this.datasets.update(id, body, requestActor(this.auth, req));
  }

  @RequirePerm('bi:edit')
  @Delete('datasets/:id')
  removeDataset(@Param('id') id: string, @Req() req: Request) {
    return this.datasets.remove(id, requestActor(this.auth, req));
  }

  @RequirePerm('bi:edit')
  @Post('dataset/yaml/import')
  importYaml(@Body() body: Record<string, any>, @Req() req: Request) {
    return this.datasets.importYaml(String(body?.yaml || ''), requestActor(this.auth, req));
  }

  @RequirePerm('bi:view')
  @Get('dataset/yaml/export/:id')
  exportYaml(@Param('id') id: string, @Req() req: Request) {
    return this.datasets.exportYaml(id, requestActor(this.auth, req));
  }

  // ---- 查询引擎 C1–C8 -----------------------------------------------------

  @RequirePerm('bi:view')
  @Post('query/run')
  runQuery(@Body() body: Record<string, any>, @Req() req: Request) {
    return this.queries.run(body?.ast, this.queryContext(req), body?.queryId);
  }

  @RequirePerm('bi:admin')
  @Post('query/sql')
  runSql(@Body() body: Record<string, any>, @Req() req: Request) {
    return this.queries.runSql(String(body?.sql || ''), this.queryContext(req));
  }

  @RequirePerm('bi:view')
  @Post('query/export')
  async exportQuery(
    @Body() body: Record<string, any>,
    @Req() req: Request,
    @Res() res: Response,
  ) {
    const ctx = this.queryContext(req);
    const result = await this.queries.run(body?.ast, ctx, body?.queryId);
    const format = String(body?.format || 'csv').toLowerCase() === 'xlsx' ? 'xlsx' : 'csv';
    const filename = `bi_query_${Date.now()}.${format}`;
    const buffer = format === 'xlsx' ? this.exporter.toXlsx(result) : this.exporter.toCsv(result);
    await this.audit.record({
      username: ctx.actor,
      action: 'query.export',
      objectType: 'query',
      detail: { format, rowCount: result.rows.length },
    });
    res.setHeader(
      'Content-Type',
      format === 'xlsx'
        ? 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'
        : 'text/csv; charset=utf-8',
    );
    res.setHeader(
      'Content-Disposition',
      `attachment; filename="${filename}"; filename*=UTF-8''${encodeURIComponent(filename)}`,
    );
    res.status(200).send(buffer);
  }

  @RequirePerm('bi:view')
  @Get('query/history')
  queryHistory(@Query('limit') limit: string | undefined, @Req() req: Request) {
    const ctx = this.queryContext(req);
    return this.queries.listHistory(Number(limit) || 100, ctx.actor);
  }

  @RequirePerm('bi:view')
  @Get('query/saved')
  listSaved() {
    return this.queries.listSaved();
  }

  @RequirePerm('bi:view')
  @Get('query/saved/:id')
  getSaved(@Param('id') id: string) {
    return this.queries.getSaved(id);
  }

  @RequirePerm('bi:edit')
  @Post('query/saved')
  saveQuery(@Body() body: Record<string, any>, @Req() req: Request) {
    return this.queries.saveQuery(body, requestActor(this.auth, req));
  }

  @RequirePerm('bi:edit')
  @Put('query/saved/:id')
  updateQuery(
    @Param('id') id: string,
    @Body() body: Record<string, any>,
    @Req() req: Request,
  ) {
    return this.queries.saveQuery({ ...body, id }, requestActor(this.auth, req));
  }

  @RequirePerm('bi:edit')
  @Delete('query/saved/:id')
  removeSaved(@Param('id') id: string, @Req() req: Request) {
    return this.queries.removeSaved(id, requestActor(this.auth, req));
  }

  @RequirePerm('bi:edit')
  @Post('query/saved/:id/share')
  shareQuery(@Param('id') id: string, @Req() req: Request) {
    return this.queries.shareSaved(id, requestActor(this.auth, req));
  }

  @RequirePerm('bi:view')
  @Get('query/share/:token')
  getShared(@Param('token') token: string) {
    return this.queries.getShared(token);
  }

  @RequirePerm('bi:view')
  @Post('query/share/:token/run')
  runShared(@Param('token') token: string, @Req() req: Request) {
    return this.queries.runShared(token, this.queryContext(req));
  }

  @RequirePerm('bi:view')
  @Get('query/snippets')
  listSnippets() {
    return this.queries.listSnippets();
  }

  @RequirePerm('bi:edit')
  @Post('query/snippets')
  saveSnippet(@Body() body: Record<string, any>, @Req() req: Request) {
    return this.queries.saveSnippet(body, requestActor(this.auth, req));
  }

  @RequirePerm('bi:edit')
  @Delete('query/snippets/:id')
  removeSnippet(@Param('id') id: string, @Req() req: Request) {
    return this.queries.removeSnippet(id, requestActor(this.auth, req));
  }

  // ---- 行级安全 + 重计算 --------------------------------------------------

  @RequirePerm('bi:admin')
  @Get('rls')
  listRls(@Query('datasetId') datasetId: string | undefined) {
    return this.rls.list(datasetId);
  }

  @RequirePerm('bi:admin')
  @Post('rls')
  createRls(@Body() body: Record<string, any>, @Req() req: Request) {
    return this.rls.create(body, requestActor(this.auth, req));
  }

  @RequirePerm('bi:admin')
  @Delete('rls/:id')
  removeRls(@Param('id') id: string, @Req() req: Request) {
    return this.rls.remove(id, requestActor(this.auth, req));
  }

  @RequirePerm('bi:view')
  @Post('table-calc')
  runTableCalc(@Body() body: Record<string, any>, @Req() req: Request) {
    const ctx = this.queryContext(req);
    return this.tableCalc.calc(body, {
      'x-scope': ctx.scope === null ? '*' : JSON.stringify([...ctx.scope]),
      'x-user': ctx.user,
      'x-token': ctx.token || '',
    });
  }

  // ---- 可视化与图表 D1–D10 -------------------------------------------------

  @RequirePerm('bi:edit')
  @Post('charts')
  createChart(@Body() body: Record<string, any>, @Req() req: Request) {
    return this.charts.create(body, requestActor(this.auth, req));
  }

  @RequirePerm('bi:view')
  @Get('charts')
  listCharts() {
    return this.charts.list();
  }

  @RequirePerm('bi:view')
  @Get('charts/share/:token')
  getSharedChart(@Param('token') token: string) {
    return this.charts.getShared(token);
  }

  @RequirePerm('bi:view')
  @Get('charts/:id')
  getChart(@Param('id') id: string) {
    return this.charts.get(id);
  }

  @RequirePerm('bi:edit')
  @Put('charts/:id')
  updateChart(
    @Param('id') id: string,
    @Body() body: Record<string, any>,
    @Req() req: Request,
  ) {
    return this.charts.update(id, body, requestActor(this.auth, req));
  }

  @RequirePerm('bi:edit')
  @Delete('charts/:id')
  removeChart(@Param('id') id: string, @Req() req: Request) {
    return this.charts.remove(id, requestActor(this.auth, req));
  }

  @RequirePerm('bi:edit')
  @Post('charts/:id/share')
  shareChart(@Param('id') id: string, @Req() req: Request) {
    return this.charts.share(id, requestActor(this.auth, req));
  }

  // ---- 仪表盘与交互 E1–E11 -------------------------------------------------

  @RequirePerm('bi:edit')
  @Post('dashboards')
  createDashboard(@Body() body: Record<string, any>, @Req() req: Request) {
    return this.dashboards.create(body, requestActor(this.auth, req));
  }

  @RequirePerm('bi:view')
  @Get('dashboards')
  listDashboards() {
    return this.dashboards.list();
  }

  @RequirePerm('bi:edit')
  @Post('dashboards/:id/version')
  saveDashboardVersion(@Param('id') id: string, @Req() req: Request) {
    return this.dashboards.saveVersion(id, requestActor(this.auth, req));
  }

  @RequirePerm('bi:view')
  @Get('dashboards/:id/versions')
  listDashboardVersions(@Param('id') id: string) {
    return this.dashboards.listVersions(id);
  }

  @RequirePerm('bi:edit')
  @Post('dashboards/:id/publish')
  publishDashboard(
    @Param('id') id: string,
    @Body() body: Record<string, any>,
    @Req() req: Request,
  ) {
    return this.dashboards.publish(id, requestActor(this.auth, req), body?.published);
  }

  @RequirePerm('bi:view')
  @Get('dashboards/:id')
  getDashboard(@Param('id') id: string) {
    return this.dashboards.get(id);
  }

  @RequirePerm('bi:edit')
  @Put('dashboards/:id')
  updateDashboard(
    @Param('id') id: string,
    @Body() body: Record<string, any>,
    @Req() req: Request,
  ) {
    return this.dashboards.update(id, body, requestActor(this.auth, req));
  }

  @RequirePerm('bi:edit')
  @Delete('dashboards/:id')
  removeDashboard(@Param('id') id: string, @Req() req: Request) {
    return this.dashboards.remove(id, requestActor(this.auth, req));
  }

  // ---- 调度、告警与订阅 F1–F7 ---------------------------------------------

  @RequirePerm('bi:view')
  @Get('alerts/rules')
  listAlertRules() {
    return this.alerts.list();
  }

  @RequirePerm('bi:edit')
  @Post('alerts/rules')
  createAlertRule(@Body() body: Record<string, any>, @Req() req: Request) {
    return this.alerts.create(body, requestActor(this.auth, req));
  }

  @RequirePerm('bi:view')
  @Get('alerts/events')
  listAlertEvents(@Query('limit') limit: string | undefined, @Query('ruleId') ruleId: string | undefined) {
    return this.alerts.listEvents(Number(limit) || 100, ruleId);
  }

  @RequirePerm('bi:edit')
  @Post('alerts/rules/:id/run')
  runAlertRule(@Param('id') id: string, @Req() req: Request) {
    return this.alerts.evaluate(id, requestActor(this.auth, req));
  }

  @RequirePerm('bi:view')
  @Get('alerts/rules/:id')
  getAlertRule(@Param('id') id: string) {
    return this.alerts.get(id);
  }

  @RequirePerm('bi:edit')
  @Put('alerts/rules/:id')
  updateAlertRule(
    @Param('id') id: string,
    @Body() body: Record<string, any>,
    @Req() req: Request,
  ) {
    return this.alerts.update(id, body, requestActor(this.auth, req));
  }

  @RequirePerm('bi:edit')
  @Delete('alerts/rules/:id')
  removeAlertRule(@Param('id') id: string, @Req() req: Request) {
    return this.alerts.remove(id, requestActor(this.auth, req));
  }

  @RequirePerm('bi:view')
  @Get('alerts/subscriptions')
  listSubscriptions() {
    return this.alerts.listSubscriptions();
  }

  @RequirePerm('bi:edit')
  @Post('alerts/subscriptions')
  createSubscription(@Body() body: Record<string, any>, @Req() req: Request) {
    return this.alerts.createSubscription(body, requestActor(this.auth, req));
  }

  @RequirePerm('bi:edit')
  @Delete('alerts/subscriptions/:id')
  removeSubscription(@Param('id') id: string, @Req() req: Request) {
    return this.alerts.removeSubscription(id, requestActor(this.auth, req));
  }

  @RequirePerm('bi:view')
  @Get('reports')
  listReports() {
    return this.reports.list();
  }

  @RequirePerm('bi:edit')
  @Post('reports')
  createReport(@Body() body: Record<string, any>, @Req() req: Request) {
    return this.reports.create(body, requestActor(this.auth, req));
  }

  @RequirePerm('bi:edit')
  @Post('reports/:id/run')
  runReport(@Param('id') id: string, @Req() req: Request) {
    return this.reports.run(id, requestActor(this.auth, req));
  }

  @RequirePerm('bi:view')
  @Get('reports/:id')
  getReport(@Param('id') id: string) {
    return this.reports.get(id);
  }

  @RequirePerm('bi:edit')
  @Put('reports/:id')
  updateReport(
    @Param('id') id: string,
    @Body() body: Record<string, any>,
    @Req() req: Request,
  ) {
    return this.reports.update(id, body, requestActor(this.auth, req));
  }

  @RequirePerm('bi:edit')
  @Delete('reports/:id')
  removeReport(@Param('id') id: string, @Req() req: Request) {
    return this.reports.remove(id, requestActor(this.auth, req));
  }

  @RequirePerm('bi:view')
  @Get('worker/status')
  workerStatus() {
    return this.jobs.status();
  }

  // ---- 权限、SSO 与治理 G5–G11 / H1–H8 ------------------------------------

  @RequirePerm('bi:view')
  @Get('charts/:id/versions')
  chartVersions(@Param('id') id: string) {
    return this.charts.listVersions(id);
  }

  @RequirePerm('bi:admin')
  @Get('permissions')
  listPermissions(@Query('objectType') objectType: string | undefined, @Query('objectId') objectId: string | undefined) {
    return this.perms.list(objectType, objectId);
  }

  @RequirePerm('bi:admin')
  @Post('permissions')
  grantPermission(@Body() body: Record<string, any>, @Req() req: Request) {
    return this.perms.grant(body, requestActor(this.auth, req));
  }

  @RequirePerm('bi:admin')
  @Delete('permissions/:id')
  revokePermission(@Param('id') id: string, @Req() req: Request) {
    return this.perms.revoke(id, requestActor(this.auth, req));
  }

  @RequirePerm('bi:admin')
  @Get('governance/audit')
  governanceAudit(@Query() query: Record<string, string | undefined>) {
    return this.governance.listAudit(query);
  }

  @RequirePerm('bi:admin')
  @Get('governance/usage')
  usageAnalytics() {
    return this.governance.usageAnalytics();
  }

  @RequirePerm('bi:admin')
  @Get('governance/lineage')
  listLineage() {
    return this.governance.listLineage();
  }

  @RequirePerm('bi:admin')
  @Post('governance/lineage')
  addLineage(@Body() body: Record<string, any>, @Req() req: Request) {
    return this.governance.addLineage(body, requestActor(this.auth, req));
  }

  @RequirePerm('bi:admin')
  @Delete('governance/lineage/:id')
  removeLineage(@Param('id') id: string, @Req() req: Request) {
    return this.governance.removeLineage(Number(id), requestActor(this.auth, req));
  }

  @RequirePerm('bi:view')
  @Get('governance/catalog')
  catalog() {
    return this.governance.catalog();
  }

  @RequirePerm('bi:admin')
  @Get('governance/verifications')
  listVerifications() {
    return this.governance.listVerifications();
  }

  @RequirePerm('bi:admin')
  @Post('governance/verifications')
  setVerification(@Body() body: Record<string, any>, @Req() req: Request) {
    return this.governance.setVerification(
      String(body?.objectType || ''),
      String(body?.objectId || ''),
      body?.status,
      body?.note ?? null,
      requestActor(this.auth, req),
    );
  }

  @RequirePerm('bi:admin')
  @Get('governance/reviews')
  listReviews(@Query('objectType') objectType: string | undefined, @Query('objectId') objectId: string | undefined) {
    return this.governance.listReviews(objectType, objectId);
  }

  @RequirePerm('bi:edit')
  @Post('governance/reviews')
  createReview(@Body() body: Record<string, any>, @Req() req: Request) {
    return this.governance.createReview(body, requestActor(this.auth, req));
  }

  @RequirePerm('bi:admin')
  @Post('governance/reviews/:id/decide')
  decideReview(
    @Param('id') id: string,
    @Body() body: Record<string, any>,
    @Req() req: Request,
  ) {
    return this.governance.decideReview(id, body?.status, body?.note ?? null, requestActor(this.auth, req));
  }

  @RequirePerm('bi:view')
  @Get('governance/comments')
  listComments(@Query('objectType') objectType: string, @Query('objectId') objectId: string) {
    return this.governance.listComments(String(objectType || ''), String(objectId || ''));
  }

  @RequirePerm('bi:edit')
  @Post('governance/comments')
  addComment(@Body() body: Record<string, any>, @Req() req: Request) {
    return this.governance.addComment(body, requestActor(this.auth, req));
  }

  @RequirePerm('bi:edit')
  @Delete('governance/comments/:id')
  removeComment(@Param('id') id: string, @Req() req: Request) {
    return this.governance.removeComment(Number(id), requestActor(this.auth, req));
  }

  @RequirePerm('bi:view')
  @Get('governance/security')
  securityStatus() {
    return this.governance.securityStatus();
  }

  // ---- 开放 API 与生态 I1–I7 ------------------------------------------------

  @RequirePerm('bi:view')
  @Get('api-keys')
  listApiKeys() {
    return this.apiKeys.list();
  }

  @RequirePerm('bi:admin')
  @Post('api-keys')
  createApiKey(@Body() body: Record<string, any>, @Req() req: Request) {
    return this.apiKeys.create(body, requestActor(this.auth, req));
  }

  @RequirePerm('bi:admin')
  @Delete('api-keys/:id')
  revokeApiKey(@Param('id') id: string, @Req() req: Request) {
    return this.apiKeys.revoke(id, requestActor(this.auth, req));
  }

  @RequirePerm('bi:view')
  @Get('webhooks')
  listWebhooks() {
    return this.webhooks.list();
  }

  @RequirePerm('bi:edit')
  @Post('webhooks')
  createWebhook(@Body() body: Record<string, any>, @Req() req: Request) {
    return this.webhooks.create(body, requestActor(this.auth, req));
  }

  @RequirePerm('bi:edit')
  @Post('webhooks/:id/toggle')
  toggleWebhook(
    @Param('id') id: string,
    @Body() body: Record<string, any>,
    @Req() req: Request,
  ) {
    return this.webhooks.toggle(id, body?.enabled !== false, requestActor(this.auth, req));
  }

  @RequirePerm('bi:edit')
  @Delete('webhooks/:id')
  removeWebhook(@Param('id') id: string, @Req() req: Request) {
    return this.webhooks.remove(id, requestActor(this.auth, req));
  }

  @RequirePerm('bi:view')
  @Get('plugins')
  listPlugins() {
    return this.plugins.list();
  }

  @RequirePerm('bi:admin')
  @Post('plugins')
  createPlugin(@Body() body: Record<string, any>, @Req() req: Request) {
    return this.plugins.create(body, requestActor(this.auth, req));
  }

  @RequirePerm('bi:admin')
  @Put('plugins/:id')
  updatePlugin(
    @Param('id') id: string,
    @Body() body: Record<string, any>,
    @Req() req: Request,
  ) {
    return this.plugins.update(id, body, requestActor(this.auth, req));
  }

  @RequirePerm('bi:admin')
  @Post('plugins/:id/toggle')
  togglePlugin(
    @Param('id') id: string,
    @Body() body: Record<string, any>,
    @Req() req: Request,
  ) {
    return this.plugins.toggle(id, body?.enabled !== false, requestActor(this.auth, req));
  }

  @RequirePerm('bi:admin')
  @Delete('plugins/:id')
  removePlugin(@Param('id') id: string, @Req() req: Request) {
    return this.plugins.remove(id, requestActor(this.auth, req));
  }

  @RequirePerm('bi:view')
  @Post('nl/parse')
  parseNl(@Body() body: Record<string, any>, @Req() req: Request) {
    return this.nl.parse(
      String(body?.question || ''),
      body?.datasetId,
      requestActor(this.auth, req),
    );
  }

  // ---- 治理审计 ------------------------------------------------------------

  @RequirePerm('bi:admin')
  @Get('audit')
  listAudit(@Query('limit') limit: string | undefined) {
    return this.audit.list(Number(limit) || 100);
  }
}
