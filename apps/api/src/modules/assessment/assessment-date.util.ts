/** 考核看板共用的北京时间日期工具（controller / 两个历史回补 scheduler 同源）。 */
export function beijingDate(d: Date = new Date()): string {
  const b = new Date(d.getTime() + 8 * 3600 * 1000);
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${b.getUTCFullYear()}-${pad(b.getUTCMonth() + 1)}-${pad(b.getUTCDate())}`;
}

/** 回补深度内的日期列表：T-1 ~ T-days（北京时间，逐日串行使用）。 */
export function backfillDates(days: number): string[] {
  return Array.from({ length: days }, (_, i) =>
    beijingDate(new Date(Date.now() - (i + 1) * 86400000)),
  );
}
