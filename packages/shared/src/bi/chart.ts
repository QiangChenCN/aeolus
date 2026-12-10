/** BI 图表配置契约：ChartRenderer 与图表编辑器共用。 */

export type BiChartType =
  | 'line'
  | 'bar'
  | 'area'
  | 'pie'
  | 'donut'
  | 'scatter'
  | 'bubble'
  | 'heatmap'
  | 'boxplot'
  | 'funnel'
  | 'gauge'
  | 'progress'
  | 'waterfall'
  | 'sankey'
  | 'treemap'
  | 'map'
  | 'table'
  | 'pivot'
  | 'number'
  | 'combo';

export interface BiChartConfig {
  type: BiChartType;
  xField?: string;
  yFields: string[];
  seriesField?: string;
  title?: string;
  legend?: boolean;
  tooltip?: boolean;
  color?: string[];
  thresholds?: { field: string; value: number; color: string }[];
  format?: Record<string, string>;
  options?: Record<string, unknown>;
}

export interface BiChart {
  id: string;
  name: string;
  queryId: string;
  config: BiChartConfig;
  owner: string;
  createdAt: string;
  updatedAt: string;
}
