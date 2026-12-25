import { Injectable } from '@nestjs/common';
import { BizError } from '../../../common/biz.error.js';
import { PgService } from '../../pg/pg.service.js';
import { BiAuditService } from '../governance/bi-audit.service.js';
import { BiQueryCacheService } from '../query/bi-query-cache.service.js';
import { BiJobQueueService } from '../scheduler/bi-job-queue.service.js';
import { BiPreaggService } from '../scheduler/bi-preagg.service.js';

interface PlanRow { 'QUERY PLAN': unknown }
interface PlanWrapper { Plan: PlanNode }
interface PlanNode {
  'Node Type': string;
  'Relation Name'?: string;
  Filter?: string;
  'Rows Removed by Filter'?: number;
  Plans?: PlanNode[];
}

/** Phase 9 运维面：状态、慢查询、缓存、索引建议与预聚合规则管理。 */
@Injectable()
export class BiOpsService {
  private readonly startedAt = Date.now();

  constructor(
    private readonly pg: PgService,
    private readonly audit: BiAuditService,
    private readonly cache: BiQueryCacheService,
    private readonly jobs: BiJobQueueService,
    private readonly preagg: BiPreaggService,
  ) {}

  async status(): Promise<Record<string, unknown>> {
    const [cache, queue, rules, slow, errors] = await Promise.all([
      this.cache.stats(),
      this.jobs.status(),
      this.pg.queryOne<{ total: number; enabled: number }>(
        `SELECT count(*)::int AS total, count(*) FILTER (WHERE enabled)::int AS enabled FROM bi_preagg_rule`,
      ),
      this.pg.queryOne<{ count: number; maxMs: number }>(
        `SELECT count(*) FILTER (WHERE elapsed_ms > 1000)::int AS count,
                COALESCE(max(elapsed_ms),0)::int AS max_ms FROM bi_query_history
          WHERE created_at > now() - interval '24 hours'`,
      ),
      this.pg.queryOne<{ count: number }>(
        `SELECT count(*)::int AS count FROM bi_audit
          WHERE action IN ('query.run.error','query.export.error') AND created_at > now() - interval '24 hours'`,
      ),
    ]);
    return {
      ok: true,
      phase: 9,
      env: process.env.NODE_ENV || 'development',
      uptimeSeconds: Math.floor((Date.now() - this.startedAt) / 1000),
      cache,
      queue,
      preaggRules: { total: Number(rules?.total || 0), enabled: Number(rules?.enabled || 0) },
      last24h: {
        slowQueries: Number(slow?.count || 0),
        maxElapsedMs: Number((slow as { max_ms?: number } | undefined)?.max_ms || 0),
        queryErrors: Number(errors?.count || 0),
      },
    };
  }

  slowQueries(limit = 20): Promise<Record<string, unknown>[]> {
    const n = Math.min(Math.max(Number(limit) || 20, 1), 100);
    return this.pg.query(
      `SELECT id::text, username, query_id, elapsed_ms, row_count, created_at::text
         FROM bi_query_history WHERE elapsed_ms > 1000 ORDER BY elapsed_ms DESC LIMIT $1`,
      [n],
    );
  }

  /** 只接受单条 SELECT；不自动建索引，只给出建议供人工 EXPLAIN 后决策。 */
  async explain(sql: string): Promise<Record<string, unknown>> {
    const raw = String(sql || '').trim().replace(/;+\s*$/, '');
    if (!/^select\b/i.test(raw) || /;/.test(raw)) {
      throw new BizError('只支持单条 SELECT 语句的 EXPLAIN');
    }
    const rows = await this.pg.query<PlanRow>(`EXPLAIN (FORMAT JSON) ${raw}`);
    const plan = (rows[0]?.['QUERY PLAN'] as PlanWrapper[] | undefined)?.[0]?.Plan;
    if (!plan) throw new BizError('无法解析执行计划');
    const suggestions: string[] = [];
    this.walk(plan, (node) => {
      if (node['Node Type'] === 'Seq Scan' && node.Filter && node['Relation Name']) {
        suggestions.push(`${node['Relation Name']} 出现顺序扫描 + Filter「${node.Filter}」，可评估按过滤列建复合索引`);
      }
    });
    return { plan, suggestions, note: '索引建议仅供参考；请先对照数据量与写入成本后人工决策' };
  }

  cacheStats(): Promise<Record<string, unknown>> {
    return this.cache.stats();
  }

  async clearCache(): Promise<Record<string, unknown>> {
    const removed = await this.cache.clear();
    await this.audit.record({
      username: 'system', action: 'ops.cache.clear', objectType: 'cache', objectId: 'global', detail: { removed },
    });
    return { removed };
  }

  async invalidateDataset(datasetId: string): Promise<Record<string, unknown>> {
    const removed = await this.cache.invalidateDataset(datasetId);
    await this.audit.record({
      username: 'system', action: 'ops.cache.invalidate', objectType: 'dataset', objectId: datasetId,
      detail: { removed },
    });
    return { datasetId, removed };
  }

  private walk(node: PlanNode, visit: (n: PlanNode) => void): void {
    visit(node);
    for (const child of node.Plans || []) this.walk(child, visit);
  }
}
