/**
 * 服务质量实时看板 —— 纯展示派生工具（无 Vue 依赖，供组件与单测共用）。
 *
 * 口径边界：
 *   · 各站点率值（T8 准时率 / 物流妥投率 / 不满意率）由后端逐站计算，天气分层只影响
 *     判档所用目标线，不影响率值本身；
 *   · 全站聚合率由汇总后的分子/分母统一重算，与后端/移动端同口径；
 *   · 达标站数逐站按命中的目标格经 targetCls() 判档，不绑全站单一阈值。
 */
import { num, pct, targetCls } from './service-quality-helpers.js';

/** 违规单 = 投诉 + 差评 + 索赔 + 物流责取消 + 提前点送达（与违规处罚下钻口径一致）。 */
export function violationOf(row) {
  return num(row.complaint) + num(row.bad_review) + num(row.claim)
    + num(row.cancel_liable) + num(row.early_delivered);
}

export const TONE_TEXT = {
  ok: '● 达标',
  warn: '▲ 预警',
  bad: '● 风险',
  deep: '● 严重',
  none: '— 未配置',
};

/** targetCls 的 is-* 类名 → 语义档位。 */
export function toneOfTargetCls(cls) {
  return String(cls || '').replace(/^is-/, '') || 'none';
}

/** 目标线判档 → 语义档位（目标未配置时落 none，不误判为风险）。 */
export function metricTone(value, tiers, direction, scores) {
  return toneOfTargetCls(targetCls(value, tiers, direction, scores));
}

/** 总得分 → 语义档位（与原型一致：≥90 达标 / ≥80 预警 / ≥70 风险 / 其余严重）。 */
export function scoreTone(score) {
  if (score == null || !Number.isFinite(Number(score))) return 'none';
  const s = Number(score);
  return s >= 90 ? 'ok' : s >= 80 ? 'warn' : s >= 70 ? 'bad' : 'deep';
}

/** 达标站数占比 → 语义档位（≥80% 达标 / ≥60% 预警 / 其余风险）。 */
export function ratioTone(ok, total) {
  if (!total) return 'none';
  const r = ok / total;
  return r >= 0.8 ? 'ok' : r >= 0.6 ? 'warn' : 'bad';
}

/** 汇总站点行：全站分子/分母聚合 + 按单量加权总得分 + 逐站达标计数。 */
export function summarizeRows(rows, tierScores = {}) {
  const list = rows || [];
  const sum = (key) => list.reduce((a, r) => a + num(r[key]), 0);
  const pushed = sum('pushed_order_volume');
  const completed = sum('delivery_completed');
  const t8 = sum('t8_timeout');
  const complaint = sum('complaint');
  const bad = sum('bad_review');
  const claim = sum('claim');
  const cancel = sum('cancel_liable');
  const early = sum('early_delivered');
  const violation = complaint + bad + claim + cancel + early;

  let weighted = 0;
  let weightedWeight = 0;
  const metricOk = { t8_ontime: 0, fulfill: 0, unsat: 0 };
  const metricDefs = [
    ['t8_ontime', 't8_ontime_rate', 't8_ontime_tiers', 'pos', 'ontime_rate'],
    ['fulfill', 'fulfillment_rate', 'fulfillment_tiers', 'pos', 'delivery_rate'],
    ['unsat', 'unsat_rate', 'unsat_tiers', 'neg', 'unsat_rate'],
  ];
  for (const r of list) {
    const w = num(r.pushed_order_volume);
    const s = num(r.total_score);
    if (r.total_score != null && Number.isFinite(Number(r.total_score)) && w > 0) {
      weighted += s * w;
      weightedWeight += w;
    }
    for (const [key, rate, tiers, direction, scoreKey] of metricDefs) {
      const scores = (r.tier_scores && r.tier_scores[scoreKey]) || tierScores[key] || tierScores.__all__;
      if (metricTone(r[rate], r[tiers], direction, scores) === 'ok') metricOk[key] += 1;
    }
  }
  return {
    stationCount: list.length,
    pushed, completed, t8, complaint, bad, claim, cancel, early, violation,
    score: weightedWeight > 0 ? weighted / weightedWeight : null,
    ontime: pct(completed - t8, completed),
    fulfill: pct(completed, completed + cancel + early * 2),
    unsat: pct(complaint * 5 + bad * 5 + claim, pushed),
    okCount: list.filter((r) => num(r.total_score) >= 90).length,
    metricOk,
  };
}

/** 站点行排序：风险优先（异常数降序，得分升序兜底）/ 得分 / 推单量 / T8 / 违规。 */
export function sortStations(rows, sort = 'risk') {
  const list = [...(rows || [])];
  const cmp = {
    risk: (a, b) => (violationOf(b) + num(b.t8_timeout)) - (violationOf(a) + num(a.t8_timeout))
      || num(a.total_score) - num(b.total_score),
    score: (a, b) => num(a.total_score) - num(b.total_score),
    pushed: (a, b) => num(b.pushed_order_volume) - num(a.pushed_order_volume),
    t8: (a, b) => num(b.t8_timeout) - num(a.t8_timeout),
    violation: (a, b) => violationOf(b) - violationOf(a),
  }[sort] || null;
  return cmp ? list.sort(cmp) : list;
}
