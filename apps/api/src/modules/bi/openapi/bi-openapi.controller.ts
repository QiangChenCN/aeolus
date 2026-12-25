import { Body, Controller, Get, Param, Post, Req, UseGuards } from '@nestjs/common';
import type { Request } from 'express';
import type { BiQuery } from '@aeolus/shared';
import { RequirePerm } from '../../../common/decorators/require-perm.decorator.js';
import { BizError } from '../../../common/biz.error.js';
import { DataPermService } from '../../auth/data-perm.service.js';
import { PgService } from '../../pg/pg.service.js';
import { BiAuditService } from '../governance/bi-audit.service.js';
import { BiDatasetService } from '../dataset/bi-dataset.service.js';
import { BiDashboardService } from '../dashboard/bi-dashboard.service.js';
import { BiQueryService, type BiQueryContext } from '../query/bi-query.service.js';
import { BiPluginService } from './bi-plugin.service.js';
import { BiNlService } from '../semantic/bi-nl.service.js';
import { BiAiService } from '../ai/bi-ai.service.js';
import { BiApiKeyGuard } from './bi-api-key.guard.js';

interface KeyedRequest extends Request {
  biApiKey?: { id: string; owner: string; scopes: string[]; role: string };
}

/**
 * 对外 REST v1：全部方法显式 @RequirePerm('view') 满足 AccessGuard 启动自检；
 * 实际能力由 API Key guard + RBAC 会话 + 数据集权限/RLS 三重约束。
 */
@Controller('api/v1/bi')
@UseGuards(BiApiKeyGuard)
export class BiOpenApiController {
  constructor(
    private readonly pg: PgService,
    private readonly dataPerm: DataPermService,
    private readonly audit: BiAuditService,
    private readonly datasets: BiDatasetService,
    private readonly dashboards: BiDashboardService,
    private readonly queries: BiQueryService,
    private readonly plugins: BiPluginService,
    private readonly nl: BiNlService,
    private readonly ai: BiAiService,
  ) {}

  @RequirePerm('view')
  @Get('health')
  health(@Req() req: KeyedRequest) {
    return { ok: true, keyId: req.biApiKey?.id, owner: req.biApiKey?.owner, scopes: req.biApiKey?.scopes || [] };
  }

  @RequirePerm('view')
  @Get('datasets')
  async listDatasets() {
    const rows = await this.datasets.list();
    return rows.map((d: any) => ({
      id: d.id, name: d.name, sourceRef: d.sourceRef,
      fields: (d.fields || []).map((f: any) => ({
        name: f.name, label: f.label, kind: f.kind, dataType: f.dataType, agg: f.agg,
      })),
    }));
  }

  @RequirePerm('view')
  @Post('query')
  async query(@Body() body: Record<string, any>, @Req() req: KeyedRequest) {
    if (!body?.ast && !body?.queryId) throw new BizError('请提供 ast 或 queryId');
    let ast: BiQuery;
    if (body.queryId) {
      const saved = await this.queries.getSaved(String(body.queryId));
      ast = saved.ast as BiQuery;
    } else {
      ast = body.ast as BiQuery;
    }
    if (!ast?.datasetId) throw new BizError('ast.datasetId 不能为空');
    const result = await this.queries.run(ast, this.context(req), body.queryId ? String(body.queryId) : undefined);
    await this.audit.record({
      username: req.biApiKey?.owner || 'api-key', action: 'openapi.query', objectType: 'apikey',
      objectId: String(req.biApiKey?.id || ''),
      detail: { datasetId: ast.datasetId, queryId: body.queryId || null, rows: result.rows.length },
    });
    return {
      columns: result.columns,
      rows: result.rows,
      total: result.total,
      truncated: result.truncated,
      elapsedMs: result.elapsedMs,
    };
  }

  @RequirePerm('view')
  @Get('dashboards')
  async listDashboards() {
    const rows = await this.dashboards.list();
    return rows.filter((d: any) => !!d.published).map((d: any) => ({
      id: d.id, name: d.name, config: d.config, updatedAt: d.updatedAt,
    }));
  }

  @RequirePerm('view')
  @Get('dashboards/:id/data')
  async dashboardData(@Param('id') id: string, @Req() req: KeyedRequest) {
    const dashboard = await this.dashboards.get(id);
    const config = dashboard.config as { items?: { queryId?: string; chartId?: string }[] };
    const item = (config?.items || []).find((i) => i.queryId || i.chartId);
    if (!item) throw new BizError('仪表盘没有可执行的图表组件');
    let queryId = item.queryId;
    if (!queryId && item.chartId) {
      const chart = await this.pg.queryOne<{ query_id: string }>(
        'SELECT query_id FROM bi_chart WHERE id=$1', [item.chartId],
      );
      queryId = chart?.query_id;
    }
    if (!queryId) throw new BizError('组件未绑定查询');
    const saved = await this.queries.getSaved(queryId);
    const result = await this.queries.run(saved.ast as BiQuery, this.context(req), queryId);
    return { dashboardId: id, columns: result.columns, rows: result.rows, total: result.total };
  }

  @RequirePerm('view')
  @Post('nl')
  async naturalLanguage(@Body() body: Record<string, any>, @Req() req: KeyedRequest) {
    return this.nl.parse(String(body?.question || ''), body?.datasetId, req.biApiKey?.owner || 'api-key');
  }

  @RequirePerm('view')
  @Get('plugins')
  async listPlugins() {
    const rows = await this.plugins.list();
    return rows.filter((p: any) => !!p.enabled).map((p: any) => ({
      id: p.id, name: p.name, version: p.version, kind: p.kind, manifest: p.manifest,
    }));
  }

  @RequirePerm('view')
  @Get('ai/mcp/tools')
  mcpTools() {
    return this.ai.mcpTools();
  }

  @RequirePerm('view')
  @Post('ai/mcp/call')
  async mcpCall(@Body() body: Record<string, any>, @Req() req: KeyedRequest) {
    const args = (body?.arguments && typeof body.arguments === 'object' ? body.arguments : {}) as Record<string, any>;
    return this.ai.mcpCall(
      String(body?.name || ''), args, req.biApiKey?.owner || 'api-key', this.context(req),
    );
  }

  private context(req: KeyedRequest): BiQueryContext {
    const key = req.biApiKey!;
    const user = key.owner;
    const role = key.role;
    return {
      actor: `apikey:${key.id}`,
      user,
      role,
      scope: this.dataPerm.resolveAllowed(user, role, 'team'),
      canSeeSensitive: role === 'admin',
    };
  }
}
