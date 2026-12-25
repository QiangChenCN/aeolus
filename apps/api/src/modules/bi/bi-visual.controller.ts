import { Body, Controller, Delete, Get, Param, Post, Put, Req, UseInterceptors } from '@nestjs/common';
import type { Request } from 'express';
import { RequirePerm } from '../../common/decorators/require-perm.decorator.js';
import { requestActor } from '../../common/perm-request.util.js';
import { AuthService } from '../auth/auth.service.js';
import { BiChartService } from './chart/bi-chart.service.js';
import { BiDashboardService } from './dashboard/bi-dashboard.service.js';
import { BiAuditReadInterceptor } from './governance/bi-audit-read.interceptor.js';

/** BI 可视化：图表 D1–D10 与仪表盘 E1–E11。 */
@Controller('api/bi')
@UseInterceptors(BiAuditReadInterceptor)
export class BiVisualController {
  constructor(
    private readonly auth: AuthService,
    private readonly charts: BiChartService,
    private readonly dashboards: BiDashboardService,
  ) {}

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
}
