import { Injectable, Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { createHash, randomUUID } from 'node:crypto';
import * as fs from 'node:fs';
import * as path from 'node:path';
import type { BiQuery, BiQueryResult } from '@aeolus/shared';
import { PgService } from '../../pg/pg.service.js';
import type { BiQueryContext } from './bi-query.service.js';
import type { BiRlsRule } from '../bi-rls.js';

interface CacheRow { result_ref: string | null; dataset_id: string | null }

const CACHE_VERSION = 'v1';
const SAFE_REF = /^[A-Za-z0-9_-]+\.jsonl$/;

/** BI 查询结果缓存：key 含身份/数据范围/RLS 规则，结果落 JSONL 文件，库里只存引用。 */
@Injectable()
export class BiQueryCacheService {
  private readonly logger = new Logger(BiQueryCacheService.name);

  constructor(
    private readonly pg: PgService,
    private readonly config: ConfigService,
  ) {}

  keyOf(ast: BiQuery, ctx: BiQueryContext, rules: BiRlsRule[]): string {
    const payload = {
      version: CACHE_VERSION,
      ast,
      user: ctx.user,
      role: ctx.role,
      scope: ctx.scope ? [...ctx.scope].sort() : null,
      canSeeSensitive: ctx.canSeeSensitive === true,
      rules: rules.map((r) => [r.id, r.field, r.op, r.value_expr, r.enabled]),
    };
    return createHash('sha256').update(this.stable(payload)).digest('hex');
  }

  async get(key: string): Promise<BiQueryResult | null> {
    const row = await this.pg.queryOne<CacheRow>(
      'SELECT result_ref, dataset_id FROM bi_cache WHERE query_hash=$1 AND expires_at > now()',
      [key],
    );
    if (!row?.result_ref) return null;
    const file = this.refPath(row.result_ref);
    if (!file || !fs.existsSync(file)) return null;
    try {
      const lines = fs.readFileSync(file, 'utf8').split('\n').filter(Boolean);
      const meta = JSON.parse(lines[0] || '{}') as {
        columns?: BiQueryResult['columns']; total?: number; truncated?: boolean;
      };
      if (!Array.isArray(meta.columns)) return null;
      const rows = lines.slice(1).map((line) => JSON.parse(line) as Record<string, unknown>);
      return {
        columns: meta.columns,
        rows,
        total: Number(meta.total || rows.length),
        truncated: !!meta.truncated,
        elapsedMs: 0,
        cacheHit: true,
      };
    } catch (e) {
      this.logger.warn(`读取查询缓存失败（按未命中处理）：${(e as Error).message}`);
      return null;
    }
  }

  async set(key: string, datasetId: string, result: BiQueryResult): Promise<void> {
    try {
      const dir = this.dir();
      fs.mkdirSync(dir, { recursive: true });
      const ref = `${randomUUID()}.jsonl`;
      const meta = {
        columns: result.columns,
        total: result.total,
        truncated: result.truncated,
        createdAt: new Date().toISOString(),
      };
      const lines = [JSON.stringify(meta), ...result.rows.map((r) => JSON.stringify(r))];
      fs.writeFileSync(path.join(dir, ref), lines.join('\n') + '\n', 'utf8');
      const ttl = Math.min(86_400, Math.max(30, Number(this.config.get('BI_CACHE_TTL_SECONDS')) || 3600));
      await this.pg.query(
        `INSERT INTO bi_cache (query_hash, result_ref, dataset_id, expires_at)
         VALUES ($1,$2,$3, now() + ($4::int || ' seconds')::interval)
         ON CONFLICT (query_hash) DO UPDATE SET
           result_ref=excluded.result_ref, dataset_id=excluded.dataset_id, expires_at=excluded.expires_at`,
        [key, ref, datasetId || null, ttl],
      );
      const stale = await this.pg.query<{ result_ref: string | null }>(
        'SELECT result_ref FROM bi_cache WHERE expires_at < now() - interval \'1 day\'',
      );
      for (const row of stale) this.unlink(row.result_ref);
    } catch (e) {
      this.logger.warn(`写入查询缓存失败（已忽略）：${(e as Error).message}`);
    }
  }

  async invalidateDataset(datasetId: string): Promise<number> {
    const rows = await this.pg.query<{ result_ref: string | null }>(
      'DELETE FROM bi_cache WHERE dataset_id=$1 RETURNING result_ref',
      [datasetId],
    );
    for (const row of rows) this.unlink(row.result_ref);
    await this.pg.query(
      `DELETE FROM bi_preagg_result WHERE rule_id IN (SELECT id FROM bi_preagg_rule WHERE dataset_id=$1)`,
      [datasetId],
    );
    return rows.length;
  }

  async stats(): Promise<Record<string, unknown>> {
    const row = await this.pg.queryOne<{ total: number; valid: number; expired: number }>(
      `SELECT count(*)::int AS total,
              count(*) FILTER (WHERE expires_at > now())::int AS valid,
              count(*) FILTER (WHERE expires_at <= now())::int AS expired
         FROM bi_cache`,
    );
    return {
      total: Number(row?.total || 0), valid: Number(row?.valid || 0),
      expired: Number(row?.expired || 0),
      ttlSeconds: Number(this.config.get('BI_CACHE_TTL_SECONDS')) || 3600,
    };
  }

  async clear(): Promise<number> {
    const rows = await this.pg.query<{ result_ref: string | null }>('DELETE FROM bi_cache RETURNING result_ref');
    for (const row of rows) this.unlink(row.result_ref);
    return rows.length;
  }

  private dir(): string {
    const root = this.config.get<string>('PROJECT_ROOT') || path.resolve(process.cwd(), '..');
    return path.join(root, 'apps', 'api', 'runtime', 'bi-results');
  }

  private refPath(ref: string | null): string | null {
    if (!ref || !SAFE_REF.test(ref)) return null;
    return path.join(this.dir(), path.basename(ref));
  }

  private unlink(ref: string | null): void {
    const file = this.refPath(ref);
    if (!file) return;
    try { fs.unlinkSync(file); } catch { /* 文件可能已被清理 */ }
  }

  private stable(value: unknown): string {
    if (Array.isArray(value)) return `[${value.map((v) => this.stable(v)).join(',')}]`;
    if (value && typeof value === 'object') {
      return `{${Object.keys(value as Record<string, unknown>).sort()
        .map((k) => `${JSON.stringify(k)}:${this.stable((value as Record<string, unknown>)[k])}`).join(',')}}`;
    }
    return JSON.stringify(value ?? null);
  }
}
