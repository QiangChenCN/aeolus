import { Controller, Get, Post, Put, Delete, Body, Param, Query, Req } from '@nestjs/common';
import type { Request } from 'express';
import { RequirePerm } from '../../common/decorators/require-perm.decorator';
import { requestActor } from '../../common/perm-request.util';
import { AuthService } from '../auth/auth.service';
import { BiAuditService } from './governance/bi-audit.service';
import { BiDatasourceService } from './datasource/bi-datasource.service';
import { BiDatasetService } from './dataset/bi-dataset.service';

/**
 * BI API 统一入口（前缀 /api/bi）。Phase 1 覆盖数据接入 A1–A8 与语义层 B1–B9。
 * 所有路由显式声明 @RequirePerm，AccessGuard 启动自检会强制检查，缺一个都拒绝启动。
 */
@Controller('api/bi')
export class BiController {
  constructor(
    private readonly auth: AuthService,
    private readonly datasources: BiDatasourceService,
    private readonly datasets: BiDatasetService,
    private readonly audit: BiAuditService,
  ) {}

  @RequirePerm('bi:view')
  @Get()
  status(): { ok: boolean; phase: number; service: string } {
    return { ok: true, phase: 1, service: 'bi' };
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

  // ---- 治理审计（供 Phase 1 验收与后续治理页使用） ------------------------

  @RequirePerm('bi:admin')
  @Get('audit')
  listAudit(@Query('limit') limit: string | undefined) {
    return this.audit.list(Number(limit) || 100);
  }
}
