import { Injectable } from '@nestjs/common';
import { randomUUID } from 'node:crypto';
import type { BiDatasetMeta, BiFieldMeta } from '@aeolus/shared';
import { BizError } from '../../../common/biz.error.js';
import { PgService } from '../../pg/pg.service.js';
import { BiAuditService } from '../governance/bi-audit.service.js';
import { BiDatasourceService } from '../datasource/bi-datasource.service.js';
import { BiWebhookService } from '../openapi/bi-webhook.service.js';
import { BiQueryCacheService } from '../query/bi-query-cache.service.js';
import { fieldLabel } from '../datasource/bi-datasource-adapter.js';
import { parseDatasetYaml, stringifyDatasetYaml } from './semantic-yaml.js';

const FIELD_KINDS = ['dimension', 'metric', 'time'];
const AGGS = ['sum', 'avg', 'count', 'count_distinct', 'min', 'max', 'median'];
const REL_TYPES = ['1:1', '1:N', 'N:N'];

interface DatasetInput {
  id?: string;
  name?: string;
  datasourceId?: string;
  sourceRef?: string;
  fields?: BiFieldMeta[];
  relations?: BiDatasetMeta['relations'];
  status?: string;
}

interface PreparedField {
  id: string;
  name: string;
  label: string;
  kind: string;
  dataType: string;
  agg: string | null;
  expr: string | null;
  format: string | null;
  sensitive: boolean;
  group: string | null;
  config: string;
}

interface PreparedRelation {
  id: string;
  fromField: string;
  toDataset: string;
  toField: string;
  relationType: string;
}

@Injectable()
export class BiDatasetService {
  constructor(
    private readonly pg: PgService,
    private readonly audit: BiAuditService,
    private readonly datasources: BiDatasourceService,
    private readonly webhooks: BiWebhookService,
    private readonly cache: BiQueryCacheService,
  ) {}

  async list(): Promise<BiDatasetMeta[]> {
    const rows = await this.pg.query<{ id: string }>('SELECT id FROM bi_dataset ORDER BY created_at DESC');
    return Promise.all(rows.map((r) => this.get(r.id)));
  }

  async get(id: string): Promise<BiDatasetMeta & { status?: string; owner?: string }> {
    const row = await this.pg.queryOne<any>(
      `SELECT id, datasource_id, name, source_ref, yaml, status, owner,
              created_at::text, updated_at::text
         FROM bi_dataset WHERE id = $1`,
      [id],
    );
    if (!row) throw new BizError('数据集不存在');
    const fieldRows = await this.pg.query<any>(
      `SELECT id, name, label, kind, data_type, agg, expr, format, sensitive, field_group, config
         FROM bi_field WHERE dataset_id = $1 ORDER BY name`,
      [id],
    );
    const relationRows = await this.pg.query<any>(
      'SELECT id, from_field, to_dataset, to_field, relation_type FROM bi_relation WHERE dataset_id = $1',
      [id],
    );
    return {
      id: row.id,
      datasourceId: row.datasource_id,
      name: row.name,
      sourceRef: row.source_ref,
      status: row.status,
      owner: row.owner,
      fields: fieldRows.map((f) => {
        let extra: Record<string, unknown> = {};
        try {
          extra = JSON.parse(f.config || '{}');
        } catch {
          extra = {};
        }
        return {
          name: f.name,
          label: f.label,
          kind: f.kind,
          dataType: f.data_type,
          ...(f.agg ? { agg: f.agg } : {}),
          ...(f.expr ? { expr: f.expr } : {}),
          ...(f.format ? { format: f.format } : {}),
          ...(f.sensitive ? { sensitive: true } : {}),
          ...(f.field_group ? { group: f.field_group } : {}),
          ...extra,
        } as BiFieldMeta;
      }),
      relations: relationRows.map((r) => ({
        field: r.from_field,
        toDataset: r.to_dataset,
        toField: r.to_field,
        type: r.relation_type,
      })),
      ...(row.yaml ? { yaml: row.yaml } : {}),
    };
  }

  async create(input: DatasetInput, actor: string): Promise<BiDatasetMeta> {
    const name = String(input?.name || '').trim();
    const sourceRef = String(input?.sourceRef || '').trim();
    const datasourceId = String(input?.datasourceId || '').trim();
    if (!name) throw new BizError('请填写数据集名称');
    if (!sourceRef) throw new BizError('请填写来源表/视图名（sourceRef）');
    if (!datasourceId) throw new BizError('请选择数据源');
    await this.datasources.get(datasourceId);

    const id = String(input.id || '').trim() || randomUUID();
    if (await this.pg.queryOne('SELECT 1 FROM bi_dataset WHERE id = $1', [id])) {
      throw new BizError('数据集 ID 已存在：' + id);
    }
    const fields = this.prepareFields(input.fields);
    const relations = this.prepareRelations(input.relations);
    const yaml = stringifyDatasetYaml({
      id,
      datasourceId,
      name,
      sourceRef,
      fields: fields.map((f) => ({
        name: f.name,
        label: f.label,
        kind: f.kind as BiFieldMeta['kind'],
        dataType: f.dataType,
        ...(f.agg ? { agg: f.agg as BiFieldMeta['agg'] } : {}),
        ...(f.expr ? { expr: f.expr } : {}),
        ...(f.format ? { format: f.format } : {}),
        ...(f.sensitive ? { sensitive: true } : {}),
        ...(f.group ? { group: f.group } : {}),
      })),
      relations: relations.map((r) => ({
        field: r.fromField,
        toDataset: r.toDataset,
        toField: r.toField,
        type: r.relationType as '1:1' | '1:N' | 'N:N',
      })),
    });

    await this.pg.tx(async (client) => {
      await client.query(
        `INSERT INTO bi_dataset (id, datasource_id, name, source_ref, yaml, status, owner)
         VALUES ($1,$2,$3,$4,$5,$6,$7)`,
        [id, datasourceId, name, sourceRef, yaml, 'active', actor],
      );
      await this.insertFields(client, id, fields);
      await this.insertRelations(client, id, relations);
    });
    await this.audit.record({
      username: actor,
      action: 'dataset.create',
      objectType: 'dataset',
      objectId: id,
      detail: { name, datasourceId, sourceRef, fieldCount: fields.length },
    });
    return this.get(id);
  }

  async update(id: string, input: DatasetInput, actor: string): Promise<BiDatasetMeta> {
    const current = await this.get(id);
    const name = input.name === undefined ? current.name : String(input.name).trim();
    const sourceRef = input.sourceRef === undefined ? current.sourceRef : String(input.sourceRef).trim();
    const datasourceId = input.datasourceId === undefined ? current.datasourceId : String(input.datasourceId).trim();
    if (!name) throw new BizError('请填写数据集名称');
    if (!sourceRef) throw new BizError('请填写来源表/视图名（sourceRef）');
    await this.datasources.get(datasourceId);

    const fields = this.prepareFields(input.fields === undefined ? current.fields : input.fields);
    const relations = this.prepareRelations(input.relations === undefined ? current.relations : input.relations);
    const yaml = stringifyDatasetYaml({
      id,
      datasourceId,
      name,
      sourceRef,
      fields: fields.map((f) => ({
        name: f.name,
        label: f.label,
        kind: f.kind as BiFieldMeta['kind'],
        dataType: f.dataType,
        ...(f.agg ? { agg: f.agg as BiFieldMeta['agg'] } : {}),
        ...(f.expr ? { expr: f.expr } : {}),
        ...(f.format ? { format: f.format } : {}),
        ...(f.sensitive ? { sensitive: true } : {}),
        ...(f.group ? { group: f.group } : {}),
      })),
      relations: relations.map((r) => ({
        field: r.fromField,
        toDataset: r.toDataset,
        toField: r.toField,
        type: r.relationType as '1:1' | '1:N' | 'N:N',
      })),
    });

    await this.pg.tx(async (client) => {
      await client.query(
        `UPDATE bi_dataset SET datasource_id=$2, name=$3, source_ref=$4, yaml=$5, updated_at=now()
          WHERE id=$1`,
        [id, datasourceId, name, sourceRef, yaml],
      );
      await client.query('DELETE FROM bi_field WHERE dataset_id = $1', [id]);
      await client.query('DELETE FROM bi_relation WHERE dataset_id = $1', [id]);
      await this.insertFields(client, id, fields);
      await this.insertRelations(client, id, relations);
    });
    await this.audit.record({
      username: actor,
      action: 'dataset.update',
      objectType: 'dataset',
      objectId: id,
      detail: { name, datasourceId, sourceRef, fieldCount: fields.length },
    });
    await this.cache.invalidateDataset(id);
    await this.webhooks.publish('dataset.updated', { datasetId: id, name, sourceRef, actor });
    return this.get(id);
  }

  async remove(id: string, actor: string): Promise<{ ok: true }> {
    await this.get(id);
    await this.pg.query('DELETE FROM bi_dataset WHERE id = $1', [id]);
    await this.cache.invalidateDataset(id);
    await this.audit.record({
      username: actor,
      action: 'dataset.delete',
      objectType: 'dataset',
      objectId: id,
    });
    return { ok: true };
  }

  async importYaml(text: string, actor: string): Promise<BiDatasetMeta> {
    const parsed = parseDatasetYaml(text);
    const created = await this.create(
      {
        id: parsed.id || undefined,
        name: parsed.name,
        datasourceId: parsed.datasourceId,
        sourceRef: parsed.sourceRef,
        fields: parsed.fields,
        relations: parsed.relations,
      },
      actor,
    );
    await this.audit.record({
      username: actor,
      action: 'dataset.yaml.import',
      objectType: 'dataset',
      objectId: created.id,
      detail: { name: parsed.name, sourceRef: parsed.sourceRef },
    });
    return created;
  }

  async exportYaml(id: string, actor: string): Promise<{ ok: true; id: string; yaml: string }> {
    const meta = await this.get(id);
    const yaml = stringifyDatasetYaml(meta);
    await this.audit.record({
      username: actor,
      action: 'dataset.yaml.export',
      objectType: 'dataset',
      objectId: id,
      detail: { name: meta.name },
    });
    return { ok: true, id, yaml };
  }

  private async insertFields(
    client: { query: (text: string, params?: unknown[]) => Promise<unknown> },
    datasetId: string,
    fields: PreparedField[],
  ): Promise<void> {
    for (const f of fields) {
      await client.query(
        `INSERT INTO bi_field
           (id, dataset_id, name, label, kind, data_type, agg, expr, format, sensitive, field_group, config)
         VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12::jsonb)`,
        [f.id, datasetId, f.name, f.label, f.kind, f.dataType, f.agg, f.expr, f.format, f.sensitive, f.group, f.config],
      );
    }
  }

  private async insertRelations(
    client: { query: (text: string, params?: unknown[]) => Promise<unknown> },
    datasetId: string,
    relations: PreparedRelation[],
  ): Promise<void> {
    for (const r of relations) {
      await client.query(
        `INSERT INTO bi_relation (id, dataset_id, from_field, to_dataset, to_field, relation_type)
         VALUES ($1,$2,$3,$4,$5,$6)`,
        [r.id, datasetId, r.fromField, r.toDataset, r.toField, r.relationType],
      );
    }
  }

  private prepareFields(raw: unknown): PreparedField[] {
    if (raw === undefined || raw === null) return [];
    if (!Array.isArray(raw)) throw new BizError('fields 必须是数组');
    return raw.map((item: any) => {
      const name = String(item?.name || '').trim();
      if (!name) throw new BizError('字段缺少 name');
      const kind = FIELD_KINDS.includes(item.kind) ? item.kind : 'dimension';
      const agg = AGGS.includes(item.agg) ? item.agg : null;
      const config: Record<string, unknown> = {};
      for (const k of ['nullable', 'defaultValue']) {
        if (item[k] !== undefined) config[k] = item[k];
      }
      return {
        id: randomUUID(),
        name,
        label: String(item.label || fieldLabel(name)),
        kind,
        dataType: String(item.dataType || 'text'),
        agg,
        expr: item.expr == null ? null : String(item.expr),
        format: item.format == null ? null : String(item.format),
        sensitive: item.sensitive === true,
        group: item.group == null ? null : String(item.group),
        config: JSON.stringify(config),
      };
    });
  }

  private prepareRelations(raw: unknown): PreparedRelation[] {
    if (raw === undefined || raw === null) return [];
    if (!Array.isArray(raw)) throw new BizError('relations 必须是数组');
    return raw
      .map((item: any) => ({
        id: randomUUID(),
        fromField: String(item?.field || ''),
        toDataset: String(item?.toDataset || ''),
        toField: String(item?.toField || ''),
        relationType: REL_TYPES.includes(item?.type) ? item.type : '1:N',
      }))
      .filter((r) => r.fromField && r.toDataset && r.toField);
  }
}
