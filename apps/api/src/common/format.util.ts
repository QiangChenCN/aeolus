/**
 * 人事/花名册模块公共小工具。
 */

/** null/undefined → ''；其余 String() + 去首尾空白。 */
export function str(v: unknown): string {
  return v == null ? '' : String(v).trim();
}

/** 北京时间格式化工具统一在 date.util.ts，此处重导出以兼容既有 import 路径。 */
export { beijingNowStr } from './date.util.js';

/** 转义 LIKE/ILIKE 通配符（% _ \），防止用户输入 % 变成全表匹配。 */
export function escapeLike(kw: string): string {
  return kw.replace(/[\\%_]/g, '\\$&');
}

/** YYYY-MM-DD 形状 + 日历有效性（2026-13-99 这类假日期会被拦下）。 */
export function isYmd(v: string): boolean {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(v)) return false;
  return !Number.isNaN(Date.parse(`${v}T00:00:00Z`));
}

/** 手机号脱敏：保留前 3 后 4（不足 7 位全部打码）。用于异动审计等展示场景。 */
export function maskMobile(v: string): string {
  const s = str(v);
  if (!s) return '';
  return s.length >= 7 ? `${s.slice(0, 3)}****${s.slice(-4)}` : '****';
}

/** 证件号脱敏：保留前 6 后 4，短号码退回手机号口径；已含 * 的原样返回，避免二次打码。 */
export function maskIdNumber(v: string): string {
  const s = str(v);
  if (!s || s.includes('*')) return s;
  if (s.length >= 12) return `${s.slice(0, 6)}${'*'.repeat(s.length - 10)}${s.slice(-4)}`;
  return maskMobile(s);
}
