import { Injectable } from '@nestjs/common';
import { randomUUID } from 'node:crypto';
import type { BiFilterOp } from '@aeolus/shared';
import { BizError } from '../../common/biz.error.js';
import { PgService } from '../pg/pg.service.js';
import { BiAuditService } from './governance/bi-audit.service.js';
import { BiQueryCacheService } from './query/bi-query-cache.service.js';

export interface BiRlsRule {
  id: string;
  dataset_id: string;
  field: string;
  op: BiFilterOp;
  value_expr: string;
  enabled: boolean;
}

const OPS: BiFilterOp[] = [
  'eq', 'ne', 'gt', 'gte', 'lt', 'lte', 'in', 'not_in', 'like', 'is_null', 'not_null', 'between',
];

/**
 * BI 行级安全规则：规则本身存库，但 value_expr 绝不进入 SQL 文本。
 *
 * 支持的表达式只允许四类字面量/占位符，任何求值都发生在 TS 侧，参数化后下推 PG：
 *   *            → 不加限制
 *   @user/@role  → 当前会话用户名/角色
 *   ["a","b"]    → JSON 数组
 *   a,b,c        → 逗号分隔字面量
 * 单个普通字符串按单值处理。这样避免把数据库里的表达式字符串拼进 SQL。
 */
export function resolveRlsValues(expr: string, user: string, role: string): string[] | null {
  const s = String(expr ?? '').trim();
  if (!s || s === '*') return null;
  if (s === '@user') return [user];
  if (s === '@role') return [role];
  if (s.startsWith('[')) {
    try {
      const parsed = JSON.parse(s);
      if (Array.isArray(parsed)) return parsed.map((v) => String(v));
    } catch {
      throw new BizError('RLS value_expr 的 JSON 数组格式错误');
    }
  }
  return s.split(',').map((v) => v.trim()).filter(Boolean);
}

@Injectable()
export class BiRlsService {
  constructor(
    private readonly pg: PgService,
    private readonly audit: BiAuditService,
    private readonly cache: BiQueryCacheService,
  ) {}

  async rulesFor(datasetId: string): Promise<BiRlsRule[]> {
    return this.pg.query<BiRlsRule>(
      `SELECT id, dataset_id, field, op, value_expr, enabled
         FROM bi_rls_rule WHERE dataset_id = $1 AND enabled = true ORDER BY id`,
      [datasetId],
    );
  }

  async list(datasetId?: string): Promise<BiRlsRule[]> {
    if (datasetId) return this.rulesFor(datasetId);
    return this.pg.query<BiRlsRule>(
      `SELECT id, dataset_id, field, op, value_expr, enabled FROM bi_rls_rule ORDER BY dataset_id, id`,
    );
  }

  async create(input: Record<string, any>, actor: string): Promise<BiRlsRule> {
    const datasetId = String(input?.dataset_id || input?.datasetId || '').trim();
    const field = String(input?.field || '').trim();
    const op = String(input?.op || 'eq') as BiFilterOp;
    const valueExpr = String(input?.value_expr ?? input?.valueExpr ?? '').trim();
    if (!datasetId || !field || !valueExpr) {
      throw new BizError('RLS 规则需要 datasetId、field 与 value_expr');
    }
    if (!OPS.includes(op)) throw new BizError('不支持的 RLS 操作符：' + op);
    if (!/^[A-Za-z_][A-Za-z0-9_]*$/.test(field)) throw new BizError('RLS 字段名不合法');
    const id = randomUUID();
    await this.pg.query(
      `INSERT INTO bi_rls_rule (id, dataset_id, field, op, value_expr, enabled) VALUES ($1,$2,$3,$4,$5,$6)`,
      [id, datasetId, field, op, valueExpr, input?.enabled !== false],
    );
    await this.cache.invalidateDataset(datasetId);
    await this.audit.record({
      username: actor,
      action: 'rls.create',
      objectType: 'dataset',
      objectId: datasetId,
      detail: { id, field, op, valueExpr },
    });
    return this.pg.queryOne<BiRlsRule>(
      'SELECT id, dataset_id, field, op, value_expr, enabled FROM bi_rls_rule WHERE id = $1',
      [id],
    ) as Promise<BiRlsRule>;
  }

  async remove(id: string, actor: string): Promise<{ ok: true }> {
    const rule = await this.pg.queryOne<BiRlsRule>(
      'SELECT id, dataset_id FROM bi_rls_rule WHERE id = $1',
      [id],
    );
    if (!rule) throw new BizError('RLS 规则不存在');
    await this.pg.query('DELETE FROM bi_rls_rule WHERE id = $1', [id]);
    await this.cache.invalidateDataset(rule.dataset_id);
    await this.audit.record({
      username: actor,
      action: 'rls.delete',
      objectType: 'dataset',
      objectId: rule.dataset_id,
      detail: { id },
    });
    return { ok: true };
  }
}
