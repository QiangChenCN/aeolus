import { Body, Controller, Delete, Get, Param, Post, Put, Req, UseInterceptors } from '@nestjs/common';
import type { Request } from 'express';
import { RequirePerm } from '../../../common/decorators/require-perm.decorator.js';
import { requestActor, requestAllowedTeamIds } from '../../../common/perm-request.util.js';
import { extractToken } from '../../../common/token.util.js';
import { AuthService } from '../../auth/auth.service.js';
import { DataPermService } from '../../auth/data-perm.service.js';
import type { BiQueryContext } from '../query/bi-query.service.js';
import { BiAuditReadInterceptor } from '../governance/bi-audit-read.interceptor.js';
import { BiAiService } from './bi-ai.service.js';
import { BiAiAgentService } from './bi-ai-agent.service.js';

/** Phase 8：BI AI / Agent / MCP 入口。所有能力仍受调用者会话与数据权限约束。 */
@Controller('api/bi/ai')
@UseInterceptors(BiAuditReadInterceptor)
export class BiAiController {
  constructor(
    private readonly auth: AuthService,
    private readonly dataPerm: DataPermService,
    private readonly ai: BiAiService,
    private readonly agents: BiAiAgentService,
  ) {}

  private context(req: Request): BiQueryContext {
    const token = extractToken(req);
    const session = this.auth.getSession(token);
    return {
      actor: requestActor(this.auth, req),
      user: session ? String(session.user || 'unknown') : 'anonymous',
      role: session ? String(session.role || '') : '',
      scope: requestAllowedTeamIds(this.auth, this.dataPerm, req),
      canSeeSensitive: !!session && this.auth.hasPerm(String(session.role || ''), 'bi:admin'),
      token: token || undefined,
    };
  }

  @RequirePerm('bi:view')
  @Get()
  status() {
    return { ok: true, phase: 8, feature: 'bi-ai' };
  }

  @RequirePerm('bi:view')
  @Get('settings')
  settings() {
    return this.ai.settings();
  }

  @RequirePerm('bi:admin')
  @Post('settings')
  saveSettings(@Body() body: Record<string, any>, @Req() req: Request) {
    return this.ai.saveSettings(body, requestActor(this.auth, req));
  }

  @RequirePerm('bi:view')
  @Post('ask')
  ask(@Body() body: Record<string, any>, @Req() req: Request) {
    return this.ai.ask(body, requestActor(this.auth, req), this.context(req));
  }

  @RequirePerm('bi:view')
  @Post('chart')
  chart(@Body() body: Record<string, any>, @Req() req: Request) {
    return this.ai.suggestChart(body, requestActor(this.auth, req), this.context(req));
  }

  @RequirePerm('bi:view')
  @Post('dashboard')
  dashboard(@Body() body: Record<string, any>, @Req() req: Request) {
    return this.ai.suggestDashboard(body, requestActor(this.auth, req), this.context(req));
  }

  @RequirePerm('bi:view')
  @Post('insights')
  insights(@Body() body: Record<string, any>, @Req() req: Request) {
    return this.ai.insights(body, requestActor(this.auth, req), this.context(req));
  }

  @RequirePerm('bi:view')
  @Post('research')
  research(@Body() body: Record<string, any>, @Req() req: Request) {
    return this.ai.research(body, requestActor(this.auth, req), this.context(req));
  }

  @RequirePerm('bi:view')
  @Get('agents')
  listAgents() {
    return this.agents.list();
  }

  @RequirePerm('bi:admin')
  @Post('agents')
  createAgent(@Body() body: Record<string, any>, @Req() req: Request) {
    return this.agents.create(body, requestActor(this.auth, req));
  }

  @RequirePerm('bi:admin')
  @Put('agents/:id')
  updateAgent(@Param('id') id: string, @Body() body: Record<string, any>, @Req() req: Request) {
    return this.agents.update(id, body, requestActor(this.auth, req));
  }

  @RequirePerm('bi:admin')
  @Post('agents/:id/toggle')
  toggleAgent(@Param('id') id: string, @Body() body: Record<string, any>, @Req() req: Request) {
    return this.agents.toggle(id, body?.enabled !== false, requestActor(this.auth, req));
  }

  @RequirePerm('bi:admin')
  @Delete('agents/:id')
  removeAgent(@Param('id') id: string, @Req() req: Request) {
    return this.agents.remove(id, requestActor(this.auth, req));
  }

  @RequirePerm('bi:view')
  @Get('mcp/tools')
  mcpTools() {
    return this.ai.mcpTools();
  }

  @RequirePerm('bi:view')
  @Post('mcp/call')
  mcpCall(@Body() body: Record<string, any>, @Req() req: Request) {
    const args = (body?.arguments && typeof body.arguments === 'object' ? body.arguments : {}) as Record<string, any>;
    return this.ai.mcpCall(String(body?.name || ''), args, requestActor(this.auth, req), this.context(req));
  }
}
