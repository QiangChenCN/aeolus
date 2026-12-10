import { Injectable } from '@nestjs/common';
import * as XLSX from 'xlsx';
import type { BiQueryResult } from '@aeolus/shared';

/** BI 查询结果导出：CSV（BOM + RFC4180）与 XLSX（复用后端已有 xlsx 依赖）。 */
@Injectable()
export class BiExportService {
  toCsv(result: BiQueryResult): Buffer {
    const cols = result.columns || [];
    const esc = (v: unknown): string => {
      if (v === null || v === undefined) return '';
      let s = typeof v === 'object' ? JSON.stringify(v) : String(v);
      // 长数字串在 Excel 里会被科学计数法吞掉，前置 TAB 强制文本
      if (/^\d{15,}$/.test(s) && !s.includes('.')) s = '\t' + s;
      return /[",\r\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
    };
    const head = cols.map((c) => esc(c.label || c.name)).join(',');
    const body = (result.rows || []).map((r) => cols.map((c) => esc(r?.[c.name])).join(','));
    return Buffer.from('\uFEFF' + [head, ...body].join('\r\n'), 'utf8');
  }

  toXlsx(result: BiQueryResult, sheetName = 'BI 查询'): Buffer {
    const cols = result.columns || [];
    const aoa: unknown[][] = [cols.map((c) => c.label || c.name)];
    for (const row of result.rows || []) aoa.push(cols.map((c) => row?.[c.name] ?? null));
    const ws = XLSX.utils.aoa_to_sheet(aoa);
    const wb = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(wb, ws, sheetName.slice(0, 31) || 'BI');
    return XLSX.write(wb, { type: 'buffer', bookType: 'xlsx', compression: true });
  }
}
