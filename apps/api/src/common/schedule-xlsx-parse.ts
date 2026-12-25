import * as XLSX from 'xlsx';
import {
  SCHEDULE_ANCHOR_HEADER,
  SCHEDULE_HEADERS,
  SCHEDULE_REQUIRED_HEADERS,
  SCHEDULE_REST_PERIOD,
  SCHEDULE_SHEET_NAME_HINT,
} from '@aeolus/shared';

/** 一行「站×日×时段」排班统计（xlsx「排班统计」sheet 归一后的英文键）。 */
export interface PreScheduleRow {
  team_id: string;
  team_name: string;
  date: string;
  team_size: number;
  period: string;
  required: number;
  scheduled: number;
  predict_order: number;
  /** 排班满足率（%），保留 1 位；应排人数为 0（如「休息」行）时为 null。 */
  rate: number | null;
}

/** 解析后的排班统计结果。 */
export interface PreScheduleResult {
  rows: PreScheduleRow[];
  /** xlsx 中出现的时段名（去掉「休息」），供前端生成列。 */
  periods: string[];
  /** 下载链接文件名里的原始日期范围，仅用于展示/排障。 */
  file_url: string;
}

function asDateStr(d: string | Date): string {
  if (d instanceof Date) {
    const p = (n: number) => String(n).padStart(2, '0');
    return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}`;
  }
  return String(d);
}

function num(v: unknown): number {
  if (v == null || v === '') return 0;
  const n = Number(v);
  return Number.isFinite(n) ? n : 0;
}

/** SCHEDULE_HEADERS 的反向视图：归一英文键 → xlsx 中文表头，用于按列定位。 */
const HEADER_BY_KEY: Readonly<Record<string, string>> = Object.fromEntries(
  Object.entries(SCHEDULE_HEADERS).map(([header, key]) => [key, header]),
);

/**
 * 排班导出 xlsx → 排班统计行（调用方侧解析）。
 * 兼容「排班统计」sheet 名带日期前缀（如「2026-11-22至…排班统计」）。
 * 找不到该 sheet 时回落最后一个 sheet；找不到「时段」表头则抛错（避免静默返回空看板）。
 */
export function parseScheduleXlsx(buf: Buffer, fileUrl: string): PreScheduleResult {
  const wb = XLSX.read(buf, { type: 'buffer', raw: true, cellDates: true });
  const sheetName =
    wb.SheetNames.find((n) => n.includes(SCHEDULE_SHEET_NAME_HINT)) ||
    wb.SheetNames[wb.SheetNames.length - 1];
  if (!sheetName) throw new Error('导出的 xlsx 没有任何 sheet');

  const matrix = XLSX.utils.sheet_to_json(wb.Sheets[sheetName], {
    header: 1,
    defval: null,
    raw: true,
  }) as unknown[][];

  let hi = -1;
  for (let i = 0; i < Math.min(matrix.length, 10); i++) {
    if ((matrix[i] || []).some((c) => String(c ?? '').trim() === SCHEDULE_ANCHOR_HEADER)) {
      hi = i;
      break;
    }
  }
  if (hi < 0) throw new Error(`sheet「${sheetName}」中未找到「${SCHEDULE_ANCHOR_HEADER}」表头`);

  const headers = (matrix[hi] || []).map((h) => (h == null ? '' : String(h).trim()));
  // 按英文键查到对应的中文表头再定位列；SCHEDULE_HEADERS 的值是英文键，不能直接匹配表头。
  const col = (key: string) => headers.indexOf(HEADER_BY_KEY[key] ?? key);
  const cTeam = col('team_id');
  const cName = col('team_name');
  const cDate = col('date');
  const cSize = col('team_size');
  const cPeriod = col('period');
  const cReq = col('required');
  const cSch = col('scheduled');
  const cOrder = col('predict_order');
  if ([cTeam, cName, cDate, cPeriod, cReq, cSch].some((i) => i < 0)) {
    throw new Error(
      `sheet「${sheetName}」缺少必需列：${SCHEDULE_REQUIRED_HEADERS.join('/')}`,
    );
  }

  const rows: PreScheduleRow[] = [];
  for (let ri = hi + 1; ri < matrix.length; ri++) {
    const r = matrix[ri] || [];
    const period = String(r[cPeriod] ?? '').trim();
    if (!period) continue;
    const required = num(r[cReq]);
    const scheduled = num(r[cSch]);
    rows.push({
      team_id: String(r[cTeam] ?? ''),
      team_name: String(r[cName] ?? ''),
      date: String(r[cDate] ?? ''),
      team_size: num(r[cSize]),
      period,
      required,
      scheduled,
      predict_order: num(r[cOrder]),
      rate: required > 0 ? Math.round((scheduled / required) * 1000) / 10 : null,
    });
  }

  // 时段列顺序按首次出现；「休息」行不应排人数=0，前端不展示，但仍保留原始行备查。
  const periods: string[] = [];
  for (const row of rows) {
    if (row.period === SCHEDULE_REST_PERIOD || periods.includes(row.period)) continue;
    periods.push(row.period);
  }
  return { rows, periods, file_url: fileUrl };
}

/** 排班导出请求体的日期字段格式化（与上游约定一致）。 */
export { asDateStr };
