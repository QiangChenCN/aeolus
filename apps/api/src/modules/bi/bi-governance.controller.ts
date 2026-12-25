import { Body, Controller, Delete, Get, Param, Post, Query, Req, UseInterceptors } from '@nestjs/common';
import type { Request } from 'express';
import { RequirePerm } from '../../common/decorators/require-perm.decorator.js';
import { requestActor } from '../../common/perm-request.util.js';
import { AuthService } from '../auth/auth.service.js';
import { BiChartService } from './chart/bi-chart.service.js';
import { BiAuditReadInterceptor } from './governance/bi-audit-read.interceptor.js';
import { BiGovernanceService } from './governance/bi-governance.service.js';
import { BiPermissionService } from './perm/bi-permission.service.js';

/** BI 权限、SSO 与治理 G5–G11 / H1–H8。chartVersions 保留原路由顺序置于首位。 */
@Controller('api/bi')
@UseInterceptors(BiAuditReadInterceptor)
export class BiGovernanceController {
  constructor(
    private readonly auth: AuthService,
    private readonly charts: BiChartService,
    private readonly perms: BiPermissionService,
    private readonly governance: BiGovernanceService,
  ) {}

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
  async securityStatus() {
    return this.governance.securityStatus();
  }
}
