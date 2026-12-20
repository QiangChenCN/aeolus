/**
 * 日志级别筛选（对齐 LangBot 的 BotLogListComponent）。
 *
 * LangBot 的级别取值：debug / info / warning / error；
 * 显示名是硬编码的英文大写（ERROR / WARNING / INFO / DEBUG），不走 i18n。
 * 默认选中 info + warning + error（不选 debug）；一个都不选等价于显示全部。
 */

/** 级别清单：顺序与 LangBot 一致（错误在最前）。 */
export const LOG_LEVELS = [
  { value: 'error', label: 'ERROR' },
  { value: 'warning', label: 'WARNING' },
  { value: 'info', label: 'INFO' },
  { value: 'debug', label: 'DEBUG' },
];

/** 默认选中的级别（对齐 LangBot 的 useState(['info','warning','error'])）。 */
export const DEFAULT_LOG_LEVELS = ['info', 'warning', 'error'];

/** 按级别过滤事件；未选任何级别时返回全部（对齐 LangBot 的 filteredLogs）。 */
export function filterEventsByLevel(events, levels) {
  const list = Array.isArray(events) ? events : [];
  const picked = Array.isArray(levels) ? levels : [];
  if (!picked.length) return list;
  return list.filter((e) => picked.includes(e?.level));
}

/**
 * 筛选按钮上的文案（对齐 LangBot 的 getDisplayText）。
 *
 * - 一个都没选 → 选择级别
 * - 全选 → 全部级别
 * - 选了 3 个及以上 → N 个级别已选
 * - 否则 → 列出选中的级别名
 */
export function logLevelFilterLabel(levels) {
  const picked = Array.isArray(levels) ? levels : [];
  if (!picked.length) return '选择级别';
  if (picked.length >= LOG_LEVELS.length) return '全部级别';
  if (picked.length >= 3) return `${picked.length} 个级别已选`;
  return LOG_LEVELS
    .filter((l) => picked.includes(l.value))
    .map((l) => l.label)
    .join(', ');
}

/** 级别对应的标签色（error 红 / warning 橙 / info 蓝 / debug 灰）。 */
export function logLevelTagType(level) {
  switch (level) {
    case 'error': return 'danger';
    case 'warning': return 'warning';
    case 'info': return 'primary';
    default: return 'info';
  }
}

/** 日志卡片折叠时的正文长度（对齐 LangBot 的 SHORT_TEXT_LIMIT）。 */
export const LOG_TEXT_LIMIT = 120;

/** 把后端 BotLog 或诊断事件统一成 LangBot 的 BotLog 形状。 */
export function normalizeBotLogs(logs) {
  return (Array.isArray(logs) ? logs : []).map((log, i) => {
    const ts = Number(log?.timestamp ?? (log?.ts ? Date.parse(log.ts) / 1000 : 0));
    const text = String(log?.text ?? log?.message ?? '');
    return {
      seq_id: Number(log?.seq_id ?? log?.seqId ?? i),
      timestamp: Number.isFinite(ts) ? ts : 0,
      level: String(log?.level || 'info'),
      text,
      message_session_id: String(log?.message_session_id ?? log?.sessionId ?? ''),
      metadata: log?.metadata ?? log?.detail ?? null,
      images: Array.isArray(log?.images) ? log.images : [],
    };
  });
}

/** 只有正文过长或带图片时才显示「详情/收起」（对齐 LangBot）。 */
export function needsLogExpand(log) {
  const text = String(log?.text || '');
  return text.length > LOG_TEXT_LIMIT || (log?.images || []).length > 0;
}

/** 折叠时截断正文并追加省略号。 */
export function logCardText(log, expanded = false) {
  const text = String(log?.text || '');
  return expanded || text.length <= LOG_TEXT_LIMIT ? text : `${text.slice(0, LOG_TEXT_LIMIT)}...`;
}

/** 卡片时间：今天 HH:mm / 昨天 HH:mm / 本月 M月D日 / 更久之前（对齐 BotLogCard）。 */
export function formatLogTime(timestamp) {
  const n = Number(timestamp);
  if (!n) return '—';
  const date = new Date(n * 1000);
  const now = new Date();
  if (Number.isNaN(date.getTime())) return '—';
  const p = (v) => String(v).padStart(2, '0');
  const hm = `${p(date.getHours())}:${p(date.getMinutes())}`;
  const sameDay = (a, b) => a.toDateString() === b.toDateString();
  if (sameDay(date, now)) return hm;
  const yesterday = new Date(now);
  yesterday.setDate(yesterday.getDate() - 1);
  if (sameDay(date, yesterday)) return `昨天 ${hm}`;
  if (date.getFullYear() === now.getFullYear()) return `${date.getMonth() + 1}月${date.getDate()}日`;
  return '更久之前';
}
