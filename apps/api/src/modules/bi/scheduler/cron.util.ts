/**
 * 轻量 5 段 cron 解析（分 时 日 月 周），不引入新依赖。
 * 支持星号、星号/步长、a-b、a-b/步长、逗号列表；周字段 0 与 7 都表示周日。
 * 时间按运行机本地时区解释（服务器与现有定时任务一致使用 Asia/Shanghai）。
 */

interface CronFields {
  minute: Set<number>;
  hour: Set<number>;
  dom: Set<number>;
  month: Set<number>;
  dow: Set<number>;
  domAny: boolean;
  dowAny: boolean;
}

const RANGES: [number, number][] = [[0, 59], [0, 23], [1, 31], [1, 12], [0, 7]];

function expand(expr: string, min: number, max: number): Set<number> | null {
  const out = new Set<number>();
  for (const part of expr.split(',')) {
    const token = part.trim();
    if (!token) return null;
    const [range, stepRaw] = token.split('/');
    const step = stepRaw === undefined ? 1 : Number(stepRaw);
    if (!Number.isInteger(step) || step < 1) return null;
    let start: number;
    let end: number;
    if (range === '*') {
      start = min;
      end = max;
    } else if (range.includes('-')) {
      const [a, b] = range.split('-');
      start = Number(a);
      end = Number(b);
      if (!Number.isInteger(start) || !Number.isInteger(end) || start > end) return null;
    } else {
      start = Number(range);
      end = stepRaw === undefined ? start : max;
      if (!Number.isInteger(start)) return null;
    }
    if (start < min || end > max) return null;
    for (let v = start; v <= end; v += step) out.add(v);
  }
  if (out.has(7) && max === 7) {
    out.add(0);
    out.delete(7);
  }
  return out.size ? out : null;
}

export function parseCron(expr: string): CronFields | null {
  const parts = String(expr || '').trim().split(/\s+/);
  if (parts.length !== 5) return null;
  const fields = parts.map((p, i) => expand(p, RANGES[i][0], RANGES[i][1]));
  if (fields.some((f) => !f)) return null;
  return {
    minute: fields[0]!,
    hour: fields[1]!,
    dom: fields[2]!,
    month: fields[3]!,
    dow: fields[4]!,
    domAny: parts[2].trim() === '*',
    dowAny: parts[4].trim() === '*',
  };
}

function dayMatches(fields: CronFields, date: Date): boolean {
  const domOk = fields.dom.has(date.getDate());
  const dowOk = fields.dow.has(date.getDay());
  if (!fields.domAny && !fields.dowAny) return domOk || dowOk;
  return domOk && dowOk;
}

function matches(fields: CronFields, date: Date): boolean {
  return fields.month.has(date.getMonth() + 1)
    && dayMatches(fields, date)
    && fields.hour.has(date.getHours())
    && fields.minute.has(date.getMinutes());
}

/** 返回 from 之后（含下一分钟）最近一次匹配时间；无解返回 null。 */
export function nextCronTime(expr: string, from: Date = new Date()): Date | null {
  const fields = parseCron(expr);
  if (!fields) return null;
  const cursor = new Date(from);
  cursor.setSeconds(0, 0);
  cursor.setMinutes(cursor.getMinutes() + 1);
  const limit = new Date(cursor);
  limit.setFullYear(limit.getFullYear() + 2);
  while (cursor <= limit) {
    if (matches(fields, cursor)) return new Date(cursor);
    cursor.setMinutes(cursor.getMinutes() + 1);
  }
  return null;
}

/** 当前分钟是否命中表达式（用于去重判断）。 */
export function cronMatchesNow(expr: string, at: Date = new Date()): boolean {
  const fields = parseCron(expr);
  return !!fields && matches(fields, at);
}
