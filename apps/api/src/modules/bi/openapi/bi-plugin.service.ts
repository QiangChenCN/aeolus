import { Injectable } from '@nestjs/common';
import { randomUUID } from 'node:crypto';
import { BI_CHART_TYPES, type BiPlugin, type BiPluginManifest } from '@aeolus/shared';
import { BizError } from '../../../common/biz.error.js';
import { PgService } from '../../pg/pg.service.js';
import { BiAuditService } from '../governance/bi-audit.service.js';

const BUILTIN = new Set<string>(BI_CHART_TYPES);
const KINDS = new Set(['chart', 'datasource', 'renderer']);

interface PluginRow {
  id: string; name: string; version: string; kind: string;
  manifest: string | BiPluginManifest; enabled: boolean; owner: string; created_at: string;
}

/** 声明式插件注册表：manifest 只接受 JSON，不执行插件代码（沙箱化）。 */
@Injectable()
export class BiPluginService {
  constructor(
    private readonly pg: PgService,
    private readonly audit: BiAuditService,
  ) {}

  async list(): Promise<Record<string, unknown>[]> {
    const rows = await this.pg.query<PluginRow>(
      `SELECT id, name, version, kind, manifest, enabled, owner, created_at::text FROM bi_plugin ORDER BY created_at DESC`,
    );
    return rows.map((r) => ({
      id: r.id, name: r.name, version: r.version, kind: r.kind,
      manifest: this.manifestOf(r.manifest), enabled: !!r.enabled,
      owner: r.owner, createdAt: r.created_at,
    }));
  }

  async get(id: string): Promise<any> {
    const row = await this.pg.queryOne<PluginRow>(
      `SELECT id, name, version, kind, manifest, enabled, owner, created_at::text FROM bi_plugin WHERE id=$1`,
      [id],
    );
    if (!row) throw new BizError('插件不存在');
    return {
      id: row.id, name: row.name, version: row.version, kind: row.kind,
      manifest: this.manifestOf(row.manifest), enabled: !!row.enabled,
      owner: row.owner, createdAt: row.created_at,
    };
  }

  async create(input: Record<string, any>, actor: string): Promise<Record<string, unknown>> {
    const name = String(input?.name || '').trim();
    if (!name) throw new BizError('请填写插件名称');
    const kind = String(input?.kind || 'chart');
    if (!KINDS.has(kind)) throw new BizError('不支持的插件类型');
    const manifest = this.normalizeManifest(input?.manifest);
    const id = String(input?.id || '').trim() || randomUUID();
    if (await this.pg.queryOne('SELECT 1 FROM bi_plugin WHERE id=$1', [id])) throw new BizError('插件 ID 已存在');
    await this.pg.query(
      `INSERT INTO bi_plugin (id, name, version, kind, manifest, enabled, owner)
       VALUES ($1,$2,$3,$4,$5::jsonb,$6,$7)`,
      [id, name, String(input?.version || '1.0.0').slice(0, 50), kind,
        JSON.stringify(manifest), input?.enabled !== false, actor],
    );
    await this.audit.record({
      username: actor, action: 'plugin.create', objectType: 'plugin', objectId: id,
      detail: { name, kind, chartTypes: manifest.chartTypes?.map((t) => t.type) || [] },
    });
    return this.get(id);
  }

  async update(id: string, input: Record<string, any>, actor: string): Promise<Record<string, unknown>> {
    const current = await this.get(id);
    const name = input?.name === undefined ? String(current.name) : String(input.name).trim();
    if (!name) throw new BizError('请填写插件名称');
    const manifest = input?.manifest === undefined ? current.manifest : this.normalizeManifest(input.manifest);
    await this.pg.query(
      `UPDATE bi_plugin SET name=$2, version=$3, manifest=$4::jsonb, enabled=$5, updated_at=now() WHERE id=$1`,
      [id, name, String(input?.version ?? current.version).slice(0, 50), JSON.stringify(manifest),
        input?.enabled === undefined ? current.enabled : input.enabled !== false],
    );
    await this.audit.record({ username: actor, action: 'plugin.update', objectType: 'plugin', objectId: id });
    return this.get(id);
  }

  async remove(id: string, actor: string): Promise<{ ok: true }> {
    await this.get(id);
    await this.pg.query('DELETE FROM bi_plugin WHERE id=$1', [id]);
    await this.audit.record({ username: actor, action: 'plugin.delete', objectType: 'plugin', objectId: id });
    return { ok: true };
  }

  async toggle(id: string, enabled: boolean, actor: string): Promise<Record<string, unknown>> {
    await this.pg.query('UPDATE bi_plugin SET enabled=$2, updated_at=now() WHERE id=$1', [id, enabled]);
    await this.audit.record({
      username: actor, action: enabled ? 'plugin.enable' : 'plugin.disable', objectType: 'plugin', objectId: id,
    });
    return this.get(id);
  }

  /** 图表服务据此校验插件贡献的自定义图表类型。 */
  async allowedChartTypes(): Promise<string[]> {
    const rows = await this.pg.query<{ manifest: string | BiPluginManifest }>(
      'SELECT manifest FROM bi_plugin WHERE enabled=true',
    );
    const types = new Set<string>();
    for (const row of rows) {
      const manifest = this.manifestOf(row.manifest);
      for (const t of manifest.chartTypes || []) types.add(String(t.type));
    }
    return [...types];
  }

  private manifestOf(raw: string | BiPluginManifest | null | undefined): BiPluginManifest {
    if (raw && typeof raw === 'object') return raw;
    try { return JSON.parse(String(raw || '{}')) as BiPluginManifest; } catch { return {}; }
  }

  private normalizeManifest(raw: unknown): BiPluginManifest {
    const input = (raw && typeof raw === 'object' ? raw : {}) as Record<string, any>;
    const manifest: BiPluginManifest = {};
    if (Array.isArray(input.chartTypes)) {
      manifest.chartTypes = input.chartTypes.slice(0, 30).map((t: any) => {
        const type = String(t?.type || '').trim();
        if (!/^[a-zA-Z][a-zA-Z0-9_]*$/.test(type)) throw new BizError(`非法图表类型名：${type}`);
        if (BUILTIN.has(type)) throw new BizError(`图表类型与内置类型冲突：${type}`);
        const builder = t?.builder;
        if (!builder || typeof builder !== 'object' || Array.isArray(builder)) {
          throw new BizError(`插件 ${type} 缺少声明式 builder`);
        }
        if (JSON.stringify(builder).length > 20_000) throw new BizError(`插件 ${type} 的 builder 过大`);
        return {
          type,
          label: String(t.label || type).slice(0, 60),
          group: t.group === '基础' || t.group === '进阶' ? t.group : '插件',
          builder: builder as Record<string, unknown>,
        };
      });
    }
    if (Array.isArray(input.dataSources)) {
      manifest.dataSources = input.dataSources.slice(0, 20).map((d: any) => ({
        type: String(d?.type || '').slice(0, 60), label: String(d?.label || d?.type || '').slice(0, 60),
      }));
    }
    if (Array.isArray(input.renderers)) {
      manifest.renderers = input.renderers.slice(0, 20).map((r: any) => ({
        type: String(r?.type || '').slice(0, 60), label: String(r?.label || r?.type || '').slice(0, 60),
      }));
    }
    return manifest;
  }
}
