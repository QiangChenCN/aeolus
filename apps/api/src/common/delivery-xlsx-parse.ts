import * as XLSX from 'xlsx';
import { writeDualKey } from '@aeolus/shared';

/** 运单明细行（中英双键的宽表行）。 */
export type OrderRow = Record<string, unknown>;

/**
 * 运单 xlsx bytes → dict 列表（中文表头**双写**英文键）。
 *
 * 由调用方显式调用：连接器只负责取回原始 xlsx 字节，不做解析与字段映射。
 * 双键写入规则（中英双写 / 中文布尔「是/否」转布尔 / 时间列英文键转毫秒）统一在
 * `@aeolus/shared` 的 writeDualKey 里实现，与违规侧的 normalizeViolationRow 同源。
 */
export function parseXlsxBytes(data: Buffer): OrderRow[] {
  const wb = XLSX.read(data, { type: 'buffer', cellDates: true, raw: true });
  const ws = wb.Sheets[wb.SheetNames[0]];
  const rows = XLSX.utils.sheet_to_json(ws, {
    header: 1,
    defval: null,
    raw: true,
  }) as unknown[][];
  if (!rows.length) return [];
  const headers = (rows[0] || []).map((h) =>
    h == null ? '' : String(h).trim(),
  );
  const out: OrderRow[] = [];
  for (let ri = 1; ri < rows.length; ri++) {
    const r = rows[ri];
    const d: OrderRow = {};
    let has = false;
    for (let i = 0; i < headers.length; i++) {
      if (i >= r.length) break;
      const h = headers[i];
      const v = r[i];
      if (writeDualKey(d, h, v).written) has = true;
    }
    if (has) out.push(d);
  }
  return out;
}
