/** BI 图表配置契约：ChartRenderer 与图表编辑器共用。 */
import type { BiAgg } from './query.js';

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

/** 透视表：行维度 + 列维度 + 值字段，聚合在前端完成（不额外访问数据库）。 */
export interface BiPivotConfig {
  rowFields: string[];
  colField?: string;
  valueField: string;
  agg?: BiAgg;
}

/** 组合图系列：柱/线混排，可指定右 Y 轴。 */
export interface BiComboSeries {
  field: string;
  type: 'bar' | 'line';
  yAxisIndex?: 0 | 1;
}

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
  pivot?: BiPivotConfig;
  combo?: { series: BiComboSeries[] };
  axis?: { xLabel?: string; yLabel?: string; stack?: boolean; smooth?: boolean; dataZoom?: boolean };
}

export type BiChartCategory = 'echarts' | 'table' | 'pivot' | 'number';

export interface BiChartTypeMeta {
  type: BiChartType;
  label: string;
  group: '基础' | '进阶' | '表格与指标';
  category: BiChartCategory;
  minYFields: number;
  hint?: string;
}

/**
 * 图表注册表元数据（前后端唯一事实源）：前端据此渲染类型选择器与默认配置，
 * 后端据此校验写入的 config.type，避免两边类型列表漂移。
 */
export const BI_CHART_TYPE_META: BiChartTypeMeta[] = [
  { type: 'line', label: '折线图', group: '基础', category: 'echarts', minYFields: 1 },
  { type: 'bar', label: '柱状图', group: '基础', category: 'echarts', minYFields: 1 },
  { type: 'area', label: '面积图', group: '基础', category: 'echarts', minYFields: 1 },
  { type: 'pie', label: '饼图', group: '基础', category: 'echarts', minYFields: 1 },
  { type: 'donut', label: '环形图', group: '基础', category: 'echarts', minYFields: 1 },
  { type: 'scatter', label: '散点图', group: '基础', category: 'echarts', minYFields: 1 },
  { type: 'bubble', label: '气泡图', group: '进阶', category: 'echarts', minYFields: 2, hint: '第二个 Y 字段作为气泡大小' },
  { type: 'heatmap', label: '热力图', group: '进阶', category: 'echarts', minYFields: 1, hint: '系列字段作为纵轴' },
  { type: 'boxplot', label: '箱线图', group: '进阶', category: 'echarts', minYFields: 1 },
  { type: 'funnel', label: '漏斗图', group: '基础', category: 'echarts', minYFields: 1 },
  { type: 'gauge', label: '仪表盘', group: '进阶', category: 'echarts', minYFields: 1, hint: 'options.max 可设量程' },
  { type: 'progress', label: '进度条', group: '进阶', category: 'echarts', minYFields: 1 },
  { type: 'waterfall', label: '瀑布图', group: '进阶', category: 'echarts', minYFields: 1 },
  { type: 'sankey', label: '桑基图', group: '进阶', category: 'echarts', minYFields: 1, hint: '系列字段作为目标节点' },
  { type: 'treemap', label: '矩形树图', group: '进阶', category: 'echarts', minYFields: 1 },
  { type: 'map', label: '地图/地理散点', group: '进阶', category: 'echarts', minYFields: 1, hint: 'options.geoJson 可注册 GeoJSON；否则按经纬度散点渲染' },
  { type: 'combo', label: '组合图（双轴）', group: '进阶', category: 'echarts', minYFields: 1, hint: 'config.combo.series 配置柱/线与 Y 轴' },
  { type: 'table', label: '明细表', group: '表格与指标', category: 'table', minYFields: 0 },
  { type: 'pivot', label: '透视表', group: '表格与指标', category: 'pivot', minYFields: 0, hint: 'config.pivot 配置行/列/值字段' },
  { type: 'number', label: '指标卡', group: '表格与指标', category: 'number', minYFields: 1, hint: '取第一个 Y 字段的最后一行' },
];

export const BI_CHART_TYPES: BiChartType[] = BI_CHART_TYPE_META.map((m) => m.type);

export interface BiChart {
  id: string;
  name: string;
  queryId: string;
  config: BiChartConfig;
  owner: string;
  createdAt: string;
  updatedAt: string;
}
