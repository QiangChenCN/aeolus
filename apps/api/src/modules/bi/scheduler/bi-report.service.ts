import { Injectable, Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { randomUUID } from 'node:crypto';
import * as fs from 'node:fs';
import * as path from 'node:path';
import type { BiQuery, BiQueryResult } from '@aeolus/shared';
import { BizError } from '../../../common/biz.error.js';
import { AuthService } from '../../auth/auth.service.js';
import { DataPermService } from '../../auth/data-perm.service.js';
import { PgService } from '../../pg/pg.service.js';
import { BiAuditService } from '../governance/bi-audit.service.js';
import { BiQueryService, type BiQueryContext } from '../query/bi-query.service.js';
import { BiExportService } from '../query/bi-export.service.js';
import { BiNotifyService, type BiNotifyChannels } from '../alert/bi-notify.service.js';
import { nextCronTime, parseCron } from './cron.util.js';

const REPORT_COLUMNS = `id, name, dashboard_id, query_id, cron, recipients, format, enabled, owner,
  last_run_at, next_run_at`;

interface ReportRow {
  id: string;
  name: string;
  dashboard_id: string | null;
  query_id: string | null;
  cron: string | null;
  recipients: string | BiNotifyChannels;
  format: string;
  enabled: boolean;
  owner: string;
  last_run_at: string | null;
  next_run_at: string | null;
}

/** 定时报表：CRUD + 立即/定时执行，结果摘要与 CSV/XLSX 附件经通知渠道发出。 */
@Injectable()
export class BiReportService {
  private readonly logger = new Logger(BiReportService.name);

  constructor(
    private readonly pg: PgService,
    private readonly config: ConfigService,
    private readonly audit: BiAuditService,
    private readonly auth: AuthService,
    private readonly dataPerm: DataPermService,
    private readonly queries: BiQueryService,
    private readonly exporter: BiExportService,
    private readonly notify: BiNotifyService,
  ) {}

  async list(): Promise<Record<string, unknown>[]> {
    const rows = await this.pg.query<ReportRow>(`SELECT ${REPORT_COLUMNS} FROM bi_report ORDER BY name`);
    return rows.map((r) => this.mapRow(r));
  }

  async get(id: string): Promise<any> {
    const row = await this.pg.queryOne<ReportRow>(`SELECT ${REPORT_COLUMNS} FROM bi_report WHERE id = $1`, [id]);
    if (!row) throw new BizError('报表不存在');
    return this.mapRow(row);
  }

  async create(input: Record<string, any>, actor: string): Promise<Record<string, unknown>> {
    const name = String(input?.name || '').trim();
    if (!name) throw new BizError('请填写报表名称');
    const cron = String(input?.cron || '0 8 * * *').trim();
    if (!parseCron(cron)) throw new BizError('cron 表达式无效（需要 5 段：分 时 日 月 周）');
    const queryId = String(input?.queryId || '').trim();
    if (queryId) await this.queries.getSaved(queryId);
    const id = String(input?.id || '').trim() || randomUUID();
    if (await this.pg.queryOne('SELECT 1 FROM bi_report WHERE id = $1', [id])) throw new BizError('报表 ID 已存在');
    const recipients = this.normalizeRecipients(input?.recipients);
    await this.pg.query(
      `INSERT INTO bi_report (id, name, dashboard_id, query_id, cron, recipients, format, enabled, owner, next_run_at)
       VALUES ($1,$2,$3,$4,$5,$6::jsonb,$7,$8,$9,$10)`,
      [id, name, String(input?.dashboardId || '') || null, queryId || null, cron,
        JSON.stringify(recipients), this.normalizeFormat(input?.format), input?.enabled !== false, actor,
        nextCronTime(cron)],
    );
    await this.audit.record({
      username: actor, action: 'report.create', objectType: 'report', objectId: id,
      detail: { name, cron, queryId },
    });
    return this.get(id);
  }

  async update(id: string, input: Record<string, any>, actor: string): Promise<Record<string, unknown>> {
    const current = await this.get(id);
    const name = input?.name === undefined ? String(current.name) : String(input.name).trim();
    if (!name) throw new BizError('请填写报表名称');
    const cron = input?.cron === undefined ? String(current.cron || '0 8 * * *') : String(input.cron).trim();
    if (!parseCron(cron)) throw new BizError('cron 表达式无效（需要 5 段：分 时 日 月 周）');
    const queryId = input?.queryId === undefined ? String(current.queryId || '') : String(input.queryId).trim();
    if (queryId) await this.queries.getSaved(queryId);
    const recipients = input?.recipients === undefined ? current.recipients : this.normalizeRecipients(input.recipients);
    await this.pg.query(
      `UPDATE bi_report SET name=$2, dashboard_id=$3, query_id=$4, cron=$5, recipients=$6::jsonb,
         format=$7, enabled=$8, next_run_at=$9 WHERE id=$1`,
      [id, name, String(input?.dashboardId ?? current.dashboardId ?? '') || null, queryId || null, cron,
        JSON.stringify(recipients), this.normalizeFormat(input?.format ?? current.format),
        input?.enabled === undefined ? current.enabled : input.enabled !== false, nextCronTime(cron)],
    );
    await this.audit.record({
      username: actor, action: 'report.update', objectType: 'report', objectId: id, detail: { name, cron },
    });
    return this.get(id);
  }

  async remove(id: string, actor: string): Promise<{ ok: true }> {
    await this.get(id);
    await this.pg.query('DELETE FROM bi_report WHERE id = $1', [id]);
    await this.audit.record({ username: actor, action: 'report.delete', objectType: 'report', objectId: id });
    return { ok: true };
  }

  async run(id: string, actor = 'system'): Promise<Record<string, unknown>> {
    const report = await this.get(id);
    const queryId = await this.resolveQueryId(report);
    const saved = await this.queries.getSaved(queryId);
    const user = String(report.owner || 'system');
    const account = this.auth.getUser(user);
    const role = String(account?.role || 'user');
    const ctx: BiQueryContext = {
      actor: user,
      user,
      role,
      scope: this.dataPerm.resolveAllowed(user, role, 'team'),
      canSeeSensitive: this.auth.hasPerm(role, 'bi:admin'),
    };
    const result = await this.queries.run(saved.ast as BiQuery, ctx, saved.id);
    const summary = this.summary(report, result);
    const attachmentPath = this.writeAttachment(report, result);
    const outcome = await this.notify.send(report.recipients as BiNotifyChannels, {
      title: `BI 日报：${report.name}`,
      text: summary,
      data: { reportId: id, columns: result.columns, rows: result.rows.slice(0, 20) },
      attachmentPath,
    });
    const next = nextCronTime(String(report.cron || '0 8 * * *'));
    await this.pg.query(
      'UPDATE bi_report SET last_run_at=now(), next_run_at=$2 WHERE id=$1',
      [id, next],
    );
    await this.audit.record({
      username: actor, action: 'report.run', objectType: 'report', objectId: id,
      detail: { rowCount: result.rows.length, sent: outcome.sent, failed: outcome.failed },
    });
    return { reportId: id, rowCount: result.rows.length, summary, ...outcome };
  }

  private async resolveQueryId(report: Record<string, any>): Promise<string> {
    if (report.queryId) return String(report.queryId);
    if (report.dashboardId) {
      const row = await this.pg.queryOne<{ config: string | Record<string, any> }>(
        'SELECT config FROM bi_dashboard WHERE id = $1',
        [report.dashboardId],
      );
      const config = typeof row?.config === 'string' ? JSON.parse(row.config) : row?.config;
      const item = (config?.items || []).find((i: any) => i.queryId || i.chartId);
      if (item?.queryId) return String(item.queryId);
      if (item?.chartId) {
        const chart = await this.pg.queryOne<{ query_id: string }>(
          'SELECT query_id FROM bi_chart WHERE id = $1',
          [item.chartId],
        );
        if (chart?.query_id) return chart.query_id;
      }
    }
    throw new BizError('报表未绑定可执行的查询');
  }

  private summary(report: Record<string, any>, result: BiQueryResult): string {
    const head = result.columns.map((c) => c.label || c.name).join(' | ');
    const preview = result.rows.slice(0, 5).map((r) =>
      result.columns.map((c) => String(r?.[c.name] ?? '')).join(' | '),
    );
    return [
      `报表：**${report.name}**`,
      `生成时间：${new Date().toLocaleString('zh-CN')}`,
      `数据行数：${result.rows.length}`,
      `列：${head}`,
      '',
      ...preview,
    ].join('\n');
  }

  private writeAttachment(report: Record<string, any>, result: BiQueryResult): string | undefined {
    const format = String(report.format || '').toLowerCase();
    if (!['csv', 'xlsx'].includes(format)) return undefined;
    try {
      const root = this.config.get<string>('PROJECT_ROOT') || path.resolve(process.cwd(), '..');
      const dir = path.join(root, 'apps', 'api', 'runtime', 'bi-reports');
      fs.mkdirSync(dir, { recursive: true });
      const safeId = String(report.id).replace(/[^a-zA-Z0-9_-]/g, '_');
      const file = path.join(dir, `${safeId}_${Date.now()}.${format}`);
      const buffer = format === 'xlsx' ? this.exporter.toXlsx(result) : this.exporter.toCsv(result);
      fs.writeFileSync(file, buffer);
      return file;
    } catch (e) {
      this.logger.warn('报表附件写入失败（已忽略）：' + (e as Error).message);
      return undefined;
    }
  }

  private mapRow(row: ReportRow): Record<string, unknown> {
    let recipients: BiNotifyChannels = {};
    try {
      recipients = (typeof row.recipients === 'string' ? JSON.parse(row.recipients) : row.recipients) || {};
    } catch {
      recipients = {};
    }
    return {
      id: row.id,
      name: row.name,
      dashboardId: row.dashboard_id,
      queryId: row.query_id,
      cron: row.cron,
      recipients,
      format: row.format,
      enabled: !!row.enabled,
      owner: row.owner,
      lastRunAt: row.last_run_at,
      nextRunAt: row.next_run_at,
    };
  }

  private normalizeRecipients(raw: unknown): BiNotifyChannels {
    const input = (raw && typeof raw === 'object' ? raw : {}) as Record<string, any>;
    const out: BiNotifyChannels = {};
    if (input.dingtalk?.group) out.dingtalk = { group: String(input.dingtalk.group).slice(0, 200) };
    if (input.webhook?.url) out.webhook = { url: String(input.webhook.url).slice(0, 1000) };
    if (input.email?.to) {
      const to = Array.isArray(input.email.to) ? input.email.to : [input.email.to];
      out.email = { to: to.slice(0, 20).map((v: unknown) => String(v).slice(0, 200)) };
    }
    return out;
  }

  private normalizeFormat(raw: unknown): string {
    const format = String(raw || 'text').toLowerCase();
    return ['csv', 'xlsx', 'text'].includes(format) ? format : 'text';
  }
}
