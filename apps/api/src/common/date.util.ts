/**
 * 北京时间（UTC+8）日期时间工具 —— 全后端唯一实现。
 *
 * 此前 nowStamp / todayYmd / beijingNowStr / currentMonth 在 config.service、
 * raw-cache、delivery-store、operation-log 等多处各抄一份，口径漂移风险高。
 * 统一收敛到此处；所有输出均与 Python `datetime` 的 +8 时区口径一致。
 */
const BJ_OFFSET_MS = 8 * 3600 * 1000;

function parts(d: Date): {
  y: string; mo: string; day: string; h: string; mi: string; s: string;
} {
  const x = new Date(d.getTime() + BJ_OFFSET_MS);
  const p = (n: number) => String(n).padStart(2, '0');
  return {
    y: String(x.getUTCFullYear()),
    mo: p(x.getUTCMonth() + 1),
    day: p(x.getUTCDate()),
    h: p(x.getUTCHours()),
    mi: p(x.getUTCMinutes()),
    s: p(x.getUTCSeconds()),
  };
}

/** 北京时间 `YYYY-MM-DD HH:mm:ss`（毫秒取整到秒）。 */
export function beijingNowStr(now: Date = new Date()): string {
  const p = parts(now);
  return `${p.y}-${p.mo}-${p.day} ${p.h}:${p.mi}:${p.s}`;
}

/** nowStamp 别名：与 beijingNowStr 完全等价，保留名称兼容历史调用点。 */
export function nowStamp(now: Date = new Date()): string {
  return beijingNowStr(now);
}

/** 北京时间 `YYYY-MM-DDTHH:mm:ss+08:00`（ISO 8601 带时区）。 */
export function nowIso(now: Date = new Date()): string {
  const p = parts(now);
  return `${p.y}-${p.mo}-${p.day}T${p.h}:${p.mi}:${p.s}+08:00`;
}

/** 北京时间当天 `YYYY-MM-DD`。 */
export function todayYmd(now: Date = new Date()): string {
  const p = parts(now);
  return `${p.y}-${p.mo}-${p.day}`;
}

/** 北京时间当前月份 `YYYY-MM`。 */
export function currentMonth(now: Date = new Date()): string {
  const p = parts(now);
  return `${p.y}-${p.mo}`;
}
