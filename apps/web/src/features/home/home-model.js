// 首页业务模型：把「今日运营巡检」的指标口径收敛为纯函数，与后端/services/compute 保持一致。
// 口径事实源：services/compute/analytics/domains/assessment/board.py、standard/station_report.py、
// config/assessment-rules.json、apps/mobile/src/pages/index/index.vue。

const ROLE_TXT = { admin: '管理员', station: '站长', manager: '主管', staff: '成员' };
const WEEKDAYS = ['星期日', '星期一', '星期二', '星期三', '星期四', '星期五', '星期六'];
const pad = (n) => String(n).padStart(2, '0');

export const num = (v) => {
  const n = Number(v);
  return Number.isFinite(n) ? n : 0;
};
export const pct = (a, b) => (b > 0 ? (a / b) * 100 : null);
export const fmtRate = (v, digits = 2) => (v == null ? '—' : `${Number(v.toFixed(digits))}%`);
export const fmtInt = (v) => (v == null ? '—' : num(v).toLocaleString('zh-CN'));

/** 后端所有归属日采用北京时间（UTC+8）自然日，与移动端 loadMonitorPreview 同口径。 */
export function beijingToday(nowMs = Date.now()) {
  return new Date(nowMs + 8 * 3600 * 1000).toISOString().slice(0, 10);
}

export function shortTime(s) {
  return s ? String(s).slice(5, 16).replace('T', ' ') : '';
}

export function greet(nowMs = Date.now()) {
  const h = new Date(nowMs + 8 * 3600 * 1000).getUTCHours();
  return h < 6 ? '夜深了' : h < 11 ? '早上好' : h < 13 ? '中午好' : h < 18 ? '下午好' : '晚上好';
}

export function formatDate(nowMs = Date.now()) {
  const d = new Date(nowMs + 8 * 3600 * 1000);
  return `${d.getUTCFullYear()}年${d.getUTCMonth() + 1}月${d.getUTCDate()}日 ${WEEKDAYS[d.getUTCDay()]}`;
}

export function roleText(role) {
  return ROLE_TXT[role] || '成员';
}

/**
 * 汇总服务质量看板站点行的今日核心指标。
 * 口径与 ServiceQualityBoard.vue 的 agg / mobile 首页完全一致：
 *   违规单 = 投诉 + 差评 + 索赔（仅成立违规）
 *   T8准时率 = (完成 - T8超时) / 完成
 *   不满意率 = (投诉×5 + 差评×5 + 索赔) / 推配送单量
 *   物流妥投率 = 完成 / (完成 + 物流责取消 + 提前点送达×2)
 *   单均复合超时时长 = 按完成单量加权平均
 */
export function summarizeAssessment(rows = [], meta = {}) {
  const list = Array.isArray(rows) ? rows : [];
  const active = list.filter((r) => r && num(r.pushed_order_volume) > 0);
  const src = active.length ? active : list;
  const sum = (k) => src.reduce((a, r) => a + num(r[k]), 0);
  const pushed = sum('pushed_order_volume');
  const completed = sum('delivery_completed');
  const t8 = sum('t8_timeout');
  const complaint = sum('complaint');
  const bad = sum('bad_review');
  const claim = sum('claim');
  const cancel = sum('cancel_liable');
  const early = sum('early_delivered');
  const compoundWeight = src.reduce((a, r) => a + num(r.avg_compound_overtime_sec) * num(r.delivery_completed), 0);
  return {
    pushed, completed, t8, complaint, bad, claim, cancel, early,
    violation: complaint + bad + claim,
    ontime: pct(completed - t8, completed),
    unsat: pct(complaint * 5 + bad * 5 + claim, pushed),
    fulfill: pct(completed, completed + cancel + early * 2),
    avgCompoundOvertime: completed > 0 ? compoundWeight / completed : null,
    stationCount: src.length,
    fetchedAt: meta.fetched_at || '',
    dataStatus: meta.data_status || '',
    partial: list.some((r) => r && r.data_status === 'partial'),
  };
}

/** 站点巡检行：按风险（T8超时 + 违规单）降序，异常站点置顶。 */
export function stationRows(rows = []) {
  return (Array.isArray(rows) ? rows : [])
    .filter((r) => r && r.team_id)
    .map((r) => {
      const pushed = num(r.pushed_order_volume);
      const completed = num(r.delivery_completed);
      const t8 = num(r.t8_timeout);
      const violation = num(r.complaint) + num(r.bad_review) + num(r.claim);
      return {
        teamId: r.team_id,
        teamName: r.team_name || r.team_id,
        pushed, completed, t8, violation,
        ontime: pct(completed - t8, completed),
        score: r.total_score == null ? null : Number(r.total_score),
        weatherLevel: r.weather_level || '',
        weatherKey: r.weather_key || '',
        partial: r.data_status === 'partial',
        risk: t8 + violation,
      };
    })
    .sort((a, b) => b.risk - a.risk || b.pushed - a.pushed);
}

/** 汇总标准达成站点报表（station-report，单日口径）。 */
export function summarizeStandard(rows = [], meta = {}) {
  const list = Array.isArray(rows) ? rows : [];
  const sum = (k) => list.reduce((a, r) => a + num(r[k]), 0);
  const scaleTarget = sum('scale_target');
  const scheduled = sum('scheduled_num');
  const achieved = sum('achieved_num');
  const expected = sum('expected_achievable_num');
  return {
    scaleTarget, scheduled, achieved, expected,
    threshold: sum('threshold_count'),
    cap: sum('cap_count'),
    scheduleRate: pct(scheduled, scaleTarget),
    achievedRate: pct(achieved, scaleTarget),
    expectedRate: pct(expected, scaleTarget),
    stationCount: list.length,
    dataTime: meta.data_time || '',
    stations: list
      .filter((r) => r && r.team_id)
      .map((r) => ({
        teamId: r.team_id,
        teamName: r.team_name || r.team_id,
        achievedRate: pct(num(r.achieved_num), num(r.scale_target)),
        achieved: num(r.achieved_num),
        scaleTarget: num(r.scale_target),
      }))
      .sort((a, b) => (a.achievedRate ?? 999) - (b.achievedRate ?? 999)),
  };
}

/** 汇总 /api/state 下发的运行快照（60 条上限）。 */
export function summarizeRuns(history = [], queuedIds = [], current = null) {
  const list = Array.isArray(history) ? history : [];
  return {
    total: list.length,
    success: list.filter((h) => h.status === 'success').length,
    failed: list.filter((h) => h.status === 'failed').length,
    active: (Array.isArray(queuedIds) ? queuedIds.length : 0) + (current ? 1 : 0),
    recent: list.slice(0, 3),
  };
}

/** 汇总 /api/cron/auto-runs 的今日统计与下次执行。 */
export function summarizeAutoRuns(data) {
  const s = (data && data.stats) || {};
  const n = (v) => num(v);
  const next = data && data.next && data.next.remind_at
    ? { time: String(data.next.remind_at).replace('T', ' ').slice(0, 16), title: data.next.title || '' }
    : null;
  return {
    success: n(s.success),
    failed: n(s.failed),
    running: n(s.running),
    retrying: n(s.retrying),
    active: n(s.running) + n(s.retrying),
    next,
  };
}
