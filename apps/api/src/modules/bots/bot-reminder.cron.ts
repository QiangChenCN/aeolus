/**
 * 极简 Cron 解析（对齐 LangBot 的 cron 表达式口径：`分 时 日 月 星期`）。
 *
 * 上游用 croniter 计算下一次运行时间；本项目不引入额外依赖，
 * 这里实现标准 5 段 cron 的常用子集：
 *  - `*`、具体数字、`a-b` 区间、`a-b/n` 与星号步进（如每 5 分钟）、`a,b,c` 列表
 *  - 星期 0 与 7 都表示周日
 *  - 日与星期同时被限定时按 OR 判定（Vixie cron 语义）
 *
 * 解析失败返回 null，由调用方给出明确错误，不做兜底猜测。
 */
export interface CronSpec {
  minutes: Set<number>;
  hours: Set<number>;
  daysOfMonth: Set<number>;
  months: Set<number>;
  daysOfWeek: Set<number>;
  /** 日字段是否被限定（用于日/星期的 OR 语义）。 */
  domRestricted: boolean;
  /** 星期字段是否被限定。 */
  dowRestricted: boolean;
}

interface FieldRange {
  min: number;
  max: number;
}

const FIELDS: FieldRange[] = [
  { min: 0, max: 59 },   // 分
  { min: 0, max: 23 },   // 时
  { min: 1, max: 31 },   // 日
  { min: 1, max: 12 },   // 月
  { min: 0, max: 7 },    // 星期（7 归一到 0）
];

/** 解析 5 段 cron 表达式；不合法返回 null。 */
export function parseCron(expression: string): CronSpec | null {
  const parts = String(expression || '').trim().split(/\s+/).filter(Boolean);
  if (parts.length !== FIELDS.length) return null;

  const sets: Set<number>[] = [];
  for (let i = 0; i < FIELDS.length; i++) {
    const range = FIELDS[i];
    const values = parseField(parts[i], range);
    if (!values) return null;
    sets.push(values);
  }

  const daysOfWeek = sets[4];
  if (daysOfWeek.has(7)) {
    daysOfWeek.delete(7);
    daysOfWeek.add(0);
  }

  return {
    minutes: sets[0],
    hours: sets[1],
    daysOfMonth: sets[2],
    months: sets[3],
    daysOfWeek,
    domRestricted: parts[2] !== '*',
    dowRestricted: parts[4] !== '*',
  };
}

/** 解析单个字段；出现非法值返回 null。 */
function parseField(field: string, range: FieldRange): Set<number> | null {
  const out = new Set<number>();
  for (const chunk of field.split(',')) {
    const piece = chunk.trim();
    if (!piece) return null;
    const [rangePart, stepPart] = piece.split('/');
    const step = stepPart === undefined ? 1 : Number(stepPart);
    if (!Number.isInteger(step) || step <= 0) return null;

    let start: number;
    let end: number;
    if (rangePart === '*') {
      start = range.min;
      end = range.max;
    } else if (rangePart.includes('-')) {
      const [a, b] = rangePart.split('-');
      start = Number(a);
      end = Number(b);
    } else {
      start = Number(rangePart);
      end = stepPart === undefined ? start : range.max;
    }
    if (!Number.isInteger(start) || !Number.isInteger(end)) return null;
    if (start < range.min || start > range.max) return null;
    if (end < range.min || end > range.max) return null;
    if (end < start) return null;
    for (let v = start; v <= end; v += step) out.add(v);
  }
  return out.size ? out : null;
}

/**
 * 下一次触发时间（严格晚于 from）。
 *
 * timeZone 缺省时按运行环境的本地时间计算；给了时区就按该时区的墙上时间求值
 * （与上游 scheduled_tasks 的 timezone 口径一致）。
 *
 * 找不到在 4 年内命中的时间返回 null（例如 2 月 30 日这种永不成立的表达式）。
 */
export function nextCronTime(spec: CronSpec, from: Date, timeZone?: string): Date | null {
  if (!timeZone) return nextCronTimeLocal(spec, from);
  return nextCronTimeInZone(spec, from, timeZone);
}

/** 按运行环境本地时间求下一次触发时间。 */
function nextCronTimeLocal(spec: CronSpec, from: Date): Date | null {
  const start = new Date(from.getTime());
  start.setSeconds(0, 0);
  start.setMinutes(start.getMinutes() + 1);

  const hours = [...spec.hours].sort((a, b) => a - b);
  const minutes = [...spec.minutes].sort((a, b) => a - b);

  for (let dayOffset = 0; dayOffset < 366 * 4; dayOffset++) {
    const day = new Date(start);
    day.setDate(day.getDate() + dayOffset);
    if (!spec.months.has(day.getMonth() + 1)) continue;
    if (!matchesDay(spec, day.getDate(), day.getDay())) continue;
    for (const hour of hours) {
      if (dayOffset === 0 && hour < start.getHours()) continue;
      for (const minute of minutes) {
        if (dayOffset === 0 && hour === start.getHours() && minute < start.getMinutes()) continue;
        const out = new Date(day);
        out.setHours(hour, minute, 0, 0);
        return out;
      }
    }
  }
  return null;
}

/** 按指定时区的墙上时间求下一次触发时间。 */
function nextCronTimeInZone(spec: CronSpec, from: Date, timeZone: string): Date | null {
  // 以目标时区的墙上时间为基准（用 UTC 字段承载墙上时间，读写都用 getUTC*）。
  const wall = wallClockOf(from, timeZone);
  wall.setUTCSeconds(0, 0);
  wall.setUTCMinutes(wall.getUTCMinutes() + 1);

  const hours = [...spec.hours].sort((a, b) => a - b);
  const minutes = [...spec.minutes].sort((a, b) => a - b);

  for (let dayOffset = 0; dayOffset < 366 * 4; dayOffset++) {
    const day = new Date(wall);
    day.setUTCDate(day.getUTCDate() + dayOffset);
    if (!spec.months.has(day.getUTCMonth() + 1)) continue;
    if (!matchesDay(spec, day.getUTCDate(), day.getUTCDay())) continue;
    for (const hour of hours) {
      if (dayOffset === 0 && hour < wall.getUTCHours()) continue;
      for (const minute of minutes) {
        if (dayOffset === 0 && hour === wall.getUTCHours() && minute < wall.getUTCMinutes()) continue;
        const hit = new Date(day);
        hit.setUTCHours(hour, minute, 0, 0);
        return zonedToUtc(hit, timeZone);
      }
    }
  }
  return null;
}

/** 日 / 星期的匹配：同时被限定时按 OR（Vixie cron）。 */
function matchesDay(spec: CronSpec, date: number, weekday: number): boolean {
  const domHit = spec.daysOfMonth.has(date);
  const dowHit = spec.daysOfWeek.has(weekday);
  if (spec.domRestricted && spec.dowRestricted) return domHit || dowHit;
  if (spec.domRestricted) return domHit;
  if (spec.dowRestricted) return dowHit;
  return true;
}

/**
 * 某时刻在目标时区的墙上时间（用 Date 的 UTC 字段承载，读写一律走 getUTC / setUTC 系列方法）。
 */
function wallClockOf(date: Date, timeZone: string): Date {
  return new Date(date.getTime() + tzOffsetMs(date, timeZone));
}

/** 把目标时区的墙上时间换算回 UTC 时刻。 */
function zonedToUtc(wall: Date, timeZone: string): Date {
  const asUtc = Date.UTC(
    wall.getUTCFullYear(), wall.getUTCMonth(), wall.getUTCDate(),
    wall.getUTCHours(), wall.getUTCMinutes(), wall.getUTCSeconds(),
  );
  // 偏移先按猜测值求一次；夏令时切换附近再用修正后的偏移再算一次。
  const offset = tzOffsetMs(new Date(asUtc), timeZone);
  let utc = new Date(asUtc - offset);
  const corrected = tzOffsetMs(utc, timeZone);
  if (corrected !== offset) utc = new Date(asUtc - corrected);
  return utc;
}

/**
 * 目标时区在给定时刻的 UTC 偏移（毫秒）。
 *
 * 时区非法时返回 0（按 UTC 处理），不抛错——提醒仍能建立，只是时区退化成 UTC。
 */
export function tzOffsetMs(date: Date, timeZone: string): number {
  try {
    const dtf = new Intl.DateTimeFormat('en-US', {
      timeZone,
      hour12: false,
      year: 'numeric', month: '2-digit', day: '2-digit',
      hour: '2-digit', minute: '2-digit', second: '2-digit',
    });
    const parts = dtf.formatToParts(date);
    const get = (type: string) => Number(parts.find((p) => p.type === type)?.value ?? '0');
    const asUtc = Date.UTC(
      get('year'), get('month') - 1, get('day'),
      get('hour') % 24, get('minute'), get('second'),
    );
    return asUtc - Math.floor(date.getTime() / 1000) * 1000;
  } catch {
    return 0;
  }
}
