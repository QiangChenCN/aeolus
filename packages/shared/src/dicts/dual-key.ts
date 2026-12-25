/**
 * 「中英双键」写入规则 —— 全项目唯一实现（@aeolus/shared）。
 *
 * 上游导出的宽表行同时带**中文表头键**与**英文键**（见 field-map.ts 的 CN2EN）。
 * 落库 / 计算侧要求两种键都在，因此每次写一行时按本规则**双写**：
 *   · 中文键：保留上游原值（时间列仍是字符串）；
 *   · 英文键：时间列转毫秒时间戳、布尔列（是/否）转布尔，其余原样。
 *
 * 之前这段逻辑写在 apps/api/src/common/delivery-xlsx-parse.ts 内联，
 * 与违规侧的 normalizeViolationRow（field-map.ts）各写一份、规则又不一样，
 * 容易漂移。现统一收敛到这里，两侧解析器都调用同一实现。
 */

import { CN2EN, TIME_EN, toMs } from '../field-map.js';

/** 布尔列在上游导出里的中文取值。 */
const CN_BOOL_TRUE = '是';
const CN_BOOL_FALSE = '否';

/** 一行的双键写入结果（便于调用方知道写了哪些键）。 */
export interface DualKeyWriteResult {
  /** 中文键（上游表头原名）。 */
  cnKey: string;
  /** 英文键（CN2EN 有映射时才有；无映射则 undefined）。 */
  enKey?: string;
  /** 是否写入（值为 null / undefined / 空串时不写）。 */
  written: boolean;
}

/**
 * 把一个单元格按「中英双键」规则写进 row。
 *
 * 布尔判定：上游中文表头下的「是 / 否」字符串统一转成布尔，
 * 否则「否」会被下游当成真值 —— 中英文键都写布尔值。
 *
 * @param row    目标行（原地修改）
 * @param cnKey  中文表头（上游原名）
 * @param value  单元格原始值
 */
export function writeDualKey(
  row: Record<string, unknown>,
  cnKey: string,
  value: unknown,
): DualKeyWriteResult {
  const enKey = CN2EN[cnKey];
  if (value === null || value === undefined || value === '') {
    return { cnKey, enKey, written: false };
  }
  if (typeof value === 'string' && (value.trim() === CN_BOOL_TRUE || value.trim() === CN_BOOL_FALSE)) {
    const b = value.trim() === CN_BOOL_TRUE;
    row[cnKey] = b;
    if (enKey) row[enKey] = b;
    return { cnKey, enKey, written: true };
  }
  row[cnKey] = value; // 保留中文原名
  if (enKey) row[enKey] = TIME_EN.has(enKey) ? toMs(value) : value; // 英文键（时间列转毫秒）
  return { cnKey, enKey, written: true };
}
