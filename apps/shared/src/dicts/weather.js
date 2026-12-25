/**
 * 天气等级字典 —— 前端共享层（web + mobile 共用，@shared/dicts/weather.js）。
 *
 * 「天气等级中文名 ↔ 英文键」的映射原先在 web（ServiceQualityBoard.vue /
 * service-quality-helpers.js）与 mobile（pages/monitor/index.vue）各抄一份，
 * 改一处忘另一处会让两个看板对不上同一批天气。
 *
 * 事实源：<repo>/config/assessment-rules.json 的 `weather` 数组 —— 它是
 * apps/api(NestJS) 与 services/compute(Python) 已经共用的跨语言业务规则契约
 * （见 services/compute/tests/test_assessment_rules_contract.py），
 * Python 侧的天气分层也取自同一份，故这里不再另抄一份名字。
 *
 * 相对路径说明：本文件位于 apps/shared/src/dicts/，仓库根在其上 4 层
 * （dicts → src → shared → apps → 仓库根）；web / mobile 的 Vite 都把仓库根
 * 放进了 server.fs.allow，故可安全引入仓库根的契约文件。
 */
import rules from '../../../../config/assessment-rules.json';

/** 天气等级定义（顺序即严重度顺序：正常 → 严重）。 */
export const WEATHER_LEVELS = rules.weather;

/** 严重度键序列（normal / light / moderate / severe）。 */
export const WEATHER_SEVERITIES = WEATHER_LEVELS.map((w) => w.key);

/** 中文等级名 → 英文键。 */
export const WEATHER_KEY_BY_NAME = Object.fromEntries(
  WEATHER_LEVELS.map((w) => [w.name, w.key]),
);

/** 中文等级名 → 严重度序号（正常天=0 … 严重恶天=3）。 */
export const WEATHER_RANK_BY_NAME = Object.fromEntries(
  WEATHER_LEVELS.map((w, i) => [w.name, i]),
);

/** 英文键 → 严重度序号。 */
export const WEATHER_RANK_BY_KEY = Object.fromEntries(
  WEATHER_LEVELS.map((w, i) => [w.key, i]),
);

/**
 * 英文键 → Element Plus 标签类型（纯展示口径，不参与任何计算）。
 * 以键为准而非中文名，避免名字表在两处维护。
 */
export const WEATHER_TAG_BY_KEY = {
  normal: 'success',
  light: 'info',
  moderate: 'warning',
  severe: 'danger',
};

/** 天气等级中文名 → 英文键；未知返回 undefined。 */
export function weatherKeyOf(level) {
  return WEATHER_KEY_BY_NAME[String(level ?? '')];
}

/** 天气等级中文名 → Element Plus 标签类型；未知等级按 'info'（与历史行为一致）。 */
export function weatherTagType(level) {
  const key = weatherKeyOf(level);
  return (key && WEATHER_TAG_BY_KEY[key]) || 'info';
}
