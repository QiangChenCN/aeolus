import { Body, Controller, Delete, Get, Param, Post, Put, Query, Req, UseInterceptors } from '@nestjs/common';
import type { Request } from 'express';
import { RequirePerm } from '../../common/decorators/require-perm.decorator.js';
import { requestActor } from '../../common/perm-request.util.js';
import { AuthService } from '../auth/auth.service.js';
import { BiDatasourceService } from './datasource/bi-datasource.service.js';
import { BiDatasetService } from './dataset/bi-dataset.service.js';
import { BiAuditReadInterceptor } from './governance/bi-audit-read.interceptor.js';

/** BI 基础入口：状态、数据源 A1–A8、数据集与语义层 B1–B9。 */
@Controller('api/bi')
@UseInterceptors(BiAuditReadInterceptor)
export class BiCoreController {
  constructor(
    private readonly auth: AuthService,
    private readonly datasources: BiDatasourceService,
    private readonly datasets: BiDatasetService,
  ) {}

  @RequirePerm('bi:view')
  @Get()
  status(): { ok: boolean; phase: number; service: string } {
    return { ok: true, phase: 9, service: 'bi' };
  }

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
}
