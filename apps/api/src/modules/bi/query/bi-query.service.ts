import { Injectable, Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { Client } from 'pg';
import { createHash, randomBytes, randomUUID } from 'node:crypto';
import * as fs from 'node:fs';
import * as path from 'node:path';
import type { BiQuery, BiQueryResult } from '@aeolus/shared';
import { BizError } from '../../../common/biz.error';
import { PgService } from '../../pg/pg.service';
import { BiAuditService } from '../governance/bi-audit.service';
import { BiDatasetService } from '../dataset/bi-dataset.service';
import { BiRlsService } from '../bi-rls';
import { BiPermissionService } from '../perm/bi-permission.service';
import { compileQuery } from '../bi-query-compiler';

export interface BiQueryContext {
  actor: string;
  user: string;
  role: string;
  scope: Set<string> | null;
  canSeeSensitive: boolean;
  token?: string;
}

const MAX_ROWS = 10_000;
const TYPE_NAMES: Record<number, string> = {
  16: 'boolean', 20: 'bigint', 21: 'int2', 23: 'integer', 25: 'text',
  700: 'float4', 701: 'float8', 1114: 'timestamp', 1184: 'timestamptz',
  1700: 'numeric', 3802: 'jsonb', 114: 'json',
};

/** 查询执行、历史、保存查询、分享 token、SQL 片段与只读 SQL 端点。 */
@Injectable()
export class BiQueryService {
  private readonly logger = new Logger(BiQueryService.name);

  constructor(
    private readonly pg: PgService,
    private readonly config: ConfigService,
    private readonly audit: BiAuditService,
    private readonly datasets: BiDatasetService,
    private readonly rls: BiRlsService,
    private readonly perm: BiPermissionService,
  ) {}

  async run(ast: BiQuery, ctx: BiQueryContext, queryId?: string): Promise<BiQueryResult> {
    const started = Date.now();
    const dataset = await this.datasets.get(String(ast?.datasetId || ''));
    const isAdmin = ctx.canSeeSensitive === true || ctx.role === 'admin';
    const allowed = await this.perm.has(ctx.user, ctx.role, 'dataset', dataset.id, 'view', isAdmin);
    if (!allowed) {
      await this.audit.record({
        username: ctx.actor, action: 'query.run.denied', objectType: 'dataset', objectId: dataset.id,
        detail: { reason: 'object_permission', role: ctx.role },
      });
      throw new BizError('无权访问该数据集');
    }
    const canSeeSensitive = isAdmin
      || await this.perm.canSeeSensitive(ctx.user, ctx.role, 'dataset', dataset.id, isAdmin);
    const rules = await this.rls.rulesFor(dataset.id);
    const compiled = compileQuery(ast, dataset, rules, {
      scope: ctx.scope,
      user: ctx.user,
      role: ctx.role,
      canSeeSensitive,
    });

    try {
      const countRow = await this.pg.queryOne<{ total: number }>(compiled.countSql, compiled.countParams);
      const total = Number(countRow?.total || 0);
      const rows = await this.pg.query<Record<string, unknown>>(compiled.sql, compiled.params);
      const result: BiQueryResult = {
        columns: compiled.columns,
        rows,
        total,
        truncated: total > compiled.offset + rows.length,
        elapsedMs: Date.now() - started,
        cacheHit: false,
      };
      this.persistResult(ast, ctx, result, queryId);
      await this.pg.query(
        `INSERT INTO bi_query_history (username, query_id, ast, elapsed_ms, row_count)
         VALUES ($1,$2,$3::jsonb,$4,$5)`,
        [ctx.actor, queryId ?? null, JSON.stringify(ast), result.elapsedMs, rows.length],
      );
      await this.audit.record({
        username: ctx.actor,
        action: 'query.run',
        objectType: 'dataset',
        objectId: dataset.id,
        detail: {
          queryId: queryId ?? null,
          dimensions: ast.dimensions,
          metrics: ast.metrics,
          rowCount: rows.length,
          total,
          elapsedMs: result.elapsedMs,
        },
      });
      return result;
    } catch (e) {
      await this.audit.record({
        username: ctx.actor,
        action: 'query.run.error',
        objectType: 'dataset',
        objectId: dataset.id,
        detail: { error: (e as Error).message, datasetId: dataset.id },
      });
      throw e;
    }
  }

  /**
   * 原生 SQL：必须使用单独配置的只读账号（BI_READONLY_DATABASE_URL / DATABASE_READONLY_URL），
   * 强制 statement_timeout + 行数封顶；拒绝非 SELECT / 多语句，并全量审计。
   */
  async runSql(sql: string, ctx: BiQueryContext): Promise<BiQueryResult> {
    const started = Date.now();
    const raw = String(sql || '').trim();
    await this.audit.record({
      username: ctx.actor,
      action: 'query.sql.attempt',
      objectType: 'sql',
      detail: { sql: raw },
    });
    const reject = async (reason: string): Promise<never> => {
      await this.audit.record({
        username: ctx.actor,
        action: 'query.sql.reject',
        objectType: 'sql',
        detail: { sql: raw, reason },
      });
      throw new BizError(reason);
    };
    if (!/^(select|with)\b/i.test(raw)) await reject('原生 SQL 只允许 SELECT / WITH 只读查询');
    if (raw.replace(/;$/, '').includes(';')) await reject('原生 SQL 不允许执行多条语句');

    const url =
      this.config.get<string>('BI_READONLY_DATABASE_URL') ||
      this.config.get<string>('DATABASE_READONLY_URL');
    if (!url) await reject('未配置只读数据库账号（BI_READONLY_DATABASE_URL），原生 SQL 查询已禁用');

    let client: Client | null = null;
    try {
      client = new Client({ connectionString: url, statement_timeout: 5000 });
      await client.connect();
      const inner = raw.replace(/;$/, '');
      const res = await client.query(`SELECT * FROM (${inner}) AS _bi_sql LIMIT ${MAX_ROWS}`);
      const result: BiQueryResult = {
        columns: (res.fields || []).map((f) => ({
          name: f.name,
          label: f.name,
          type: TYPE_NAMES[f.dataTypeID] || 'unknown',
        })),
        rows: res.rows as Record<string, unknown>[],
        total: res.rows.length,
        truncated: res.rows.length >= MAX_ROWS,
        elapsedMs: Date.now() - started,
        cacheHit: false,
      };
      this.persistResult({ sql: raw } as unknown as BiQuery, ctx, result);
      await this.audit.record({
        username: ctx.actor,
        action: 'query.sql.success',
        objectType: 'sql',
        detail: { sql: raw, rowCount: result.rows.length, elapsedMs: result.elapsedMs },
      });
      return result;
    } catch (e) {
      await this.audit.record({
        username: ctx.actor,
        action: 'query.sql.error',
        objectType: 'sql',
        detail: { sql: raw, error: (e as Error).message },
      });
      throw e;
    } finally {
      await client?.end().catch(() => undefined);
    }
  }

  // ---- 查询历史 / 保存查询 / 分享 -----------------------------------------

  async listHistory(limit = 100, actor?: string): Promise<unknown[]> {
    const lim = Math.min(Math.max(Number(limit) || 100, 1), 500);
    return this.pg.query(
      `SELECT id, username, query_id, ast, elapsed_ms, row_count, created_at::text
         FROM bi_query_history
        WHERE ($1::text IS NULL OR username = $1)
        ORDER BY id DESC LIMIT $2`,
      [actor ?? null, lim],
    );
  }

  async listSaved(): Promise<unknown[]> {
    return this.pg.query(
      `SELECT id, name, owner, ast, share_token, created_at::text, updated_at::text
         FROM bi_query ORDER BY updated_at DESC`,
    );
  }

  async getSaved(id: string): Promise<any> {
    const row = await this.pg.queryOne<any>(
      `SELECT id, name, owner, ast, share_token, created_at::text, updated_at::text
         FROM bi_query WHERE id = $1`,
      [id],
    );
    if (!row) throw new BizError('保存的查询不存在');
    return row;
  }

  async saveQuery(input: Record<string, any>, actor: string): Promise<any> {
    const name = String(input?.name || '').trim() || '未命名查询';
    const ast = input?.ast;
    if (!ast || typeof ast !== 'object') throw new BizError('缺少查询 AST');
    const id = String(input?.id || '').trim() || randomUUID();
    const existing = await this.pg.queryOne('SELECT 1 FROM bi_query WHERE id = $1', [id]);
    if (existing) {
      await this.pg.query(
        'UPDATE bi_query SET name=$2, ast=$3::jsonb, updated_at=now() WHERE id=$1',
        [id, name, JSON.stringify(ast)],
      );
    } else {
      await this.pg.query(
        'INSERT INTO bi_query (id, name, owner, ast) VALUES ($1,$2,$3,$4::jsonb)',
        [id, name, actor, JSON.stringify(ast)],
      );
    }
    await this.audit.record({
      username: actor,
      action: existing ? 'query.update' : 'query.create',
      objectType: 'query',
      objectId: id,
      detail: { name },
    });
    return this.getSaved(id);
  }

  async removeSaved(id: string, actor: string): Promise<{ ok: true }> {
    await this.getSaved(id);
    await this.pg.query('DELETE FROM bi_query WHERE id = $1', [id]);
    await this.audit.record({
      username: actor,
      action: 'query.delete',
      objectType: 'query',
      objectId: id,
    });
    return { ok: true };
  }

  async shareSaved(id: string, actor: string): Promise<{ token: string }> {
    await this.getSaved(id);
    const token = randomBytes(24).toString('hex');
    await this.pg.query('UPDATE bi_query SET share_token=$2, updated_at=now() WHERE id=$1', [id, token]);
    await this.audit.record({
      username: actor,
      action: 'query.share',
      objectType: 'query',
      objectId: id,
      detail: { token },
    });
    return { token };
  }

  async getShared(token: string): Promise<any> {
    const row = await this.pg.queryOne<any>(
      `SELECT id, name, owner, ast, created_at::text FROM bi_query WHERE share_token = $1`,
      [token],
    );
    if (!row) throw new BizError('分享链接无效或已失效');
    return row;
  }

  async runShared(token: string, ctx: BiQueryContext): Promise<BiQueryResult> {
    const shared = await this.getShared(token);
    return this.run(shared.ast as BiQuery, ctx, shared.id);
  }

  // ---- SQL 片段 ------------------------------------------------------------

  async listSnippets(): Promise<unknown[]> {
    return this.pg.query('SELECT id, name, content, folder, owner FROM bi_snippet ORDER BY folder, name');
  }

  async saveSnippet(input: Record<string, any>, actor: string): Promise<any> {
    const id = String(input?.id || '').trim() || randomUUID();
    const name = String(input?.name || '').trim();
    const content = String(input?.content || '');
    if (!name) throw new BizError('请填写片段名称');
    const existing = await this.pg.queryOne('SELECT 1 FROM bi_snippet WHERE id = $1', [id]);
    if (existing) {
      await this.pg.query(
        'UPDATE bi_snippet SET name=$2, content=$3, folder=$4 WHERE id=$1',
        [id, name, content, String(input?.folder || '/')],
      );
    } else {
      await this.pg.query(
        'INSERT INTO bi_snippet (id, name, content, folder, owner) VALUES ($1,$2,$3,$4,$5)',
        [id, name, content, String(input?.folder || '/'), actor],
      );
    }
    await this.audit.record({
      username: actor,
      action: existing ? 'snippet.update' : 'snippet.create',
      objectType: 'snippet',
      objectId: id,
      detail: { name },
    });
    return this.pg.queryOne('SELECT id, name, content, folder, owner FROM bi_snippet WHERE id = $1', [id]);
  }

  async removeSnippet(id: string, actor: string): Promise<{ ok: true }> {
    await this.pg.query('DELETE FROM bi_snippet WHERE id = $1', [id]);
    await this.audit.record({
      username: actor,
      action: 'snippet.delete',
      objectType: 'snippet',
      objectId: id,
    });
    return { ok: true };
  }

  // ---- 结果落盘 ------------------------------------------------------------

  private resultsDir(): string {
    const root = this.config.get<string>('PROJECT_ROOT') || path.resolve(process.cwd(), '..');
    return path.join(root, 'apps', 'api', 'runtime', 'bi-results');
  }

  private persistResult(ast: BiQuery | { sql: string }, ctx: BiQueryContext, result: BiQueryResult, queryId?: string): void {
    try {
      const dir = this.resultsDir();
      fs.mkdirSync(dir, { recursive: true });
      const ref = randomUUID();
      const file = path.join(dir, ref + '.jsonl');
      const meta = {
        ref,
        queryId: queryId ?? null,
        actor: ctx.actor,
        columns: result.columns,
        total: result.total,
        elapsedMs: result.elapsedMs,
        createdAt: new Date().toISOString(),
      };
      const lines = [JSON.stringify({ meta }), ...result.rows.map((r) => JSON.stringify(r))];
      fs.writeFileSync(file, lines.join('\n') + '\n', 'utf8');
      const hash = createHash('sha256')
        .update(JSON.stringify({ ast, user: ctx.user, scope: ctx.scope ? [...ctx.scope] : null }))
        .digest('hex');
      void this.pg
        .query(
          `INSERT INTO bi_cache (query_hash, result_ref, expires_at)
           VALUES ($1,$2, now() + interval '1 hour')
           ON CONFLICT (query_hash) DO UPDATE SET result_ref=excluded.result_ref, expires_at=excluded.expires_at`,
          [hash, file],
        )
        .catch((e) => this.logger.warn('BI 结果引用写入失败（已忽略）：' + (e as Error).message));
    } catch (e) {
      this.logger.warn('BI 结果落盘失败（已忽略）：' + (e as Error).message);
    }
  }
}
