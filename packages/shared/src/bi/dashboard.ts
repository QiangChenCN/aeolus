import type { BiFilterOp } from './query.js';

/** BI 仪表盘配置契约：筛选器、组件与布局的持久化结构。 */

export interface BiDashboardFilter {
  id: string;
  name: string;
  field: string;
  op: BiFilterOp;
  defaultValue?: unknown;
  appliesTo: string[];
}

export interface BiDashboardItem {
  id: string;
  type: 'chart' | 'table' | 'text' | 'filter' | 'action';
  chartId?: string;
  queryId?: string;
  title?: string;
  content?: string;
  layout: { x: number; y: number; w: number; h: number };
}

export interface BiDashboardConfig {
  id: string;
  name: string;
  items: BiDashboardItem[];
  filters: BiDashboardFilter[];
  layoutMode: 'grid' | 'free';
  theme?: string;
  version: number;
}
