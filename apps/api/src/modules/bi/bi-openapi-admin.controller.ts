import { Body, Controller, Delete, Get, Param, Post, Put, Query, Req, UseInterceptors } from '@nestjs/common';
import type { Request } from 'express';
import { RequirePerm } from '../../common/decorators/require-perm.decorator.js';
import { requestActor } from '../../common/perm-request.util.js';
import { AuthService } from '../auth/auth.service.js';
import { BiAuditService } from './governance/bi-audit.service.js';
import { BiAuditReadInterceptor } from './governance/bi-audit-read.interceptor.js';
import { BiApiKeyService } from './openapi/bi-api-key.service.js';
import { BiNlService } from './semantic/bi-nl.service.js';
import { BiPluginService } from './openapi/bi-plugin.service.js';
import { BiWebhookService } from './openapi/bi-webhook.service.js';

/** BI 开放 API 与生态 I1–I7 + 末尾治理审计入口（原路由顺序）。 */
@Controller('api/bi')
@UseInterceptors(BiAuditReadInterceptor)
export class BiOpenApiAdminController {
  constructor(
    private readonly auth: AuthService,
    private readonly apiKeys: BiApiKeyService,
    private readonly webhooks: BiWebhookService,
    private readonly plugins: BiPluginService,
    private readonly nl: BiNlService,
    private readonly audit: BiAuditService,
  ) {}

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

  @RequirePerm('bi:admin')
  @Get('audit')
  listAudit(@Query('limit') limit: string | undefined) {
    return this.audit.list(Number(limit) || 100);
  }
}
