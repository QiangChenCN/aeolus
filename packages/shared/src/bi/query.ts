/** BI 查询 AST：前端只能提交该契约，禁止直接提交原始 SQL。 */

export type BiAgg = 'sum' | 'avg' | 'count' | 'count_distinct' | 'min' | 'max' | 'median';

export type BiFilterOp =
  | 'eq'
  | 'ne'
  | 'gt'
  | 'gte'
  | 'lt'
  | 'lte'
  | 'in'
  | 'not_in'
  | 'like'
  | 'is_null'
  | 'not_null'
  | 'between';

export interface BiFilter {
  field: string;
  op: BiFilterOp;
  value?: unknown;
  value2?: unknown;
}

export interface BiMetric {
  field: string;
  agg: BiAgg;
  alias?: string;
}

export interface BiTimeWindow {
  field: string;
  granularity: 'minute' | 'hour' | 'day' | 'week' | 'month' | 'quarter' | 'year';
  from?: string;
  to?: string;
}

export interface BiSort {
  field: string;
  direction: 'asc' | 'desc';
}

export interface BiQuery {
  datasetId: string;
  dimensions: string[];
  metrics: BiMetric[];
  filters: BiFilter[];
  time?: BiTimeWindow;
  sort: BiSort[];
  /** 默认 1000，后端硬上限 10000。 */
  limit: number;
  offset: number;
  distinct?: boolean;
}

export interface BiQueryResult {
  columns: { name: string; label: string; type: string }[];
  rows: Record<string, unknown>[];
  total: number;
  truncated: boolean;
  elapsedMs: number;
  cacheHit: boolean;
}
