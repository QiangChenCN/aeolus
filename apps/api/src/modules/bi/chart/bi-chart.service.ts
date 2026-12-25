import { Injectable } from '@nestjs/common';
import { randomBytes, randomUUID } from 'node:crypto';
import { BI_CHART_TYPE_META, type BiChartConfig, type BiChartType } from '@aeolus/shared';
import { BizError } from '../../../common/biz.error.js';
import { PgService } from '../../pg/pg.service.js';
import { BiAuditService } from '../governance/bi-audit.service.js';
import { BiQueryService } from '../query/bi-query.service.js';
import { BiPluginService } from '../openapi/bi-plugin.service.js';

const AGGS = new Set(['sum', 'avg', 'count', 'count_distinct', 'min', 'max', 'median']);
const FORMATS = new Set(['number', 'int', 'percent', 'currency', 'thousands', 'date']);
const TYPES = new Set<string>(BI_CHART_TYPE_META.map((m) => m.type));
const CHART_COLUMNS = `c.id, c.name, c.query_id, q.name AS query_name, c.config, c.version,
  c.share_token, c.owner, c.created_at::text, c.updated_at::text`;

interface ChartRow {
  id: string;
  name: string;
  query_id: string;
  query_name: string | null;
  config: string | Record<string, unknown>;
  version: number;
  share_token: string | null;
  owner: string;
  created_at: string;
  updated_at: string;
}

/** Phase 3 图表 CRUD：配置存 JSONB，类型/字段/体积统一校验，所有写操作留痕。 */
@Injectable()
export class BiChartService {
  constructor(
    private readonly pg: PgService,
    private readonly audit: BiAuditService,
    private readonly queries: BiQueryService,
    private readonly plugins: BiPluginService,
  ) {}

  async list(): Promise<Record<string, unknown>[]> {
    const rows = await this.pg.query<ChartRow>(
      `SELECT ${CHART_COLUMNS} FROM bi_chart c
         LEFT JOIN bi_query q ON q.id = c.query_id
        ORDER BY c.updated_at DESC`,
    );
    return rows.map((r) => this.mapRow(r));
  }

  async get(id: string): Promise<Record<string, unknown>> {
    const row = await this.pg.queryOne<ChartRow>(
      `SELECT ${CHART_COLUMNS} FROM bi_chart c
         LEFT JOIN bi_query q ON q.id = c.query_id WHERE c.id = $1`,
      [id],
    );
    if (!row) throw new BizError('图表不存在');
    return this.mapRow(row);
  }

  async getShared(token: string): Promise<Record<string, unknown>> {
    const row = await this.pg.queryOne<ChartRow>(
      `SELECT ${CHART_COLUMNS} FROM bi_chart c
         LEFT JOIN bi_query q ON q.id = c.query_id WHERE c.share_token = $1`,
      [token],
    );
    if (!row) throw new BizError('图表分享链接无效或已失效');
    await this.audit.record({
      username: 'share',
      action: 'chart.view_shared',
      objectType: 'chart',
      objectId: row.id,
      detail: { type: this.configOf(row.config).type },
    });
    return this.mapRow(row);
  }

  async create(input: Record<string, any>, actor: string): Promise<Record<string, unknown>> {
    const name = String(input?.name || '').trim() || '未命名图表';
    const queryId = String(input?.queryId || '').trim();
    if (!queryId) throw new BizError('请选择图表绑定的查询');
    await this.queries.getSaved(queryId);
    const config = this.normalizeConfig(input?.config, await this.plugins.allowedChartTypes());
    const id = String(input?.id || '').trim() || randomUUID();
    if (await this.pg.queryOne('SELECT 1 FROM bi_chart WHERE id = $1', [id])) {
      throw new BizError('图表 ID 已存在：' + id);
    }
    await this.pg.query(
      `INSERT INTO bi_chart (id, name, query_id, config, owner, version) VALUES ($1,$2,$3,$4::jsonb,$5,1)`,
      [id, name, queryId, JSON.stringify(config), actor],
    );
    await this.pg.query(
      `INSERT INTO bi_chart_version (chart_id, version, config, created_by) VALUES ($1,1,$2::jsonb,$3)`,
      [id, JSON.stringify(config), actor],
    );
    await this.audit.record({
      username: actor,
      action: 'chart.create',
      objectType: 'chart',
      objectId: id,
      detail: { name, queryId, type: config.type },
    });
    return this.get(id);
  }

  async update(id: string, input: Record<string, any>, actor: string): Promise<Record<string, unknown>> {
    const current = await this.get(id);
    const name = input?.name === undefined ? String(current.name) : String(input.name).trim();
    if (!name) throw new BizError('请填写图表名称');
    const queryId = input?.queryId === undefined ? String(current.queryId) : String(input.queryId).trim();
    if (!queryId) throw new BizError('请选择图表绑定的查询');
    await this.queries.getSaved(queryId);
    const config = this.normalizeConfig(
      input?.config === undefined ? current.config : input.config,
      await this.plugins.allowedChartTypes(),
    );
    const version = Number(current.version || 1) + 1;
    await this.pg.query(
      `UPDATE bi_chart SET name=$2, query_id=$3, config=$4::jsonb, version=$5, updated_at=now() WHERE id=$1`,
      [id, name, queryId, JSON.stringify(config), version],
    );
    await this.pg.query(
      `INSERT INTO bi_chart_version (chart_id, version, config, created_by) VALUES ($1,$2,$3::jsonb,$4)
       ON CONFLICT (chart_id, version) DO UPDATE SET config=excluded.config, created_by=excluded.created_by,
         created_at=now()`,
      [id, version, JSON.stringify(config), actor],
    );
    await this.audit.record({
      username: actor,
      action: 'chart.update',
      objectType: 'chart',
      objectId: id,
      detail: { name, queryId, type: config.type },
    });
    return this.get(id);
  }

  async remove(id: string, actor: string): Promise<{ ok: true }> {
    await this.get(id);
    await this.pg.query('DELETE FROM bi_chart WHERE id = $1', [id]);
    await this.audit.record({ username: actor, action: 'chart.delete', objectType: 'chart', objectId: id });
    return { ok: true };
  }

  async share(id: string, actor: string): Promise<{ token: string }> {
    await this.get(id);
    const token = randomBytes(24).toString('hex');
    await this.pg.query('UPDATE bi_chart SET share_token=$2, updated_at=now() WHERE id=$1', [id, token]);
    await this.audit.record({
      username: actor,
      action: 'chart.share',
      objectType: 'chart',
      objectId: id,
      detail: { token },
    });
    return { token };
  }

  async listVersions(id: string): Promise<Record<string, unknown>[]> {
    await this.get(id);
    const rows = await this.pg.query<any>(
      `SELECT id, version, config, created_by, created_at::text FROM bi_chart_version
        WHERE chart_id=$1 ORDER BY version DESC`,
      [id],
    );
    return rows.map((r) => ({
      id: r.id, version: r.version, config: this.configOf(r.config),
      createdBy: r.created_by, createdAt: r.created_at,
    }));
  }

  private configOf(raw: string | Record<string, unknown>): BiChartConfig {
    if (raw && typeof raw === 'object') return raw as unknown as BiChartConfig;
    try {
      return JSON.parse(String(raw || '{}')) as BiChartConfig;
    } catch {
      return {} as BiChartConfig;
    }
  }

  private mapRow(row: ChartRow): Record<string, unknown> {
    return {
      id: row.id,
      name: row.name,
      queryId: row.query_id,
      queryName: row.query_name,
      config: this.configOf(row.config),
      version: Number(row.version || 1),
      shareToken: row.share_token,
      owner: row.owner,
      createdAt: row.created_at,
      updatedAt: row.updated_at,
    };
  }

  /** 只保留契约内字段，拒绝未知图表类型与超大配置，避免 JSONB 被当作任意存储。 */
  private normalizeConfig(raw: unknown, extraTypes: string[] = []): BiChartConfig {
    const input = (raw && typeof raw === 'object' ? raw : {}) as Record<string, any>;
    const type = String(input.type || '') as BiChartType;
    const allowed = new Set<string>([...TYPES, ...extraTypes]);
    if (!allowed.has(type)) throw new BizError(`不支持的图表类型：${input.type || '(空)'}`);
    const meta = BI_CHART_TYPE_META.find((m) => m.type === type)
      || { label: type, minYFields: 0 };
    const yFields = Array.isArray(input.yFields)
      ? input.yFields.filter((f: unknown): f is string => typeof f === 'string' && f.trim().length > 0).slice(0, 20)
      : [];
    if (yFields.length < meta.minYFields) {
      throw new BizError(`${meta.label} 至少需要 ${meta.minYFields} 个 Y 字段`);
    }
    const str = (v: unknown): string | undefined =>
      typeof v === 'string' && v.trim() ? v.trim().slice(0, 200) : undefined;
    const config: BiChartConfig = {
      type,
      yFields,
      ...(str(input.xField) ? { xField: str(input.xField) } : {}),
      ...(str(input.seriesField) ? { seriesField: str(input.seriesField) } : {}),
      ...(str(input.title) ? { title: str(input.title) } : {}),
      legend: input.legend !== false,
      tooltip: input.tooltip !== false,
    };
    if (Array.isArray(input.color)) {
      config.color = input.color.filter((c: unknown): c is string => typeof c === 'string' && c.length <= 40).slice(0, 12);
    }
    if (Array.isArray(input.thresholds)) {
      config.thresholds = input.thresholds
        .filter((t: any) => t && typeof t.field === 'string' && Number.isFinite(Number(t.value)))
        .slice(0, 20)
        .map((t: any) => ({ field: String(t.field).slice(0, 200), value: Number(t.value), color: String(t.color || '#f56c6c').slice(0, 40) }));
    }
    if (input.format && typeof input.format === 'object' && !Array.isArray(input.format)) {
      const format: Record<string, string> = {};
      for (const [k, v] of Object.entries(input.format).slice(0, 30)) {
        if (typeof v === 'string' && FORMATS.has(v)) format[k.slice(0, 200)] = v;
      }
      config.format = format;
    }
    if (input.options && typeof input.options === 'object' && !Array.isArray(input.options)) {
      const options = input.options as Record<string, unknown>;
      if (JSON.stringify(options).length > 10_000) throw new BizError('图表扩展配置过大');
      config.options = options;
    }
    if (input.pivot && typeof input.pivot === 'object') {
      const p = input.pivot as Record<string, any>;
      const rowFields = Array.isArray(p.rowFields)
        ? p.rowFields.filter((f: unknown): f is string => typeof f === 'string' && f.trim().length > 0).slice(0, 10)
        : [];
      const valueField = str(p.valueField);
      if (!valueField) throw new BizError('透视表必须指定值字段');
      config.pivot = {
        rowFields,
        valueField,
        ...(str(p.colField) ? { colField: str(p.colField) } : {}),
        ...(AGGS.has(String(p.agg)) ? { agg: p.agg as NonNullable<BiChartConfig['pivot']>['agg'] } : {}),
      };
    }
    if (input.combo && typeof input.combo === 'object' && Array.isArray(input.combo.series)) {
      config.combo = {
        series: input.combo.series
          .filter((s: any) => s && typeof s.field === 'string')
          .slice(0, 10)
          .map((s: any): { field: string; type: 'line' | 'bar'; yAxisIndex: 0 | 1 } => ({
            field: String(s.field).slice(0, 200),
            type: s.type === 'line' ? 'line' : 'bar',
            yAxisIndex: s.yAxisIndex === 1 ? 1 : 0,
          })),
      };
    }
    if (input.axis && typeof input.axis === 'object') {
      const a = input.axis as Record<string, any>;
      config.axis = {
        ...(str(a.xLabel) ? { xLabel: str(a.xLabel) } : {}),
        ...(str(a.yLabel) ? { yLabel: str(a.yLabel) } : {}),
        stack: a.stack === true,
        smooth: a.smooth === true,
        dataZoom: a.dataZoom === true,
      };
    }
    if (JSON.stringify(config).length > 30_000) throw new BizError('图表配置过大');
    return config;
  }
}
