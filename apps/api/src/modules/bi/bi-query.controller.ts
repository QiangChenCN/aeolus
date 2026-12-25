import {
  Body, Controller, Delete, Get, Param, Post, Put, Query, Req, Res, UseInterceptors,
} from '@nestjs/common';
import type { Request, Response } from 'express';
import { RequirePerm } from '../../common/decorators/require-perm.decorator.js';
import { requestActor } from '../../common/perm-request.util.js';
import { AuthService } from '../auth/auth.service.js';
import { DataPermService } from '../auth/data-perm.service.js';
import { buildBiQueryContext } from './bi-query-context.js';
import { BiRlsService } from './bi-rls.js';
import { BiAuditService } from './governance/bi-audit.service.js';
import { BiAuditReadInterceptor } from './governance/bi-audit-read.interceptor.js';
import { BiExportService } from './query/bi-export.service.js';
import { BiQueryService } from './query/bi-query.service.js';
import { BiTableCalcService } from './query/bi-table-calc.service.js';

/** BI 查询引擎 C1–C8 + 行级安全 + 表格重计算。 */
@Controller('api/bi')
@UseInterceptors(BiAuditReadInterceptor)
export class BiQueryController {
  constructor(
    private readonly auth: AuthService,
    private readonly dataPerm: DataPermService,
    private readonly queries: BiQueryService,
    private readonly exporter: BiExportService,
    private readonly audit: BiAuditService,
    private readonly tableCalc: BiTableCalcService,
    private readonly rls: BiRlsService,
  ) {}

  @RequirePerm('bi:view')
  @Post('query/run')
  runQuery(@Body() body: Record<string, any>, @Req() req: Request) {
    return this.queries.run(body?.ast, buildBiQueryContext(this.auth, this.dataPerm, req), body?.queryId);
  }

  @RequirePerm('bi:admin')
  @Post('query/sql')
  runSql(@Body() body: Record<string, any>, @Req() req: Request) {
    return this.queries.runSql(String(body?.sql || ''), buildBiQueryContext(this.auth, this.dataPerm, req));
  }

  @RequirePerm('bi:view')
  @Post('query/export')
  async exportQuery(
    @Body() body: Record<string, any>,
    @Req() req: Request,
    @Res() res: Response,
  ) {
    const ctx = buildBiQueryContext(this.auth, this.dataPerm, req);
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
    const ctx = buildBiQueryContext(this.auth, this.dataPerm, req);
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
    return this.queries.runShared(token, buildBiQueryContext(this.auth, this.dataPerm, req));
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
    const ctx = buildBiQueryContext(this.auth, this.dataPerm, req);
    return this.tableCalc.calc(body, {
      'x-scope': ctx.scope === null ? '*' : JSON.stringify([...ctx.scope]),
      'x-user': ctx.user,
      'x-token': ctx.token || '',
    });
  }
}
