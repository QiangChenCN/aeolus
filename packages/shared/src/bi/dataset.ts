import type { BiAgg } from './query.js';

/** BI 数据集语义层契约：字段、指标与关联关系的元数据。 */

export type BiFieldKind = 'dimension' | 'metric' | 'time';
export type BiDataSourceType = 'postgresql' | 'mysql' | 'clickhouse' | 'api' | 'csv' | 'json';

export interface BiFieldMeta {
  name: string;
  label: string;
  kind: BiFieldKind;
  dataType: string;
  agg?: BiAgg;
  expr?: string;
  format?: string;
  sensitive?: boolean;
  group?: string;
}

export interface BiDatasetMeta {
  id: string;
  datasourceId: string;
  name: string;
  sourceRef: string;
  fields: BiFieldMeta[];
  relations?: { field: string; toDataset: string; toField: string; type: '1:1' | '1:N' | 'N:N' }[];
  yaml?: string;
}
