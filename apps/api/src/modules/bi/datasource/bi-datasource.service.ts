import { Injectable } from '@nestjs/common';
import { randomUUID } from 'node:crypto';
import { BizError } from '../../../common/biz.error.js';
import { PgService } from '../../pg/pg.service.js';
import { BiAuditService } from '../governance/bi-audit.service.js';
import { BiColumnMeta, BiDatasourceAdapter, BiPgConfig, BiTableMeta } from './bi-datasource-adapter.js';
import { PgAdapter } from './adapters/pg.adapter.js';

export interface BiDatasourceRow {
  id: string;
  name: string;
  type: string;
  config: BiPgConfig;
  status: string;
  owner: string;
  created_at: string;
  updated_at: string;
}

export interface BiDatasourceInput {
  name?: string;
  type?: string;
  config?: BiPgConfig;
  status?: string;
}

const SELECT_COLS = `id, name, type, config_enc, status, owner, created_at::text, updated_at::text`;

@Injectable()
export class BiDatasourceService {
  constructor(
    private readonly pg: PgService,
    private readonly audit: BiAuditService,
  ) {}

  async list(): Promise<BiDatasourceRow[]> {
    const rows = await this.pg.query<any>(`SELECT ${SELECT_COLS} FROM bi_datasource ORDER BY created_at DESC`);
    return rows.map((r) => this.toRow(r));
  }

  async get(id: string): Promise<BiDatasourceRow> {
    const row = await this.pg.queryOne<any>(`SELECT ${SELECT_COLS} FROM bi_datasource WHERE id = $1`, [id]);
    if (!row) throw new BizError('数据源不存在');
    return this.toRow(row);
  }

  async create(input: BiDatasourceInput, actor: string): Promise<BiDatasourceRow> {
    const name = String(input?.name || '').trim();
    if (!name) throw new BizError('请填写数据源名称');
    const type = String(input?.type || 'postgresql');
    if (type !== 'postgresql') {
      throw new BizError('Phase 1 仅支持 PostgreSQL 数据源（连接串复用后端 .env）');
    }
    const config = this.normalizeConfig(input?.config);
    const id = randomUUID();
    await this.pg.query(
      `INSERT INTO bi_datasource (id, name, type, config_enc, status, owner)
       VALUES ($1,$2,$3,$4,$5,$6)`,
      [id, name, type, JSON.stringify(config), 'active', actor],
    );
    await this.audit.record({
      username: actor,
      action: 'datasource.create',
      objectType: 'datasource',
      objectId: id,
      detail: { name, type, config },
    });
    return this.get(id);
  }

  async update(id: string, input: BiDatasourceInput, actor: string): Promise<BiDatasourceRow> {
    const current = await this.get(id);
    const name = input?.name === undefined ? current.name : String(input.name).trim();
    if (!name) throw new BizError('请填写数据源名称');
    const status = input?.status === undefined ? current.status : String(input.status);
    if (!['active', 'disabled'].includes(status)) throw new BizError('数据源状态只能是 active / disabled');
    const config = input?.config === undefined ? current.config : this.normalizeConfig(input.config);
    await this.pg.query(
      `UPDATE bi_datasource SET name=$2, status=$3, config_enc=$4, updated_at=now() WHERE id=$1`,
      [id, name, status, JSON.stringify(config)],
    );
    await this.audit.record({
      username: actor,
      action: 'datasource.update',
      objectType: 'datasource',
      objectId: id,
      detail: { name, status, config },
    });
    return this.get(id);
  }

  async remove(id: string, actor: string): Promise<{ ok: true }> {
    await this.get(id);
    const used = await this.pg.queryOne<{ n: string }>(
      'SELECT count(*)::text AS n FROM bi_dataset WHERE datasource_id = $1',
      [id],
    );
    if (Number(used?.n || 0) > 0) throw new BizError('该数据源下仍有数据集，请先删除数据集');
    await this.pg.query('DELETE FROM bi_datasource WHERE id = $1', [id]);
    await this.audit.record({
      username: actor,
      action: 'datasource.delete',
      objectType: 'datasource',
      objectId: id,
    });
    return { ok: true };
  }

  async test(id: string, actor: string): Promise<{ ok: boolean; message: string; elapsedMs: number }> {
    const ds = await this.get(id);
    const result = await this.adapterFor(ds).test();
    await this.audit.record({
      username: actor,
      action: 'datasource.test',
      objectType: 'datasource',
      objectId: id,
      detail: { ok: result.ok, elapsedMs: result.elapsedMs },
    });
    return result;
  }

  async schema(
    id: string,
    table: string | undefined,
    actor: string,
  ): Promise<{ tables: BiTableMeta[] } | { table: string; columns: BiColumnMeta[] }> {
    const ds = await this.get(id);
    const adapter = this.adapterFor(ds);
    const result = table
      ? { table, columns: await adapter.listFields(table) }
      : { tables: await adapter.listSchemas() };
    await this.audit.record({
      username: actor,
      action: 'datasource.schema',
      objectType: 'datasource',
      objectId: id,
      detail: { table: table ?? null },
    });
    return result;
  }

  async sample(id: string, table: string, limit: number, actor: string): Promise<Record<string, unknown>[]> {
    const ds = await this.get(id);
    const rows = await this.adapterFor(ds).sample(table, limit);
    await this.audit.record({
      username: actor,
      action: 'datasource.sample',
      objectType: 'datasource',
      objectId: id,
      detail: { table, limit, rowCount: rows.length },
    });
    return rows;
  }

  private adapterFor(ds: BiDatasourceRow): BiDatasourceAdapter {
    if (ds.status !== 'active') throw new BizError('数据源已停用');
    if (!this.pg.isEnabled) throw new BizError('后端 PostgreSQL 未启用，请检查 DATABASE_URL');
    if (ds.type === 'postgresql') return new PgAdapter(this.pg, ds.config);
    throw new BizError('不支持的数据源类型：' + ds.type);
  }

  private normalizeConfig(input?: BiPgConfig): BiPgConfig {
    const schema = input?.schema ? String(input.schema).trim() : undefined;
    if (schema && !/^[A-Za-z_][A-Za-z0-9_]*$/.test(schema)) {
      throw new BizError('非法 schema 名称');
    }
    const timeout = Number(input?.statementTimeoutMs);
    return {
      mode: 'env',
      ...(schema ? { schema } : {}),
      ...(Number.isFinite(timeout) && timeout > 0 ? { statementTimeoutMs: Math.min(timeout, 60_000) } : {}),
    };
  }

  private toRow(r: any): BiDatasourceRow {
    let config: BiPgConfig = { mode: 'env' };
    try {
      config = { ...config, ...JSON.parse(r.config_enc || '{}') };
    } catch {
      // 坏配置按默认 env 处理，不把原始串回传前端
    }
    return {
      id: r.id,
      name: r.name,
      type: r.type,
      config,
      status: r.status,
      owner: r.owner,
      created_at: r.created_at,
      updated_at: r.updated_at,
    };
  }
}
