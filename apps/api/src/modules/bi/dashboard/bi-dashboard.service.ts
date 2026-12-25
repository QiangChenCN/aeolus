import { Injectable } from '@nestjs/common';
import { randomUUID } from 'node:crypto';
import type { BiDashboardConfig, BiDashboardFilter, BiDashboardItem, BiFilterOp } from '@aeolus/shared';
import { BizError } from '../../../common/biz.error.js';
import { PgService } from '../../pg/pg.service.js';
import { BiAuditService } from '../governance/bi-audit.service.js';
import { BiWebhookService } from '../openapi/bi-webhook.service.js';

const ITEM_TYPES = new Set(['chart', 'table', 'text', 'filter', 'action']);
const FILTER_OPS = new Set(['eq', 'ne', 'gt', 'gte', 'lt', 'lte', 'in', 'not_in', 'like', 'is_null', 'not_null', 'between']);
const CONTROLS = new Set(['select', 'multi', 'date', 'number', 'text']);
const DASH_COLUMNS = `id, name, config, version, published, owner, created_at::text, updated_at::text`;

interface DashboardRow {
  id: string;
  name: string;
  config: string | Record<string, unknown>;
  version: number;
  published: boolean;
  owner: string;
  created_at: string;
  updated_at: string;
}

/** Phase 4 仪表盘： CRUD / 版本快照 / 发布，配置 JSONB 统一校验并留痕。 */
@Injectable()
export class BiDashboardService {
  constructor(
    private readonly pg: PgService,
    private readonly audit: BiAuditService,
    private readonly webhooks: BiWebhookService,
  ) {}

  async list(): Promise<Record<string, unknown>[]> {
    const rows = await this.pg.query<DashboardRow>(
      `SELECT ${DASH_COLUMNS} FROM bi_dashboard ORDER BY updated_at DESC`,
    );
    return rows.map((r) => this.mapRow(r));
  }

  async get(id: string): Promise<Record<string, unknown>> {
    const row = await this.pg.queryOne<DashboardRow>(`SELECT ${DASH_COLUMNS} FROM bi_dashboard WHERE id = $1`, [id]);
    if (!row) throw new BizError('仪表盘不存在');
    return this.mapRow(row);
  }

  async create(input: Record<string, any>, actor: string): Promise<Record<string, unknown>> {
    const name = String(input?.name || '').trim() || '未命名仪表盘';
    const id = String(input?.id || '').trim() || randomUUID();
    if (await this.pg.queryOne('SELECT 1 FROM bi_dashboard WHERE id = $1', [id])) {
      throw new BizError('仪表盘 ID 已存在：' + id);
    }
    const config = this.normalizeConfig(input?.config || {}, id, name);
    await this.pg.query(
      `INSERT INTO bi_dashboard (id, name, config, version, published, owner) VALUES ($1,$2,$3::jsonb,$4,$5,$6)`,
      [id, name, JSON.stringify(config), config.version, false, actor],
    );
    await this.audit.record({
      username: actor,
      action: 'dashboard.create',
      objectType: 'dashboard',
      objectId: id,
      detail: { name, items: config.items.length, filters: config.filters.length },
    });
    return this.get(id);
  }

  async update(id: string, input: Record<string, any>, actor: string): Promise<Record<string, unknown>> {
    const current = await this.get(id);
    const name = input?.name === undefined ? String(current.name) : String(input.name).trim();
    if (!name) throw new BizError('请填写仪表盘名称');
    const config = this.normalizeConfig(
      input?.config === undefined ? current.config : input.config,
      id,
      name,
      Number(current.version) + 1,
    );
    await this.pg.tx(async (client) => {
      await client.query(
        `UPDATE bi_dashboard SET name=$2, config=$3::jsonb, version=$4, updated_at=now() WHERE id=$1`,
        [id, name, JSON.stringify(config), config.version],
      );
      await client.query(
        `INSERT INTO bi_dashboard_version (dashboard_id, version, config, created_by)
         VALUES ($1,$2,$3::jsonb,$4)`,
        [id, config.version, JSON.stringify(config), actor],
      );
    });
    await this.audit.record({
      username: actor,
      action: 'dashboard.update',
      objectType: 'dashboard',
      objectId: id,
      detail: { name, version: config.version, items: config.items.length },
    });
    return this.get(id);
  }

  async remove(id: string, actor: string): Promise<{ ok: true }> {
    await this.get(id);
    await this.pg.query('DELETE FROM bi_dashboard WHERE id = $1', [id]);
    await this.audit.record({ username: actor, action: 'dashboard.delete', objectType: 'dashboard', objectId: id });
    return { ok: true };
  }

  async publish(id: string, actor: string, value?: unknown): Promise<Record<string, unknown>> {
    const current = await this.get(id);
    const published = value === undefined ? !current.published : value === true || value === 'true';
    await this.pg.query('UPDATE bi_dashboard SET published=$2, updated_at=now() WHERE id=$1', [id, published]);
    await this.audit.record({
      username: actor,
      action: published ? 'dashboard.publish' : 'dashboard.unpublish',
      objectType: 'dashboard',
      objectId: id,
    });
    if (published) {
      await this.webhooks.publish('dashboard.published', { dashboardId: id, name: String(current.name), actor });
    }
    return this.get(id);
  }

  async saveVersion(id: string, actor: string): Promise<Record<string, unknown>[]> {
    const current = await this.get(id);
    const version = Number(current.version) || 1;
    await this.pg.query(
      `INSERT INTO bi_dashboard_version (dashboard_id, version, config, created_by) VALUES ($1,$2,$3::jsonb,$4)`,
      [id, version, JSON.stringify(current.config), actor],
    );
    await this.audit.record({
      username: actor,
      action: 'dashboard.version.save',
      objectType: 'dashboard',
      objectId: id,
      detail: { version },
    });
    return this.listVersions(id);
  }

  async listVersions(id: string): Promise<Record<string, unknown>[]> {
    await this.get(id);
    const rows = await this.pg.query<any>(
      `SELECT id, dashboard_id, version, config, created_by, created_at::text
         FROM bi_dashboard_version WHERE dashboard_id = $1 ORDER BY id DESC`,
      [id],
    );
    return rows.map((r) => ({
      id: r.id,
      dashboardId: r.dashboard_id,
      version: r.version,
      config: this.configOf(r.config),
      createdBy: r.created_by,
      createdAt: r.created_at,
    }));
  }

  private configOf(raw: string | Record<string, unknown>): BiDashboardConfig {
    if (raw && typeof raw === 'object') return raw as unknown as BiDashboardConfig;
    try {
      return JSON.parse(String(raw || '{}')) as BiDashboardConfig;
    } catch {
      return { id: '', name: '', items: [], filters: [], layoutMode: 'grid', version: 1 };
    }
  }

  private mapRow(row: DashboardRow): Record<string, unknown> {
    return {
      id: row.id,
      name: row.name,
      config: this.configOf(row.config),
      version: row.version,
      published: !!row.published,
      owner: row.owner,
      createdAt: row.created_at,
      updatedAt: row.updated_at,
    };
  }

  private normalizeConfig(raw: unknown, id: string, name: string, version = 1): BiDashboardConfig {
    const input = (raw && typeof raw === 'object' ? raw : {}) as Record<string, any>;
    const str = (v: unknown, max = 200): string | undefined =>
      typeof v === 'string' && v.trim() ? v.trim().slice(0, max) : undefined;
    const int = (v: unknown, min: number, max: number, fallback: number): number =>
      Math.min(max, Math.max(min, Math.floor(Number(v) || fallback)));

    const items: BiDashboardItem[] = (Array.isArray(input.items) ? input.items : []).slice(0, 100).map((rawItem: any, i: number) => {
      const type = ITEM_TYPES.has(rawItem?.type) ? rawItem.type : 'text';
      const item: BiDashboardItem = {
        id: str(rawItem?.id) || `item_${i + 1}_${randomUUID().slice(0, 8)}`,
        type: type as BiDashboardItem['type'],
        layout: {
          x: int(rawItem?.layout?.x, 0, 11, 0),
          y: int(rawItem?.layout?.y, 0, 999, 0),
          w: int(rawItem?.layout?.w, 1, 12, 4),
          h: int(rawItem?.layout?.h, 1, 40, 4),
        },
      };
      item.layout.x = Math.min(item.layout.x, 12 - item.layout.w);
      for (const key of ['chartId', 'queryId', 'filterId', 'linkField', 'drillQueryId', 'title'] as const) {
        const v = str(rawItem?.[key]);
        if (v) item[key] = v;
      }
      if (rawItem?.content !== undefined && rawItem.content !== null) item.content = String(rawItem.content).slice(0, 8000);
      if (rawItem?.style && typeof rawItem.style === 'object' && !Array.isArray(rawItem.style)) {
        item.style = rawItem.style as Record<string, unknown>;
      }
      return item;
    });

    const filters: BiDashboardFilter[] = (Array.isArray(input.filters) ? input.filters : []).slice(0, 30).map((rawFilter: any, i: number) => {
      const op = FILTER_OPS.has(rawFilter?.op) ? rawFilter.op : 'eq';
      const filter: BiDashboardFilter = {
        id: str(rawFilter?.id) || `filter_${i + 1}_${randomUUID().slice(0, 8)}`,
        name: str(rawFilter?.name, 100) || `筛选 ${i + 1}`,
        field: str(rawFilter?.field, 200) || '',
        op: op as BiFilterOp,
        control: CONTROLS.has(rawFilter?.control) ? rawFilter.control : 'select',
        appliesTo: Array.isArray(rawFilter?.appliesTo)
          ? rawFilter.appliesTo.filter((v: unknown): v is string => typeof v === 'string').slice(0, 100)
          : [],
      };
      if (rawFilter?.defaultValue !== undefined) filter.defaultValue = rawFilter.defaultValue;
      if (Array.isArray(rawFilter?.options)) {
        filter.options = rawFilter.options
          .slice(0, 50)
          .map((o: any) => ({ label: String(o?.label ?? o?.value ?? ''), value: o?.value }));
      }
      return filter;
    });

    const config: BiDashboardConfig = {
      id,
      name,
      items,
      filters,
      layoutMode: input.layoutMode === 'free' ? 'free' : 'grid',
      version: Math.max(1, Math.floor(Number(version) || 1)),
    };
    if (str(input.theme)) config.theme = str(input.theme);
    if (typeof input.description === 'string') config.description = input.description.slice(0, 1000);
    if (input.interactions && typeof input.interactions === 'object') {
      config.interactions = {
        linkage: input.interactions.linkage !== false,
        drilldown: input.interactions.drilldown === true,
      };
    }
    const size = JSON.stringify(config).length;
    if (size > 200_000) throw new BizError('仪表盘配置过大');
    if (config.filters.some((f) => !f.field)) throw new BizError('筛选器缺少字段');
    return config;
  }
}
