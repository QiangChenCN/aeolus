/**
 * BI Phase 3 图表注册表：type → 渲染元数据 + ECharts option 构建函数。
 * 类型清单来自 @aeolus/shared 的 BI_CHART_TYPE_META，后端按同一份元数据校验。
 * 表格 / 透视表 / 指标卡不用 ECharts，由 ChartRenderer 单独渲染。
 */
import * as echarts from 'echarts/core';
import {
  BarChart, BoxplotChart, FunnelChart, GaugeChart, HeatmapChart,
  LineChart, MapChart, PieChart, SankeyChart, ScatterChart, TreemapChart,
} from 'echarts/charts';
import {
  DataZoomComponent, GeoComponent, GridComponent, LegendComponent,
  TitleComponent, TooltipComponent, VisualMapComponent,
} from 'echarts/components';
import { CanvasRenderer } from 'echarts/renderers';
import { BI_CHART_TYPE_META } from '@aeolus/shared';
import { biApi } from './api.js';

echarts.use([
  BarChart, BoxplotChart, FunnelChart, GaugeChart, HeatmapChart,
  LineChart, MapChart, PieChart, SankeyChart, ScatterChart, TreemapChart,
  DataZoomComponent, GeoComponent, GridComponent, LegendComponent,
  TitleComponent, TooltipComponent, VisualMapComponent, CanvasRenderer,
]);
export { echarts };

/** 可变副本：插件启用后由 registerPluginCharts 注入贡献类型，内置类型始终保留。 */
const BASE_TYPES = [...BI_CHART_TYPE_META];
const pluginBuilders = new Map();
export const CHART_TYPES = [...BASE_TYPES];
export const CHART_GROUPS = ['基础', '进阶', '表格与指标', '插件'];

/** 声明式插件图表注册：只接受 JSON option 模板，不执行插件 JS（沙箱边界）。 */
export function registerPluginCharts(plugins = []) {
  pluginBuilders.clear();
  const extra = [];
  for (const plugin of plugins) {
    if (plugin.enabled === false) continue;
    for (const t of plugin.manifest?.chartTypes || []) {
      if (!t?.type || pluginBuilders.has(t.type)) continue;
      pluginBuilders.set(t.type, t.builder || {});
      extra.push({
        type: t.type,
        label: t.label || t.type,
        group: t.group === '基础' || t.group === '进阶' ? t.group : '插件',
        category: 'echarts',
        minYFields: 0,
        hint: `由插件 ${plugin.name || plugin.id} 提供`,
      });
    }
  }
  CHART_TYPES.splice(0, CHART_TYPES.length, ...BASE_TYPES, ...extra);
}

let pluginChartsPromise = null;
/** 工作台进入时拉一次已启用插件；失败不影响内置图表。 */
export function ensurePluginCharts() {
  if (!pluginChartsPromise) {
    pluginChartsPromise = Promise.resolve()
      .then(() => biApi.listPlugins())
      .then((rows) => registerPluginCharts(Array.isArray(rows) ? rows : []))
      .catch(() => {});
  }
  return pluginChartsPromise;
}

/** 插件配置变更后强制重新拉取。 */
export function reloadPluginCharts() {
  pluginChartsPromise = null;
  return ensurePluginCharts();
}


const PALETTE = [
  '#5470c6', '#91cc75', '#fac858', '#ee6666', '#73c0de',
  '#3ba272', '#fc8452', '#9a60b4', '#ea7ccc', '#48b0a4',
];

export function chartMeta(type) {
  return CHART_TYPES.find((m) => m.type === type) || CHART_TYPES[0];
}

export function isEchartsType(type) {
  return chartMeta(type).category === 'echarts';
}

function n(value) {
  const v = Number(value);
  return Number.isFinite(v) ? v : 0;
}

function labelOf(columns, field) {
  return columns.find((c) => c.name === field)?.label || field || '值';
}

function guessDimension(columns, yFields = []) {
  return columns.find((c) => !yFields.includes(c.name) && /char|text|date|time|bool/i.test(String(c.type)))?.name
    || columns.find((c) => !yFields.includes(c.name))?.name
    || columns[0]?.name
    || '';
}

function guessMetric(columns, xField) {
  return columns.find((c) => c.name !== xField && /int|float|numeric|decimal|double|bigint|real/i.test(String(c.type)))?.name
    || columns.find((c) => c.name !== xField)?.name
    || columns[0]?.name
    || '';
}

/** 新建图表时按结果列猜一套可用配置，用户可再改。 */
export function defaultChartConfig(type, columns = []) {
  const metric = guessMetric(columns);
  const dimension = guessDimension(columns, metric ? [metric] : []);
  return {
    type,
    xField: dimension,
    yFields: metric ? [metric] : [],
    seriesField: '',
    legend: true,
    tooltip: true,
    color: [...PALETTE.slice(0, 6)],
    axis: { xLabel: '', yLabel: '', stack: false, smooth: false, dataZoom: false },
    pivot: { rowFields: dimension ? [dimension] : [], colField: '', valueField: metric, agg: 'sum' },
    combo: { series: metric ? [{ field: metric, type: 'bar', yAxisIndex: 0 }] : [] },
    options: {},
  };
}

export function formatValue(value, format) {
  if (value === null || value === undefined || value === '') return '—';
  const numValue = Number(value);
  if (!Number.isFinite(numValue)) return String(value);
  switch (format) {
    case 'int': return Math.round(numValue).toLocaleString('zh-CN');
    case 'percent': return `${(numValue * 100).toFixed(1)}%`;
    case 'currency': return `¥${numValue.toLocaleString('zh-CN', { maximumFractionDigits: 2 })}`;
    case 'thousands': return numValue.toLocaleString('zh-CN', { maximumFractionDigits: 2 });
    case 'date': {
      const d = new Date(value);
      return Number.isNaN(d.getTime()) ? String(value) : d.toLocaleString('zh-CN');
    }
    default: return String(numValue);
  }
}

export function thresholdColor(value, config, field) {
  const rules = (config.thresholds || []).filter((t) => !field || !t.field || t.field === field);
  const hit = rules.filter((t) => n(value) >= n(t.value)).sort((a, b) => n(b.value) - n(a.value))[0];
  return hit?.color;
}

const UNSAFE_KEYS = new Set(['__proto__', 'constructor', 'prototype']);

function mergeOption(base, extra) {
  if (!extra || typeof extra !== 'object' || Array.isArray(extra)) return base;
  for (const [key, value] of Object.entries(extra)) {
    if (UNSAFE_KEYS.has(key)) continue;
    if (value && typeof value === 'object' && !Array.isArray(value) && base[key] && typeof base[key] === 'object' && !Array.isArray(base[key])) {
      base[key] = mergeOption(base[key], value);
    } else {
      base[key] = value;
    }
  }
  return base;
}

/** 插件 builder 声明式占位符：只做数据替换，不执行插件 JS。 */
function resolvePluginValue(value, ctx) {
  if (Array.isArray(value)) return value.map((item) => resolvePluginValue(item, ctx));
  if (value && typeof value === 'object') {
    const out = {};
    for (const [key, item] of Object.entries(value)) {
      if (!UNSAFE_KEYS.has(key)) out[key] = resolvePluginValue(item, ctx);
    }
    return out;
  }
  if (typeof value !== 'string') return value;
  const exact = /^\$([a-zA-Z]\w*)$/.exec(value);
  if (exact) {
    const token = PLUGIN_TOKENS[exact[1]];
    return token ? token(ctx) : value;
  }
  return value.replace(/\{\{\s*([a-zA-Z]\w*)\s*\}\}/g, (raw, name) => {
    const token = PLUGIN_TOKENS[name];
    if (!token) return raw;
    const resolved = token(ctx);
    return resolved && typeof resolved === 'object' ? JSON.stringify(resolved) : String(resolved ?? '');
  });
}

const PLUGIN_TOKENS = {
  categories: (ctx) => categoriesOf(ctx.rows, ctx.xField),
  values: (ctx) => ctx.rows.map((r) => n(r?.[ctx.yField])),
  pairs: (ctx) => ctx.rows.map((r) => ({ name: String(r?.[ctx.xField] ?? ''), value: n(r?.[ctx.yField]) })),
  rows: (ctx) => ctx.rows,
  xField: (ctx) => ctx.xField,
  yField: (ctx) => ctx.yField,
  yFields: (ctx) => [...ctx.yFields],
  label: (ctx) => labelOf(ctx.columns, ctx.yField),
  max: (ctx) => Math.max(1, ...ctx.rows.map((r) => n(r?.[ctx.yField]))),
  color: () => [...PALETTE],
};

function baseOption(config, trigger = 'axis') {
  return {
    color: config.color?.length ? config.color : PALETTE,
    title: config.title ? { text: config.title, left: 'center', textStyle: { fontSize: 14 } } : undefined,
    animationDuration: 400,
    tooltip: config.tooltip === false
      ? { show: false }
      : { trigger, confine: true, valueFormatter: (v) => formatValue(v, config.format?.__default) },
    legend: config.legend === false ? { show: false } : { type: 'scroll', bottom: 0 },
    grid: { left: 16, right: 20, top: 32, bottom: config.legend === false ? 16 : 48, containLabel: true },
    textStyle: { fontFamily: 'inherit' },
  };
}

function categoriesOf(rows, field) {
  return rows.map((r) => (r?.[field] ?? '').toString?.() ?? String(r?.[field] ?? ''));
}

function barOrLineSeries(config, columns, rows, xField, yFields, kind) {
  const categories = categoriesOf(rows, xField);
  if (!config.seriesField) {
    return yFields.map((field, i) => ({
      name: labelOf(columns, field),
      type: kind,
      smooth: kind === 'line' && !!config.axis?.smooth,
      stack: config.axis?.stack ? 'total' : undefined,
      areaStyle: kind === 'area' ? { opacity: 0.25 } : undefined,
      data: rows.map((r) => n(r?.[field])),
      itemStyle: { color: (p) => thresholdColor(p.value, config, field) || undefined },
      tooltip: { valueFormatter: (v) => formatValue(v, config.format?.[field]) },
    }));
  }
  const groups = new Map();
  for (const row of rows) {
    const key = String(row?.[config.seriesField] ?? '其他');
    if (!groups.has(key)) groups.set(key, new Map());
    const bucket = groups.get(key);
    const idx = categories.indexOf(String(row?.[xField] ?? ''));
    bucket.set(idx, n(row?.[yFields[0]]));
  }
  return [...groups.entries()].map(([name, bucket]) => ({
    name,
    type: kind,
    smooth: kind === 'line' && !!config.axis?.smooth,
    stack: config.axis?.stack ? 'total' : undefined,
    areaStyle: kind === 'area' ? { opacity: 0.25 } : undefined,
    data: categories.map((_, i) => bucket.get(i) ?? 0),
  }));
}

function fiveNumber(values) {
  const sorted = values.map(n).sort((a, b) => a - b);
  if (!sorted.length) return [0, 0, 0, 0, 0];
  const q = (p) => sorted[Math.min(sorted.length - 1, Math.floor((sorted.length - 1) * p))];
  return [q(0), q(0.25), q(0.5), q(0.75), q(1)];
}

function mapData(rows, xField, yField, geoJson, secondField) {
  const data = rows.map((r) => ({ name: String(r?.[xField] ?? ''), value: n(r?.[yField]) }));
  if (geoJson) {
    let map = geoJson;
    if (typeof map === 'string') {
      try { map = JSON.parse(map); } catch { map = null; }
    }
    if (map) {
      if (!echarts.getMap('bi-custom-map')) echarts.registerMap('bi-custom-map', map);
      return { geo: { map: 'bi-custom-map', roam: true }, series: [{ type: 'map', map: 'bi-custom-map', data }] };
    }
  }
  const lngField = String(geoJson?.lngField || '');
  const latField = String(geoJson?.latField || '');
  return {
    geo: undefined,
    series: [{
      type: 'scatter',
      symbolSize: (v) => Math.max(6, Math.min(26, Math.sqrt(Math.abs(n(v[2] || 1))) * 3)),
      data: rows.map((r) => ({
        name: String(r?.[xField] ?? ''),
        value: [n(lngField ? r?.[lngField] : r?.[yField]), n(latField ? r?.[latField] : r?.[secondField]), n(r?.[yField])],
      })),
    }],
  };
}

/** 按注册表把查询结果编译成 ECharts option；table/pivot/number 返回 null。 */
export function buildChartOption(config, columns = [], rows = []) {
  const type = chartMeta(config?.type).type;
  if (!isEchartsType(type)) return null;
  const xField = config.xField || guessDimension(columns, config.yFields);
  const yFields = config.yFields?.length ? config.yFields : [guessMetric(columns, xField)].filter(Boolean);
  const yField = yFields[0];
  const option = baseOption(config, ['pie', 'donut', 'funnel', 'treemap', 'gauge', 'progress', 'map'].includes(type) ? 'item' : 'axis');

  const builder = pluginBuilders.get(type);
  if (builder) {
    const pluginOption = resolvePluginValue(builder, {
      xField, yField: yFields[0] || '', yFields, columns, rows, config,
    });
    return mergeOption(option, pluginOption);
  }

  switch (type) {
    case 'line':
    case 'bar':
    case 'area': {
      option.xAxis = { type: 'category', name: config.axis?.xLabel || '', data: categoriesOf(rows, xField) };
      option.yAxis = { type: 'value', name: config.axis?.yLabel || '' };
      option.series = barOrLineSeries(config, columns, rows, xField, yFields, type === 'area' ? 'line' : type);
      if (config.axis?.dataZoom) option.dataZoom = [{ type: 'inside' }, { type: 'slider', height: 18 }];
      break;
    }
    case 'pie':
    case 'donut': {
      option.series = [{
        type: 'pie',
        radius: type === 'donut' ? ['42%', '68%'] : '65%',
        data: rows.map((r) => ({ name: String(r?.[xField] ?? ''), value: n(r?.[yField]) })),
        label: { formatter: (p) => `${p.name} ${formatValue(p.value, config.format?.[yField])}` },
      }];
      break;
    }
    case 'scatter':
    case 'bubble': {
      option.xAxis = { type: 'value', name: config.axis?.xLabel || xField };
      option.yAxis = { type: 'value', name: config.axis?.yLabel || yField };
      option.series = [{
        type: 'scatter',
        symbolSize: type === 'bubble'
          ? (v) => Math.max(6, Math.min(40, Math.sqrt(Math.abs(n(v[2]))) * 4))
          : 10,
        data: rows.map((r) => [n(r?.[xField]), n(r?.[yField]), n(r?.[yFields[1] ?? yField])]),
      }];
      break;
    }
    case 'heatmap': {
      const yCat = config.seriesField || columns.find((c) => c.name !== xField && c.name !== yField)?.name || yField;
      const xs = [...new Set(rows.map((r) => String(r?.[xField] ?? '')))];
      const ys = [...new Set(rows.map((r) => String(r?.[yCat] ?? '')))];
      option.xAxis = { type: 'category', data: xs, splitArea: { show: true } };
      option.yAxis = { type: 'category', data: ys, splitArea: { show: true } };
      option.grid = { left: 16, right: 24, top: 16, bottom: 60, containLabel: true };
      option.visualMap = { min: 0, max: Math.max(1, ...rows.map((r) => n(r?.[yField]))), calculable: true, orient: 'horizontal', left: 'center', bottom: 0 };
      option.series = [{
        type: 'heatmap',
        data: rows.map((r) => [xs.indexOf(String(r?.[xField] ?? '')), ys.indexOf(String(r?.[yCat] ?? '')), n(r?.[yField])]),
        label: { show: false },
      }];
      break;
    }
    case 'boxplot': {
      const groups = new Map();
      for (const row of rows) {
        const key = String(row?.[xField] ?? '');
        if (!groups.has(key)) groups.set(key, []);
        groups.get(key).push(row?.[yField]);
      }
      option.xAxis = { type: 'category', data: [...groups.keys()] };
      option.yAxis = { type: 'value' };
      option.series = [{ type: 'boxplot', data: [...groups.values()].map(fiveNumber) }];
      break;
    }
    case 'funnel': {
      option.series = [{
        type: 'funnel',
        sort: 'descending',
        gap: 2,
        data: rows.map((r) => ({ name: String(r?.[xField] ?? ''), value: n(r?.[yField]) })),
        label: { formatter: (p) => `${p.name} ${formatValue(p.value, config.format?.[yField])}` },
      }];
      break;
    }
    case 'gauge':
    case 'progress': {
      const value = n(rows[rows.length - 1]?.[yField]);
      const max = n(config.options?.max) || 100;
      option.series = [{
        type: 'gauge',
        min: 0,
        max,
        progress: { show: type === 'progress' },
        axisLine: {
          lineStyle: {
            width: type === 'progress' ? 18 : 12,
            color: (config.thresholds || []).length
              ? (config.thresholds || []).map((t) => [n(t.value) / max, t.color])
              : [[1, PALETTE[0]]],
          },
        },
        pointer: { show: type !== 'progress' },
        axisLabel: { distance: 18 },
        detail: { formatter: (v) => formatValue(v, config.format?.[yField]), fontSize: 20 },
        data: [{ value, name: labelOf(columns, yField) }],
      }];
      break;
    }
    case 'waterfall': {
      let running = 0;
      const placeholders = [];
      const deltas = rows.map((r) => {
        const value = n(r?.[yField]);
        placeholders.push(running);
        running += value;
        return value;
      });
      option.xAxis = { type: 'category', data: categoriesOf(rows, xField) };
      option.yAxis = { type: 'value' };
      option.series = [
        { type: 'bar', stack: 'total', itemStyle: { color: 'transparent' }, data: placeholders, tooltip: { show: false } },
        {
          type: 'bar',
          stack: 'total',
          data: deltas.map((v) => ({ value: v, itemStyle: { color: thresholdColor(v, config, yField) || PALETTE[0] } })),
        },
      ];
      break;
    }
    case 'sankey': {
      const targetField = config.seriesField || guessDimension(columns, [xField, yField]);
      const links = new Map();
      for (const row of rows) {
        const key = `${String(row?.[xField] ?? '')}→${String(row?.[targetField] ?? '')}`;
        links.set(key, (links.get(key) || 0) + n(row?.[yField]));
      }
      const nodes = [...new Set(rows.flatMap((r) => [String(r?.[xField] ?? ''), String(r?.[targetField] ?? '')]))];
      option.series = [{
        type: 'sankey',
        data: nodes.map((name) => ({ name })),
        links: [...links.entries()].map(([key, value]) => {
          const [source, target] = key.split('→');
          return { source, target, value };
        }),
      }];
      break;
    }
    case 'treemap': {
      option.series = [{
        type: 'treemap',
        data: rows.map((r) => ({ name: String(r?.[xField] ?? ''), value: n(r?.[yField]) })),
        label: { formatter: (p) => `${p.name}\n${formatValue(p.value, config.format?.[yField])}` },
      }];
      break;
    }
    case 'map': {
      const geo = mapData(rows, xField, yField, config.options?.geoJson, yFields[1]);
      if (geo.geo) option.geo = geo.geo;
      else {
        option.xAxis = { type: 'value', name: config.axis?.xLabel || '经度' };
        option.yAxis = { type: 'value', name: config.axis?.yLabel || '纬度' };
      }
      option.series = geo.series;
      option.visualMap = { min: 0, max: Math.max(1, ...rows.map((r) => n(r?.[yField]))), calculable: true, orient: 'horizontal', left: 'center', bottom: 0 };
      break;
    }
    case 'combo': {
      const series = (config.combo?.series?.length ? config.combo.series : yFields.map((field) => ({ field, type: 'bar', yAxisIndex: 0 })));
      const hasRight = series.some((s) => s.yAxisIndex === 1);
      option.xAxis = { type: 'category', data: categoriesOf(rows, xField) };
      option.yAxis = [
        { type: 'value', name: config.axis?.yLabel || '' },
        ...(hasRight ? [{ type: 'value', name: '' }] : []),
      ];
      option.series = series.map((s) => ({
        name: labelOf(columns, s.field),
        type: s.type === 'line' ? 'line' : 'bar',
        yAxisIndex: s.yAxisIndex === 1 ? 1 : 0,
        smooth: s.type === 'line' && !!config.axis?.smooth,
        data: rows.map((r) => n(r?.[s.field])),
      }));
      if (config.axis?.dataZoom) option.dataZoom = [{ type: 'inside' }, { type: 'slider', height: 18 }];
      break;
    }
    default:
      break;
  }
  return mergeOption(option, config.options);
}
