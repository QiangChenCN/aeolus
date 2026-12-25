import {
  CONTACT_IM_FIELD_GUIDS,
  CONTACT_IM_FIELD_LABELS,
  CONTACT_IM_FIELD_TYPE_MAP,
  CONTACT_IM_INDICATOR_GUIDS,
  CONTACT_IM_ROW_HEADER_GUIDS,
} from '@aeolus/shared';

/**
 * Quark/FBI 报表响应的**解析**（调用方侧）。
 *
 * 连接器只负责把 WidgetAction 的原始响应体取回来，透视表展开、列名映射、
 * 形态识别都在这里，由调用方显式调用。
 */

export interface ContactImReportView {
  headers: string[];
  rows: any[][];
  labels: Record<string, string>;
  /** 解析到的响应形态：列透视 / 交叉表 / 二维表 / 未知（未知时 raw 一定有内容，便于排查）。 */
  shape: 'columnPivot' | 'crossTable' | 'table' | 'unknown';
  raw: string;
}

/** 解析 WidgetAction 响应：列透视（473269 实测形态）/ 交叉表 / 二维表 / 未知。 */
export function parseContactImReport(raw: string): ContactImReportView {
  let j: any;
  try {
    j = JSON.parse(raw);
  } catch {
    return { headers: [], rows: [], labels: {}, shape: 'unknown', raw };
  }
  const value = (j.data || {}).value || {};
  // 473269 实测形态（2026-10-17 用真实响应核对）：columns=7 个指标、rows=维度单元格、
  // values=每行指标值 {v}。必须优先于下面的 table 分支——两者都有 columns。
  if (Array.isArray(value.rows) && Array.isArray(value.values)) {
    return parseColumnPivot(value, raw);
  }
  if (value.crossTable || value.pivotTable) {
    return parsePivot(value.crossTable || value.pivotTable, raw);
  }
  if (value.columns) {
    return parseTable(value, raw);
  }
  return { headers: [], rows: [], labels: {}, shape: 'unknown', raw };
}

/**
 * 列透视形态（473269 实测，2026-10-17 核对）：
 *   value.columns[i].cells[0].props.{guid,label}   → 第 i 个**指标**（共 7 个）
 *   value.rows[i].cells[j].{value, props.guid}     → 第 i 行的**维度值**（共 12 个）
 *   value.values[i][j].v                           → 第 i 行第 j 个指标值
 * 展开成 headers(12 维度 guid + 7 指标 guid) + rows(19 宽扁平行)，labels 取 FIELD_LABELS
 * 的权威中文名——响应里的维度 label 不全可靠（如送达日期返回 "ds"），不能直接用。
 */
function parseColumnPivot(value: any, raw: string): ContactImReportView {
  const cols: any[] = value.columns || [];
  const rowObjs: any[] = value.rows || [];
  // 维度 guid：优先用行单元格自带的 props.guid（实测与字段表逐字一致），缺失按位置兜底
  const rowGuids: string[] = ((rowObjs[0] || {}).cells || []).map(
    (c: any, i: number) => (c && c.props && c.props.guid) || CONTACT_IM_ROW_HEADER_GUIDS[i] || `rowDim${i}`,
  );
  const colGuids: string[] = cols.map((c: any, i: number) => {
    const cell = (c.cells || [{}])[0];
    return (cell && cell.props && cell.props.guid) || CONTACT_IM_INDICATOR_GUIDS[i] || `colDim${i}`;
  });
  const headers: string[] = [...rowGuids, ...colGuids];
  const labels: Record<string, string> = {};
  for (const g of headers) labels[g] = CONTACT_IM_FIELD_LABELS[g] || g;
  const rows: any[][] = [];
  for (let i = 0; i < rowObjs.length; i++) {
    const cells: any[] = (rowObjs[i] || {}).cells || [];
    const dimVals = cells.map((c: any) =>
      c && typeof c === 'object' ? (c.value ?? c.v ?? c) : c);
    const valRow = value.values[i];
    // 指标单元格可能是 {v:...} 包装，也可能是裸值；v 为 null（该骑手无此指标）时
    // 必须显式还原成 null，否则会漏成 {v:null} 对象污染后续扁平化（toNum 兜底也丑）。
    const metrics = (Array.isArray(valRow) ? valRow : Object.values(valRow || {})).map(
      (c: any) => {
        if (c && typeof c === 'object') {
          const v = c.v ?? c.value;
          return v === undefined ? null : v;
        }
        return c;
      });
    rows.push([...dimVals, ...metrics]);
  }
  return { headers, rows, labels, shape: 'columnPivot', raw };
}

function parseTable(value: any, raw: string): ContactImReportView {
  const cols: any[] = value.columns || [];
  const headers: string[] = [];
  const labels: Record<string, string> = {};
  for (const c of cols) {
    const cell = (c.cells || [{}])[0];
    const p = cell.props || {};
    const guid = p.guid || '';
    headers.push(guid);
    if (guid) labels[guid] = CONTACT_IM_FIELD_LABELS[guid] || p.label || p.title || p.name || guid;
  }
  const rows: any[][] = [];
  for (const r of value.values || []) {
    if (Array.isArray(r)) {
      rows.push(r.map((cell) => (cell && typeof cell === 'object' ? cell.v : cell)));
    } else if (r && typeof r === 'object') {
      rows.push(headers.map((h) => r[h]));
    }
  }
  return { headers, rows, labels, shape: 'table', raw };
}

/** 透视表（crossTable）解析：rowKeys × colKeys 展开成二维矩阵。 */
function parsePivot(ct: any, raw: string): ContactImReportView {
  const rowKeys: any[][] = ct.rowKeys || [];
  const colKeys: any[][] = ct.colKeys || [];
  const values: Record<string, any> = ct.values || {};
  const rows: any[][] = [];
  for (let r = 0; r < rowKeys.length; r++) {
    const row: any[] = [...(rowKeys[r] || [])];
    for (let c = 0; c < colKeys.length; c++) {
      const cell = values[`${r}_${c}`];
      row.push(cell && typeof cell === 'object' ? (cell.v ?? cell.value ?? cell) : cell);
    }
    rows.push(row);
  }
  const rowHeaderGuids = CONTACT_IM_FIELD_GUIDS.filter(
    (g) => CONTACT_IM_FIELD_TYPE_MAP[g] === 'rowHeader',
  );
  const indicatorGuids = CONTACT_IM_FIELD_GUIDS.filter(
    (g) => CONTACT_IM_FIELD_TYPE_MAP[g] === 'indicator',
  );
  const headers: string[] = [
    ...(rowKeys[0] || []).map((_, i) => `rowDim${i}`),
    ...(colKeys[0] || []).map((_, i) => `colDim${i}`),
  ];
  // 透视表没有逐字段 label，按字段配置位置映射中文：行维度 → 12 维度名，列维度 → 7 指标名。
  const labels: Record<string, string> = {};
  (rowKeys[0] || []).forEach((_, i) => {
    labels[`rowDim${i}`] = CONTACT_IM_FIELD_LABELS[rowHeaderGuids[i]] || `维度${i}`;
  });
  (colKeys[0] || []).forEach((_, i) => {
    labels[`colDim${i}`] = CONTACT_IM_FIELD_LABELS[indicatorGuids[i]] || `指标${i}`;
  });
  return { headers, rows, labels, shape: 'crossTable', raw };
}

/** 装备报表（860325）响应 → 二维表 { headers, rows, labels }。 */
export function parseEquipmentReport(raw: string): {
  headers: string[];
  rows: any[][];
  labels: Record<string, string>;
} {
  const j = JSON.parse(raw);
  const val = (j.data || {}).value || {};
  const cols: any[] = val.columns || [];
  const headers: string[] = [];
  const labels: Record<string, string> = {};
  for (const c of cols) {
    const cell = (c.cells || [{}])[0];
    const p = cell.props || {};
    const guid = p.guid || '';
    const label = p.label || p.title || p.name || guid;
    headers.push(guid);
    if (guid) labels[guid] = label;
  }
  const rowsRaw: any[] = val.values || [];
  const rows: any[][] = [];
  for (const r of rowsRaw) {
    if (Array.isArray(r)) {
      rows.push(r.map((cell) => (cell && typeof cell === 'object' ? cell.v : cell)));
    } else if (r && typeof r === 'object') {
      rows.push(headers.map((h) => r[h]));
    }
  }
  return { headers, rows, labels };
}
