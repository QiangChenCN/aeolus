import { Inject, Injectable } from '@nestjs/common';
import { randomUUID } from 'node:crypto';
import type { BiQuery } from '@aeolus/shared';
import { BizError } from '../../../common/biz.error.js';
import { COMPUTE_PORT, type ComputePort } from '../../compute/compute.port.js';
import { PgService } from '../../pg/pg.service.js';
import { BiAuditService } from '../governance/bi-audit.service.js';
import { BiDatasetService } from '../dataset/bi-dataset.service.js';
import { BiQueryService, type BiQueryContext } from '../query/bi-query.service.js';
import { nextCronTime, parseCron } from './cron.util.js';

interface RuleRow {
  id: string;
  name: string;
  dataset_id: string;
  ast: string | BiQuery;
  cron: string;
  enabled: boolean;
  owner: string;
  last_run_at: string | null;
  next_run_at: string | null;
  created_at: string;
}

export interface BiPreaggRule {
  id: string;
  name: string;
  datasetId: string;
  ast: BiQuery;
  cron: string;
  enabled: boolean;
  owner: string;
  lastRunAt: string | null;
  nextRunAt: string | null;
  createdAt: string;
}

const COLUMNS = `id, name, dataset_id, ast, cron, enabled, owner,
  last_run_at::text, next_run_at::text, created_at::text`;

/** 预聚合规则：定时跑语义层 AST，重聚合下沉 Python 8900，结果按 bucket 幂等 UPSERT。 */
@Injectable()
export class BiPreaggService {
  constructor(
    private readonly pg: PgService,
    private readonly audit: BiAuditService,
    private readonly datasets: BiDatasetService,
    private readonly queries: BiQueryService,
    @Inject(COMPUTE_PORT) private readonly compute: ComputePort,
  ) {}

  async list(): Promise<BiPreaggRule[]> {
    const rows = await this.pg.query<RuleRow>(`SELECT ${COLUMNS} FROM bi_preagg_rule ORDER BY created_at DESC`);
    return rows.map((r) => this.map(r));
  }

  async get(id: string): Promise<BiPreaggRule> {
    const row = await this.pg.queryOne<RuleRow>(`SELECT ${COLUMNS} FROM bi_preagg_rule WHERE id=$1`, [id]);
    if (!row) throw new BizError('预聚合规则不存在');
    return this.map(row);
  }

  async create(input: Record<string, any>, actor: string): Promise<BiPreaggRule> {
    const ast = this.astOf(input?.ast);
    const datasetId = String(input?.datasetId || ast.datasetId || '').trim();
    if (!datasetId) throw new BizError('请指定数据集');
    await this.datasets.get(datasetId);
    if (ast.datasetId !== datasetId) throw new BizError('AST 的 datasetId 与规则不一致');
    const cron = String(input?.cron || '0 * * * *').trim();
    if (!parseCron(cron)) throw new BizError('cron 格式不正确（需要 5 段）');
    const id = String(input?.id || '').trim() || randomUUID();
    if (await this.pg.queryOne('SELECT 1 FROM bi_preagg_rule WHERE id=$1', [id])) throw new BizError('规则 ID 已存在');
    const name = String(input?.name || '').trim() || '未命名预聚合';
    await this.pg.query(
      `INSERT INTO bi_preagg_rule (id, name, dataset_id, ast, cron, enabled, owner, next_run_at)
       VALUES ($1,$2,$3,$4::jsonb,$5,$6,$7,$8)`,
      [id, name, datasetId, JSON.stringify(ast), cron, input?.enabled !== false, actor, new Date()],
    );
    await this.audit.record({
      username: actor, action: 'preagg.create', objectType: 'preagg', objectId: id,
      detail: { name, datasetId, cron },
    });
    return this.get(id);
  }

  async update(id: string, input: Record<string, any>, actor: string): Promise<BiPreaggRule> {
    const current = await this.get(id);
    const ast = input?.ast === undefined ? current.ast : this.astOf(input.ast);
    const cron = input?.cron === undefined ? current.cron : String(input.cron).trim();
    if (!parseCron(cron)) throw new BizError('cron 格式不正确（需要 5 段）');
    const datasetId = String(input?.datasetId || ast.datasetId || current.datasetId);
    if (ast.datasetId !== datasetId) throw new BizError('AST 的 datasetId 与规则不一致');
    await this.pg.query(
      `UPDATE bi_preagg_rule SET name=$2, dataset_id=$3, ast=$4::jsonb, cron=$5, enabled=$6,
         next_run_at=now(), updated_at=now() WHERE id=$1`,
      [id, String(input?.name ?? current.name).slice(0, 120), datasetId, JSON.stringify(ast), cron,
        input?.enabled === undefined ? current.enabled : input.enabled !== false],
    );
    await this.audit.record({ username: actor, action: 'preagg.update', objectType: 'preagg', objectId: id });
    return this.get(id);
  }

  async toggle(id: string, enabled: boolean, actor: string): Promise<BiPreaggRule> {
    await this.get(id);
    await this.pg.query(
      'UPDATE bi_preagg_rule SET enabled=$2, next_run_at=CASE WHEN $2 THEN now() ELSE NULL END, updated_at=now() WHERE id=$1',
      [id, enabled],
    );
    await this.audit.record({
      username: actor, action: enabled ? 'preagg.enable' : 'preagg.disable',
      objectType: 'preagg', objectId: id,
    });
    return this.get(id);
  }

  async remove(id: string, actor: string): Promise<{ ok: true }> {
    await this.get(id);
    await this.pg.query('DELETE FROM bi_preagg_rule WHERE id=$1', [id]);
    await this.audit.record({ username: actor, action: 'preagg.delete', objectType: 'preagg', objectId: id });
    return { ok: true };
  }

  /** worker 每轮扫描到期规则；idempotencyKey 防止同一规则重复入队。 */
  async due(now = new Date()): Promise<BiPreaggRule[]> {
    const rows = await this.pg.query<RuleRow>(
      `SELECT ${COLUMNS} FROM bi_preagg_rule
        WHERE enabled=true AND (next_run_at IS NULL OR next_run_at <= now()) LIMIT 20`,
    );
    return rows.filter((r) => {
      const next = r.next_run_at ? new Date(r.next_run_at).getTime() : now.getTime();
      return next <= now.getTime();
    }).map((r) => this.map(r));
  }

  async results(id: string): Promise<Record<string, unknown>[]> {
    await this.get(id);
    return this.pg.query(
      `SELECT bucket, value, created_at::text FROM bi_preagg_result WHERE rule_id=$1 ORDER BY bucket`,
      [id],
    );
  }

  async refresh(id: string): Promise<{ ruleId: string; buckets: number; elapsedMs: number }> {
    const started = Date.now();
    const rule = await this.get(id);
    const ctx: BiQueryContext = {
      actor: `preagg:${rule.id}`,
      user: rule.owner,
      role: 'viewer',
      scope: null,
      canSeeSensitive: false,
    };
    const result = await this.queries.run(rule.ast, ctx);
    const res = await this.compute.proxy({
      endpoint: '/api/bi/preagg',
      method: 'POST',
      body: {
        rows: result.rows,
        dimensions: rule.ast.dimensions || [],
        metrics: rule.ast.metrics || [],
      },
      headers: { 'x-scope': '*', 'x-user': rule.owner },
    });
    if (!res.ok) {
      const detail = (res.data as { error?: string } | undefined)?.error;
      throw new BizError(detail || res.error || '预聚合计算失败');
    }
    const payload = (res.data || {}) as { rows?: Record<string, unknown>[] };
    const dims = rule.ast.dimensions || [];
    let buckets = 0;
    for (const row of payload.rows || []) {
      const bucket = dims.length ? dims.map((d) => String(row[d] ?? '')).join('|') : '__all__';
      await this.pg.query(
        `INSERT INTO bi_preagg_result (rule_id, bucket, value, created_at)
         VALUES ($1,$2,$3::jsonb,now())
         ON CONFLICT (rule_id, bucket) DO UPDATE SET value=excluded.value, created_at=excluded.created_at`,
        [rule.id, bucket, JSON.stringify(row)],
      );
      buckets += 1;
    }
    await this.pg.query(
      'UPDATE bi_preagg_rule SET last_run_at=now(), next_run_at=$2, updated_at=now() WHERE id=$1',
      [rule.id, nextCronTime(rule.cron, new Date())],
    );
    await this.audit.record({
      username: ctx.actor, action: 'preagg.refresh', objectType: 'preagg', objectId: rule.id,
      detail: { buckets, rows: result.rows.length, elapsedMs: Date.now() - started },
    });
    return { ruleId: rule.id, buckets, elapsedMs: Date.now() - started };
  }

  private astOf(raw: unknown): BiQuery {
    const ast = raw as BiQuery | undefined;
    if (!ast || typeof ast !== 'object' || !ast.datasetId) throw new BizError('缺少合法的查询 AST');
    return ast;
  }

  private map(r: RuleRow): BiPreaggRule {
    const ast = typeof r.ast === 'string' ? JSON.parse(r.ast || '{}') as BiQuery : r.ast;
    return {
      id: r.id, name: r.name, datasetId: r.dataset_id, ast, cron: r.cron,
      enabled: !!r.enabled, owner: r.owner,
      lastRunAt: r.last_run_at, nextRunAt: r.next_run_at, createdAt: r.created_at,
    };
  }
}
