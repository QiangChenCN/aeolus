import { Injectable } from '@nestjs/common';
import {
  KNIGHT_ENTRY_SOURCES,
  KNIGHT_ID_TYPES,
  KNIGHT_RIDER_ATTRIBUTES,
  KNIGHT_VISIBLE_COLUMNS,
  RIDER_IMPORT_DATE_LABELS,
  RIDER_IMPORT_ID_LABEL,
  RIDER_IMPORT_READ_ONLY_LABELS,
  RIDER_IMPORT_STATUS_TO_CODE,
} from '@aeolus/shared';
import { BizError } from '../../common/biz.error.js';
import { str } from '../../common/format.util.js';
import { readKnownTeams } from '../../infra/fetch/sources/teams-fetch.service.js';
import { RiderRosterDetailStoreService } from './rider-roster-detail-store.service.js';

const ID_LABEL = RIDER_IMPORT_ID_LABEL;
const MAX_CSV_BYTES = 8 * 1024 * 1024;
const READ_ONLY_LABELS = new Set(RIDER_IMPORT_READ_ONLY_LABELS);
const DATE_LABELS = new Set(RIDER_IMPORT_DATE_LABELS);
/** 在职状态只接受页面展示的文案，不接受 1/2 这类内部编码。 */
const STATUS_TO_CODE: Record<string, string> = {
  ...RIDER_IMPORT_STATUS_TO_CODE,
};

export interface RiderImportFailure {
  line: number;
  knightId: string;
  field: string;
  reason: string;
}

export interface RiderImportSuccess {
  line: number;
  knightId: string;
  fields: string[];
}

export interface RiderImportResult {
  ok: true;
  total: number;
  successCount: number;
  failureCount: number;
  failures: RiderImportFailure[];
  successes: RiderImportSuccess[];
  ignoredColumns: string[];
  skippedColumns: string[];
  note: string;
}

interface CsvRow {
  line: number;
  cells: string[];
}

interface ImportColumn {
  index: number;
  label: string;
  key: string;
}

/** 表头中文列名 → 行数据 key；只认 UI 实际展示的表头（如「在职状态」），不设别名。 */
const HEADER_TO_KEY = new Map<string, string>();
for (const col of KNIGHT_VISIBLE_COLUMNS) {
  if (col.key !== 'refreshedAt') HEADER_TO_KEY.set(col.label, col.key);
}

/** 解码 UTF-8（含 BOM）/ UTF-16 / GBK，兼容 Excel 直接另存的中文 CSV。 */
export function decodeRiderCsv(buf: Buffer): string {
  if (!buf || !buf.length) throw new BizError('CSV 文件为空');
  if (buf.length > MAX_CSV_BYTES) throw new BizError('CSV 文件不能超过 8 MB');
  if (buf[0] === 0xEF && buf[1] === 0xBB && buf[2] === 0xBF) return buf.subarray(3).toString('utf8');
  if (buf[0] === 0xFF && buf[1] === 0xFE) return new TextDecoder('utf-16le').decode(buf.subarray(2));
  if (buf[0] === 0xFE && buf[1] === 0xFF) return new TextDecoder('utf-16be').decode(buf.subarray(2));
  let text: string;
  try {
    text = new TextDecoder('utf-8', { fatal: true }).decode(buf);
  } catch {
    try {
      text = new TextDecoder('gbk').decode(buf);
    } catch {
      throw new BizError('CSV 文件编码无法识别，请另存为 UTF-8 或 GBK 编码');
    }
  }
  if (text.includes('\u0000')) throw new BizError('文件内容不是有效的 CSV 文本');
  return text;
}

/**
 * 轻量 CSV 解析：支持引号包裹、引号内逗号/换行与双引号转义，逐行保留原始行号用于报错。
 */
export function parseRiderCsv(text: string): { header: string[]; rows: CsvRow[] } {
  const rows: CsvRow[] = [];
  let cells: string[] = [];
  let field = '';
  let inQuotes = false;
  let touched = false;
  let line = 1;
  let rowLine = 1;
  for (let i = 0; i < text.length; i++) {
    const ch = text[i];
    if (inQuotes) {
      if (ch === '"') {
        if (text[i + 1] === '"') { field += '"'; i++; }
        else inQuotes = false;
      } else {
        if (ch === '\n') line++;
        field += ch;
      }
      continue;
    }
    if (ch === '"' && field === '') { inQuotes = true; touched = true; continue; }
    if (ch === ',') { cells.push(field); field = ''; touched = true; continue; }
    if (ch === '\n' || ch === '\r') {
      if (ch === '\r' && text[i + 1] === '\n') i++;
      cells.push(field);
      if (cells.some((c) => c.trim() !== '')) rows.push({ line: rowLine, cells });
      field = '';
      cells = [];
      touched = false;
      line++;
      rowLine = line;
      continue;
    }
    field += ch;
    touched = true;
  }
  if (touched || field !== '' || cells.length) {
    cells.push(field);
    if (cells.some((c) => c.trim() !== '')) rows.push({ line: rowLine, cells });
  }
  const header = (rows.shift()?.cells || []).map((c) => c.replace(/^\uFEFF/, '').trim());
  return { header, rows };
}

function isoDate(value: string): boolean {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(value);
  if (!m) return false;
  const y = Number(m[1]);
  const mo = Number(m[2]);
  const d = Number(m[3]);
  const dt = new Date(Date.UTC(y, mo - 1, d));
  return dt.getUTCFullYear() === y && dt.getUTCMonth() === mo - 1 && dt.getUTCDate() === d;
}

function assertIdColumn(header: string[]): void {
  if (!header.length || header[0] !== ID_LABEL) {
    throw new BizError(`CSV 第一列必须为「${ID_LABEL}」，当前为「${header[0] || '空'}」`);
  }
}

/**
 * 只挑出能映射到页面字段的列；无法匹配、重复、空表头和系统生成列都跳过，
 * 跳过项随导入结果返回，便于用户确认哪些列没有被更新。
 */
function buildImportColumns(header: string[]): {
  columns: ImportColumn[];
  ignored: string[];
  skipped: string[];
} {
  const columns: ImportColumn[] = [];
  const ignored: string[] = [];
  const skipped: string[] = [];
  const seen = new Set<string>();
  header.forEach((label, i) => {
    if (i === 0) return;
    if (!label) { skipped.push(`第 ${i + 1} 列（空表头）`); return; }
    if (READ_ONLY_LABELS.has(label)) {
      if (!ignored.includes(label)) ignored.push(label);
      return;
    }
    const key = HEADER_TO_KEY.get(label);
    if (!key || key === 'knightId') { skipped.push(`第 ${i + 1} 列「${label}」`); return; }
    if (seen.has(key)) { skipped.push(`第 ${i + 1} 列「${label}」（与前面列重复）`); return; }
    seen.add(key);
    columns.push({ index: i, label, key });
  });
  return { columns, ignored, skipped };
}

interface RowCheck {
  data?: Record<string, unknown>;
  field?: string;
  reason?: string;
}

function checkRow(
  row: CsvRow,
  columns: ImportColumn[],
  teams: Array<{ id: string | number; name: string }>,
): RowCheck {
  const knightId = str(row.cells[0]).trim();
  if (!knightId) return { field: ID_LABEL, reason: '骑手ID不能为空' };
  if (knightId.length > 64) return { field: ID_LABEL, reason: '骑手ID不能超过 64 个字符' };
  const data: Record<string, unknown> = { knightId };

  for (const { index, label, key } of columns) {
    const value = str(row.cells[index]).trim();
    if (!value) continue;
    if (DATE_LABELS.has(label) && !isoDate(value)) {
      return { field: label, reason: `日期格式错误「${value}」，应为 YYYY-MM-DD（如 2026-12-01）` };
    }
    if (key === 'workStatus') {
      const mapped = STATUS_TO_CODE[value];
      if (!mapped) {
        return {
          field: label,
          reason: value === '预离职'
            ? '「预离职」由离职申请日期派生，请填写「离职申请日期」列；在职状态只能填 在职 / 离职'
            : '在职状态只能填 在职 / 离职',
        };
      }
      data[key] = mapped;
      continue;
    }
    if (key === 'mobile' && !/^[0-9+\-\s()]{1,20}$/.test(value)) {
      return { field: label, reason: `手机号「${value}」格式不正确（最多 20 位，仅允许数字、空格、+、-、括号）` };
    }
    if (key === 'staffName' && value.length > 30) {
      return { field: label, reason: '骑手姓名不能超过 30 个字符' };
    }
    if (key === 'idNumber' && value.length > 64) {
      return { field: label, reason: '证件号不能超过 64 个字符' };
    }
    if (key === 'riderAttribute' && !KNIGHT_RIDER_ATTRIBUTES.includes(value)) {
      return { field: label, reason: `骑手属性只能是 ${KNIGHT_RIDER_ATTRIBUTES.join(' / ')}` };
    }
    if (key === 'entrySource' && !KNIGHT_ENTRY_SOURCES.includes(value)) {
      return { field: label, reason: `入职来源只能是 ${KNIGHT_ENTRY_SOURCES.join(' / ')}` };
    }
    if (key === 'idType' && value && !KNIGHT_ID_TYPES.includes(value)) {
      return { field: label, reason: `证件类型只能是 ${KNIGHT_ID_TYPES.join(' / ')}` };
    }
    if ((key === 'settlementMethod' || key === 'sourceDetail' || key === 'remark' || key === 'dimissionMessage')
      && value.length > 200) {
      return { field: label, reason: `${label}不能超过 200 个字符` };
    }
    if (key === 'settlementPrice' && value.length > 30) {
      return { field: label, reason: '结算单价不能超过 30 个字符' };
    }
    if (key === 'departmentName') {
      const team = teams.find((t) => String(t.name).trim() === value);
      if (!team) return { field: label, reason: `站点名称「${value}」不在站点目录中` };
      data.departmentId = String(team.id);
      data.departmentName = String(team.name);
      continue;
    }
    data[key] = value;
  }
  return { data };
}

function shortError(err: unknown): string {
  const msg = str((err as Error)?.message ?? err).split('\n')[0].trim();
  if (msg === '骑手不存在') return '骑手ID不存在，未新增骑手';
  return msg || '更新失败';
}

/**
 * 骑手 CSV 批量更新：只按骑手ID调 store.update 做幂等更新，绝不调用 create。
 * 单行失败不影响其余行，逐行收集行号、字段与原因供前端展示明细。
 */
@Injectable()
export class RiderImportService {
  constructor(private readonly details: RiderRosterDetailStoreService) {}

  async importCsv(
    input: Record<string, unknown>,
    allowed: Set<string> | null = null,
    actor = '',
  ): Promise<RiderImportResult> {
    const fileName = str(input.fileName).trim();
    if (!fileName) throw new BizError('缺少上传文件名');
    if (!/\.csv$/i.test(fileName)) throw new BizError('仅支持 CSV 文件（.csv）');
    const base64 = str(input.contentBase64).replace(/\s/g, '');
    if (!base64) throw new BizError('CSV 文件内容为空');
    if (!/^[A-Za-z0-9+/]+={0,2}$/.test(base64)) throw new BizError('CSV 文件内容不是有效的 Base64 编码');
    if (Math.floor(base64.length * 3 / 4) > MAX_CSV_BYTES) throw new BizError('CSV 文件不能超过 8 MB');

    const { header, rows } = parseRiderCsv(decodeRiderCsv(Buffer.from(base64, 'base64')));
    assertIdColumn(header);
    if (!rows.length) throw new BizError('CSV 文件中没有可导入的数据行（第一行为表头）');
    return this.importParsedRows(header, rows, allowed, actor);
  }

  /** 供测试与内部复用的「已解析行」入口。 */
  async importParsedRows(
    header: string[],
    rows: CsvRow[],
    allowed: Set<string> | null = null,
    actor = '',
  ): Promise<RiderImportResult> {
    const teams = readKnownTeams() as Array<{ id: string | number; name: string }>;
    const { columns, ignored, skipped } = buildImportColumns(header);
    const failures: RiderImportFailure[] = [];
    const successes: RiderImportSuccess[] = [];
    const seen = new Set<string>();

    for (const row of rows) {
      const knightId = str(row.cells[0]).trim();
      if (!knightId) {
        failures.push({ line: row.line, knightId: '', field: ID_LABEL, reason: '骑手ID不能为空' });
        continue;
      }
      if (seen.has(knightId)) {
        failures.push({ line: row.line, knightId, field: ID_LABEL, reason: '骑手ID在本文件中重复，已跳过（仅更新首次出现的记录）' });
        continue;
      }
      seen.add(knightId);
      if (row.cells.length > header.length) {
        failures.push({ line: row.line, knightId, field: '', reason: `列数超出表头（表头 ${header.length} 列，本行 ${row.cells.length} 列）` });
        continue;
      }
      const checked = checkRow(row, columns, teams);
      if (checked.reason) {
        failures.push({ line: row.line, knightId, field: checked.field || '', reason: checked.reason });
        continue;
      }
      const data = checked.data || {};
      const labels = columns.filter((c) => str(row.cells[c.index]).trim()).map((c) => c.label);
      try {
        await this.details.update(data, allowed, actor);
        successes.push({ line: row.line, knightId, fields: labels });
      } catch (e) {
        failures.push({ line: row.line, knightId, field: '', reason: shortError(e) });
      }
    }

    return {
      ok: true,
      total: rows.length,
      successCount: successes.length,
      failureCount: failures.length,
      failures,
      successes,
      ignoredColumns: ignored,
      skippedColumns: skipped,
      note: '仅更新已有骑手，不会新增骑手；无法匹配的列已跳过；空白单元格跳过，不会清空原有值',
    };
  }
}
