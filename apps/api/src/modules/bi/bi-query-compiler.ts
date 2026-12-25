import { ForbiddenException } from '@nestjs/common';
import type { BiDatasetMeta, BiFieldMeta, BiFilter, BiQuery } from '@aeolus/shared';
import { BizError } from '../../common/biz.error.js';
import { resolveRlsValues, type BiRlsRule } from './bi-rls.js';

export interface BiCompileContext {
  scope: Set<string> | null;
  user: string;
  role: string;
  canSeeSensitive: boolean;
}

export interface BiColumnDef {
  name: string;
  label: string;
  type: string;
}

export interface CompiledQuery {
  sql: string;
  countSql: string;
  params: unknown[];
  countParams: unknown[];
  columns: BiColumnDef[];
  limit: number;
  offset: number;
}

const IDENT = /^[A-Za-z_][A-Za-z0-9_]*$/;
const GRANS = new Set(['minute', 'hour', 'day', 'week', 'month', 'quarter', 'year']);
const AGGS = new Set(['sum', 'avg', 'count', 'count_distinct', 'min', 'max', 'median']);
const OPS = new Set(['eq', 'ne', 'gt', 'gte', 'lt', 'lte', 'in', 'not_in', 'like', 'is_null', 'not_null', 'between']);

function quoteIdent(name: string): string {
  if (!IDENT.test(name)) throw new BizError('非法标识符：' + name);
  return `"${name}"`;
}

/** 指标别名/排序列允许中文等可读名称，但仍禁止引号与控制字符。 */
function quoteAlias(name: string): string {
  const s = String(name || '');
  if (!s || /[\u0000-\u001f"]/.test(s)) throw new BizError('非法结果列名：' + name);
  return `"${s}"`;
}

/**
 * 字段表达式白名单：只允许「列名」或「列名->'json键' / 列名->>'json键'」。
 * 语义层 expr 由编辑者维护，但仍不允许任意 SQL 片段进入编译结果。
 */
function fieldSql(field: BiFieldMeta): string {
  const expr = String(field.expr || '').trim();
  if (!expr) return quoteIdent(field.name);
  const m = expr.match(/^([A-Za-z_][A-Za-z0-9_]*)(::jsonb)?(?:\s*(->>|->)\s*'([A-Za-z0-9_]+)')?$/);
  if (!m) throw new BizError(`字段 ${field.name} 的表达式不合法（仅支持列名与 JSON 键提取）`);
  const base = quoteIdent(m[1]);
  // 业务表把原始 JSON 存成 TEXT；统一补 ::jsonb 才能用 ->>，对 jsonb 列也无害
  return m[3] ? `${base}${m[2] || '::jsonb'} ${m[3]} '${m[4]}'` : base;
}

/** 数值聚合前的安全转换：兼容布尔文本、中文是否、普通数字；无法转换的记 NULL。 */
function numericExpr(ref: string): string {
  // 必须包括号：否则 `col->>'key'::numeric` 会把 ::numeric 绑到键名字符串上
  const v = `(${ref})`;
  return (
    `CASE WHEN ${v} IN ('true','1','是') THEN 1 ` +
    `WHEN ${v} IN ('false','0','否') THEN 0 ` +
    `WHEN ${v} ~ '^-?[0-9]+(\\.[0-9]+)?$' THEN ${v}::numeric ELSE NULL END`
  );
}

function aggSql(agg: string, ref: string): string {
  if (agg === 'count_distinct') return `count(DISTINCT ${ref})`;
  if (agg === 'count') return `count(${ref})`;
  const numeric = numericExpr(ref);
  if (agg === 'median') return `percentile_cont(0.5) WITHIN GROUP (ORDER BY ${numeric})`;
  return `${agg}(${numeric})`;
}

function sourceSql(sourceRef: string): string {
  const parts = String(sourceRef || '').split('.');
  if (parts.length > 2 || parts.some((p) => !IDENT.test(p))) {
    throw new BizError('非法来源表/视图名（只允许 identifier 或 schema.identifier）');
  }
  return parts.map(quoteIdent).join('.');
}

/**
 * BiQuery AST → 参数化 SQL。所有字段、聚合、排序、时间粒度都来自白名单；
 * 值一律走 $n 占位符；数据权限（x-scope）与 BI RLS 在编译阶段强制注入。
 */
export function compileQuery(
  ast: BiQuery,
  dataset: BiDatasetMeta,
  rules: BiRlsRule[],
  ctx: BiCompileContext,
): CompiledQuery {
  if (!ast || typeof ast !== 'object') throw new BizError('查询 AST 不能为空');
  if (!ast.datasetId) throw new BizError('查询 AST 缺少 datasetId');
  const dimensions = Array.isArray(ast.dimensions) ? ast.dimensions : [];
  const metrics = Array.isArray(ast.metrics) ? ast.metrics : [];
  const filters = Array.isArray(ast.filters) ? ast.filters : [];
  const sorts = Array.isArray(ast.sort) ? ast.sort : [];

  const fields = new Map<string, BiFieldMeta>();
  for (const f of dataset.fields || []) fields.set(f.name, f);

  const assertField = (name: string): BiFieldMeta => {
    const f = fields.get(String(name || ''));
    if (!f) throw new BizError(`数据集未定义字段：${name}`);
    if (f.sensitive && !ctx.canSeeSensitive) {
      throw new ForbiddenException(`字段 ${name} 为敏感字段，当前账号无权查询`);
    }
    // 表达式引用的基础列也必须属于数据集白名单，避免绕过字段白名单查原始表
    const base = String(f.expr || '').trim().match(/^([A-Za-z_][A-Za-z0-9_]*)/)?.[1];
    if (base && base !== f.name && !fields.has(base)) {
      throw new BizError(`字段 ${f.name} 的表达式引用了数据集未定义的列：${base}`);
    }
    return f;
  };

  if (!dimensions.length && !metrics.length) {
    throw new BizError('请至少选择一个维度或指标');
  }

  const params: unknown[] = [];
  const push = (v: unknown): string => {
    params.push(v);
    return `$${params.length}`;
  };

  // ---- SELECT -------------------------------------------------------------
  const selects: string[] = [];
  const columns: BiColumnDef[] = [];
  const groupExprs: string[] = [];
  const time = ast.time;
  const timeField = time?.field;
  let bucketExpr: string | null = null;
  if (time && timeField) {
    const tf = assertField(timeField);
    if (!GRANS.has(time.granularity)) throw new BizError('不支持的时间粒度：' + time.granularity);
    bucketExpr = `date_trunc('${time.granularity}', ${fieldSql(tf)}::timestamp)`;
  }

  for (const dim of dimensions) {
    const f = assertField(dim);
    const expr = bucketExpr && dim === timeField ? bucketExpr : fieldSql(f);
    selects.push(`${expr} AS ${quoteIdent(f.name)}`);
    groupExprs.push(expr);
    columns.push({ name: f.name, label: f.label || f.name, type: f.dataType });
  }
  for (const m of metrics) {
    const f = assertField(m.field);
    if (!AGGS.has(m.agg)) throw new BizError('不支持的聚合：' + m.agg);
    const alias = String(m.alias || `${m.agg}_${m.field}`);
    selects.push(`${aggSql(m.agg, fieldSql(f))} AS ${quoteAlias(alias)}`);
    columns.push({ name: alias, label: f.label || alias, type: 'number' });
  }
  if (bucketExpr && timeField && !(dimensions as string[]).includes(timeField)) {
    const tf = assertField(timeField);
    selects.push(`${bucketExpr} AS ${quoteIdent(tf.name)}`);
    groupExprs.push(bucketExpr);
    columns.push({ name: tf.name, label: tf.label || tf.name, type: 'timestamp' });
  }

  // ---- WHERE --------------------------------------------------------------
  const where: string[] = [];
  const addFilter = (f: BiFilter): void => {
    const field = assertField(f.field);
    if (!OPS.has(f.op)) throw new BizError('不支持的过滤操作符：' + f.op);
    const ref = fieldSql(field);
    switch (f.op) {
      case 'is_null':
        where.push(`${ref} IS NULL`);
        break;
      case 'not_null':
        where.push(`${ref} IS NOT NULL`);
        break;
      case 'in':
      case 'not_in': {
        const values = Array.isArray(f.value) ? f.value : [f.value];
        const p = push(values);
        where.push(f.op === 'in' ? `${ref}::text = ANY(${p}::text[])` : `NOT (${ref}::text = ANY(${p}::text[]))`);
        break;
      }
      case 'between':
        where.push(`${ref} BETWEEN ${push(f.value)} AND ${push(f.value2)}`);
        break;
      default:
        where.push(`${ref} ${f.op.toUpperCase()} ${push(f.value)}`);
    }
  };
  for (const f of filters) addFilter(f);

  if (time?.field) {
    assertField(time.field);
    if (time.from) where.push(`${fieldSql(fields.get(time.field)!)}::timestamp >= ${push(time.from)}::timestamp`);
    if (time.to) where.push(`${fieldSql(fields.get(time.field)!)}::timestamp <= ${push(time.to)}::timestamp`);
  }

  // x-scope：与 DataPermService 同口径（null=不受限），无站点字段时 fail-closed
  if (ctx.scope !== null) {
    const teamField = (dataset.fields || []).find((f) =>
      ['team_id', 'teamId', '站点id'].includes(f.name),
    );
    if (!teamField || (teamField.sensitive && !ctx.canSeeSensitive)) {
      throw new ForbiddenException('当前账号受站点数据权限限制，但数据集未配置可用的站点字段');
    }
    const p = push([...ctx.scope]);
    where.push(`(${quoteIdent(teamField.name)}::text = '' OR ${quoteIdent(teamField.name)}::text = ANY(${p}::text[]))`);
  }

  // RLS：值先由 TS 侧解析，再参数化下推；规则字段也必须在数据集白名单内
  for (const rule of rules || []) {
    if (!rule.enabled) continue;
    const field = assertField(rule.field);
    const values = resolveRlsValues(rule.value_expr, ctx.user, ctx.role);
    if (values === null) continue;
    const ref = `${fieldSql(field)}::text`;
    if (rule.op === 'is_null') where.push(`${fieldSql(field)} IS NULL`);
    else if (rule.op === 'not_null') where.push(`${fieldSql(field)} IS NOT NULL`);
    else if (rule.op === 'between') where.push(`${ref} = ANY(${push(values)}::text[])`);
    else if (rule.op === 'in' || rule.op === 'eq') where.push(`${ref} = ANY(${push(values)}::text[])`);
    else if (rule.op === 'not_in' || rule.op === 'ne') where.push(`NOT (${ref} = ANY(${push(values)}::text[]))`);
    else where.push(`${ref} ${rule.op.toUpperCase()} ${push(values[0])}`);
  }

  const whereSql = where.length ? ' WHERE ' + where.join(' AND ') : '';
  const fromSql = sourceSql(dataset.sourceRef);

  // ---- ORDER / LIMIT ------------------------------------------------------
  const selected = new Set(columns.map((c) => c.name));
  const order: string[] = [];
  for (const s of sorts) {
    if (!selected.has(String(s.field))) throw new BizError('排序字段必须在查询结果中：' + s.field);
    if (!['asc', 'desc'].includes(s.direction)) throw new BizError('排序方向只能是 asc / desc');
    order.push(`${quoteAlias(s.field)} ${s.direction.toUpperCase()}`);
  }
  const limit = Math.min(Math.max(Number(ast.limit) || 1000, 1), 10000);
  const offset = Math.max(Math.floor(Number(ast.offset) || 0), 0);

  let sql = `SELECT ${ast.distinct ? 'DISTINCT ' : ''}${selects.join(', ')} FROM ${fromSql}${whereSql}`;
  if (metrics.length && groupExprs.length) sql += ' GROUP BY ' + groupExprs.join(', ');
  if (order.length) sql += ' ORDER BY ' + order.join(', ');
  sql += ` LIMIT ${push(limit)} OFFSET ${push(offset)}`;

  return {
    sql,
    countSql: `SELECT count(*)::int AS total FROM ${fromSql}${whereSql}`,
    params,
    countParams: params.slice(0, params.length - 2),
    columns,
    limit,
    offset,
  };
}
