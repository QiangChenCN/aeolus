/**
 * 服务质量看板 —— 纯展示/评分工具（实时视图与历史视图共用）。
 *
 * 这两个视图此前各抄了一份（约 600 行脚本 94% 重合），改一处忘另一处就会让
 * 实时/历史两个看板对不上。此处只放「无响应式依赖、全部入参显式传入」的纯函数；
 * 依赖 ref/computed 的聚合逻辑仍留在各视图内。
 *
 * 注意：scoreOf 是前端唯一打分入口，其分段线性插值口径必须与 Python 侧
 * score_metric 保持一致；一致性由 config/tier-score-cases.json 双向夹具锁定。
 *
 * 天气等级字典（中文名 ↔ 英文键 / 严重度 / 标签色）统一取自 @shared/dicts/weather.js
 * （事实源 config/assessment-rules.json），web 与 mobile 共用同一份。
 */

import {
  WEATHER_KEY_BY_NAME,
  WEATHER_RANK_BY_NAME,
  WEATHER_SEVERITIES,
  WEATHER_TAG_BY_KEY,
  weatherTagType,
} from '@shared/dicts/weather.js';

export function num(x) { const n = Number(x); return Number.isFinite(n) ? n : 0; }
export function pct(n, d) { return d > 0 ? (n / d) * 100 : null; }

export function cardFmt(v, c) {
  if (c.none) return '—';
  const n = Number(v);
  if (!Number.isFinite(n)) return '—';
  return c.digits > 0 ? String(Number(n.toFixed(c.digits))) : String(n);
}

/** 比率列排序：null 永远排最后（无论升/降序）。 */
export function rateSort(key) {
  return (a, b) => {
    const va = a[key], vb = b[key];
    if (va == null && vb == null) return 0;
    if (va == null) return 1;
    if (vb == null) return -1;
    return va - vb;
  };
}

/** 比率展示：最多 digits 位小数，超出截断、不足按实际显示、不补零。 */
export function fmtRate(v, digits = 3) {
  if (v == null) return '—';
  const n = Number(v);
  return Number.isFinite(n) ? String(Number(n.toFixed(digits))) + '%' : (v + '%');
}
export function fmtMin(v) { return v == null ? '—' : v; }

export function scoreBelowFull(v) {
  const n = Number(v);
  return v != null && Number.isFinite(n) && n < 100;
}

export const WEATHER_TAG = Object.fromEntries(
  Object.entries(WEATHER_KEY_BY_NAME).map(([name, key]) => [name, WEATHER_TAG_BY_KEY[key]]),
);
export const WEATHER_RANK = WEATHER_RANK_BY_NAME;
export const WEATHER_SEVERITY = WEATHER_SEVERITIES;

/** 严重度序号：前 4 档固定键按序排，第 5 档起 wx4/wx5/…；未知键 -1（null 沉底）。 */
export function weatherSeverityRank(key) {
  const i = WEATHER_SEVERITY.indexOf(key);
  if (i >= 0) return i;
  const m = /^wx(\d+)$/.exec(String(key || ''));
  return m ? 4 + Number(m[1]) : -1;
}
export { weatherTagType };
export function weatherRank(r) {
  const fixed = WEATHER_RANK[r.weather_level];
  if (fixed != null) return fixed;
  return weatherSeverityRank(r.weather_key);
}
export function weatherSort(a, b) {
  const ra = weatherRank(a), rb = weatherRank(b);
  if (ra == null && rb == null) return 0;
  if (ra == null) return 1;
  if (rb == null) return -1;
  return ra - rb;
}

export function fmtRatio(v) {
  const n = Number(v);
  if (!Number.isFinite(n)) return v;
  return n.toFixed(2);
}
export function adverseRatioCls(v) {
  if (v >= 35) return 'dv-ratio-danger';
  if (v > 10) return 'dv-ratio-warn';
  return 'dv-ratio-ok';
}

const textWidthCache = new Map();
export function measureTextWidth(text) {
  if (textWidthCache.has(text)) return textWidthCache.get(text);
  const cs = getComputedStyle(document.documentElement);
  const fam = cs.getPropertyValue('--el-font-family') || 'inherit';
  const size = cs.getPropertyValue('--el-font-size-base') || '14px';
  const span = document.createElement('span');
  span.style.cssText = 'position:absolute;visibility:hidden;white-space:nowrap;'
    + 'font-family:' + fam + ';font-size:' + size + ';';
  span.textContent = text;
  document.body.appendChild(span);
  const w = span.getBoundingClientRect().width;
  document.body.removeChild(span);
  textWidthCache.set(text, w);
  return w;
}

/**
 * 档位配置 → 打分锚点 [(score, threshold)]（score 升序）。
 * 与 Python `cell_anchors` 严格同口径：
 *   · 档位列表来自 scores（数组或 {tierKey: score}）；旧缓存无 scores 但格子键集
 *     恰为 t0/t60/t100 时，按历史默认 0/60/100 推断（同 Python `_legacy_tier_list`）；
 *   · 任一已配置档位在格子里缺阈值 → 不可打分；相邻阈值相等 → 退化不可插值；
 *   · 阈值须为有限非负数（同 Python `_num`）。
 * direction 不再单独参与：阈值随 score 的单调方向已隐含在锚点顺序里。
 */
function normAnchorList(cell, scores) {
  if (!cell || typeof cell !== 'object' || Array.isArray(cell)) return [];
  let list = [];
  if (Array.isArray(scores) && scores.length) {
    list = scores;
  } else if (scores && typeof scores === 'object') {
    list = Object.entries(scores).map(([key, score]) => ({ key, score }));
  } else {
    const keys = Object.keys(cell);
    if (keys.length && keys.every((k) => k === 't0' || k === 't60' || k === 't100')) {
      list = [{ key: 't0', score: 0 }, { key: 't60', score: 60 }, { key: 't100', score: 100 }];
    }
  }
  if (!list.length) return [];
  const anchors = [];
  for (const t of list) {
    const key = t && t.key != null ? String(t.key) : '';
    if (!key) return [];
    const raw = cell[key];
    if (raw === null || raw === undefined || raw === '') return [];
    const thr = Number(raw);
    if (!Number.isFinite(thr) || thr < 0) return [];
    const score = Number(t && t.score);
    if (!Number.isFinite(score)) return [];
    anchors.push({ score, thr });
  }
  if (anchors.length < 2) return [];
  anchors.sort((a, b) => a.score - b.score);
  for (let i = 1; i < anchors.length; i++) {
    if (anchors[i].thr === anchors[i - 1].thr) return [];
  }
  return anchors;
}

/** 达成值 → 得分（分段线性）。与 Python `score_metric` 同口径；不可打分返回 null。 */
export function scoreOf(value, cell, scores) {
  if (value === null || value === undefined) return null;
  const v = Number(value);
  if (!Number.isFinite(v)) return null;
  const anchors = normAnchorList(cell, scores);
  if (!anchors.length) return null;
  const lo = anchors[0];
  const hi = anchors[anchors.length - 1];
  if ((lo.thr < hi.thr && v <= lo.thr) || (lo.thr > hi.thr && v >= lo.thr)) return lo.score;
  if ((lo.thr < hi.thr && v >= hi.thr) || (lo.thr > hi.thr && v <= hi.thr)) return hi.score;
  for (let i = 1; i < anchors.length; i++) {
    const a = anchors[i - 1];
    const b = anchors[i];
    if (Math.min(a.thr, b.thr) <= v && v <= Math.max(a.thr, b.thr)) {
      return a.score + (b.score - a.score) * (v - a.thr) / (b.thr - a.thr);
    }
  }
  return hi.score;
}

/**
 * 达成列着色：先由 scoreOf 算出与 Python 同口径的得分，再按档位锚点着色。
 * direction 保留在原调用签名中但不再参与计算（阈值顺序即方向）。
 */
export function targetCls(value, tiers, direction, scores) {
  const s = scoreOf(value, tiers, scores);
  if (s === null) return 'is-none';
  const anchors = normAnchorList(tiers, scores);
  const top = anchors[anchors.length - 1].score;
  const second = anchors[anchors.length - 2].score;
  const lowest = anchors[0].score;
  if (s >= top - 1e-9) return 'is-ok';
  if (s >= second - 1e-9) return 'is-warn';
  return s > lowest + 1e-9 ? 'is-bad' : 'is-deep';
}

export function todayYmd() {
  return new Date(Date.now() + 8 * 3600 * 1000).toISOString().slice(0, 10);
}
