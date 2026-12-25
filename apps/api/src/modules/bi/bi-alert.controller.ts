import {
  Body, Controller, Delete, Get, Param, Post, Put, Query, Req, UseInterceptors,
} from '@nestjs/common';
import type { Request } from 'express';
import { RequirePerm } from '../../common/decorators/require-perm.decorator.js';
import { requestActor } from '../../common/perm-request.util.js';
import { AuthService } from '../auth/auth.service.js';
import { BiAlertService } from './alert/bi-alert.service.js';
import { BiAuditReadInterceptor } from './governance/bi-audit-read.interceptor.js';
import { BiJobQueueService } from './scheduler/bi-job-queue.service.js';
import { BiReportService } from './scheduler/bi-report.service.js';

/** BI 调度、告警与订阅 F1–F7 + 报表 + Worker 状态。 */
@Controller('api/bi')
@UseInterceptors(BiAuditReadInterceptor)
export class BiAlertController {
  constructor(
    private readonly auth: AuthService,
    private readonly alerts: BiAlertService,
    private readonly reports: BiReportService,
    private readonly jobs: BiJobQueueService,
  ) {}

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
}
