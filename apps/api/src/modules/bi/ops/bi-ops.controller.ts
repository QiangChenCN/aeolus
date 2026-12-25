import { Body, Controller, Delete, Get, Param, Post, Put, Req, UseInterceptors } from '@nestjs/common';
import type { Request } from 'express';
import { RequirePerm } from '../../../common/decorators/require-perm.decorator.js';
import { requestActor } from '../../../common/perm-request.util.js';
import { AuthService } from '../../auth/auth.service.js';
import { BiAuditReadInterceptor } from '../governance/bi-audit-read.interceptor.js';
import { BiPreaggService } from '../scheduler/bi-preagg.service.js';
import { BiOpsService } from './bi-ops.service.js';

@Controller('api/bi/ops')
@UseInterceptors(BiAuditReadInterceptor)
export class BiOpsController {
  constructor(
    private readonly auth: AuthService,
    private readonly ops: BiOpsService,
    private readonly preagg: BiPreaggService,
  ) {}

  private actor(req: Request): string {
    return requestActor(this.auth, req);
  }

  @RequirePerm('bi:view')
  @Get('status')
  status() {
    return this.ops.status();
  }

  @RequirePerm('bi:view')
  @Get('slow-queries')
  slowQueries() {
    return this.ops.slowQueries();
  }

  @RequirePerm('bi:admin')
  @Post('explain')
  explain(@Body() body: Record<string, any>) {
    return this.ops.explain(String(body?.sql || ''));
  }

  @RequirePerm('bi:view')
  @Get('cache/stats')
  cacheStats() {
    return this.ops.cacheStats();
  }

  @RequirePerm('bi:admin')
  @Post('cache/clear')
  clearCache() {
    return this.ops.clearCache();
  }

  @RequirePerm('bi:admin')
  @Post('cache/invalidate/:datasetId')
  invalidate(@Param('datasetId') datasetId: string) {
    return this.ops.invalidateDataset(datasetId);
  }

  @RequirePerm('bi:view')
  @Get('preagg/rules')
  preaggRules() {
    return this.preagg.list();
  }

  @RequirePerm('bi:admin')
  @Post('preagg/rules')
  createPreagg(@Body() body: Record<string, any>, @Req() req: Request) {
    return this.preagg.create(body, this.actor(req));
  }

  @RequirePerm('bi:admin')
  @Put('preagg/rules/:id')
  updatePreagg(@Param('id') id: string, @Body() body: Record<string, any>, @Req() req: Request) {
    return this.preagg.update(id, body, this.actor(req));
  }

  @RequirePerm('bi:admin')
  @Post('preagg/rules/:id/toggle')
  togglePreagg(@Param('id') id: string, @Body() body: Record<string, any>, @Req() req: Request) {
    return this.preagg.toggle(id, body?.enabled !== false, this.actor(req));
  }

  @RequirePerm('bi:admin')
  @Delete('preagg/rules/:id')
  removePreagg(@Param('id') id: string, @Req() req: Request) {
    return this.preagg.remove(id, this.actor(req));
  }

  @RequirePerm('bi:admin')
  @Post('preagg/rules/:id/refresh')
  refreshPreagg(@Param('id') id: string) {
    return this.preagg.refresh(id);
  }

  @RequirePerm('bi:view')
  @Get('preagg/rules/:id/results')
  preaggResults(@Param('id') id: string) {
    return this.preagg.results(id);
  }
}
