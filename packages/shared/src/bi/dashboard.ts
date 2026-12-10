import type { BiFilterOp } from './query.js';

/** BI 仪表盘配置契约：筛选器、组件与布局的持久化结构。 */

export type BiDashboardFilterControl = 'select' | 'multi' | 'date' | 'number' | 'text';

export interface BiDashboardFilter {
  id: string;
  name: string;
  field: string;
  op: BiFilterOp;
  control?: BiDashboardFilterControl;
  defaultValue?: unknown;
  options?: { label: string; value: unknown }[];
  appliesTo: string[];
}

export interface BiDashboardItem {
  id: string;
  type: 'chart' | 'table' | 'text' | 'filter' | 'action';
  chartId?: string;
  queryId?: string;
  filterId?: string;
  linkField?: string;
  drillQueryId?: string;
  title?: string;
  content?: string;
  style?: Record<string, unknown>;
  layout: { x: number; y: number; w: number; h: number };
}

export interface BiDashboardConfig {
  id: string;
  name: string;
  items: BiDashboardItem[];
  filters: BiDashboardFilter[];
  layoutMode: 'grid' | 'free';
  theme?: string;
  description?: string;
  interactions?: { linkage?: boolean; drilldown?: boolean };
  version: number;
}

export interface BiDashboard {
  id: string;
  name: string;
  config: BiDashboardConfig;
  version: number;
  published: boolean;
  owner: string;
  createdAt: string;
  updatedAt: string;
}

export interface BiDashboardVersion {
  id: number;
  dashboardId: string;
  version: number;
  config: BiDashboardConfig;
  createdBy: string;
  createdAt: string;
}
