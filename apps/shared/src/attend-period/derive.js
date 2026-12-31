/**
 * 排班出勤看板的跨端派生计算（纯函数，无 UI / 运行时依赖）。
 * Web 与 Mobile 共用同一口径，避免两端各写一份导致数据含义漂移。
 *
 * 数据源：GET /api/attend-period/dataset 的 dataset 三块：
 *   time_period / station_data / rider_detail
 */

export function toNum(x) {
  const n = Number(x);
  return Number.isFinite(n) ? n : 0;
}

export function pct(n, d) {
  return d > 0 ? Math.round((n / d) * 1000) / 10 : null;
}

export function round1(n) {
  return Math.round((Number(n) || 0) * 10) / 10;
}

/* 时长格式化：xx小时xx分钟 */
export function fmtDur(sec) {
  const s = Math.trunc(sec || 0);
  const h = Math.floor(s / 3600);
  const m = Math.floor((s % 3600) / 60);
  return `${h}小时${m}分钟`;
}

/* 精确到秒的时长（实时看板明细用，不做四舍五入） */
export function fmtDurSec(sec) {
  const s = Math.max(0, Math.floor(toNum(sec)));
  const h = Math.floor(s / 3600);
  const m = Math.floor((s % 3600) / 60);
  const ss = s % 60;
  return `${h}小时${m}分钟${ss}秒`;
}

/* 北京时间展示：fetched_at 带 +08:00 偏移，统一按 UTC+8 解析 */
export function fmtBJ(v) {
  if (!v) return '—';
  const s = String(v);
  const m = s.match(/^(\d{4})-(\d{2})-(\d{2})[T ](\d{2}):(\d{2}):(\d{2})/);
  if (!m) return s;
  const [, y, mo, d, h, mi, sec] = m;
  const offset = s.match(/([+-])(\d{2}):(\d{2})$/) || (/Z$/i.test(s) ? ['Z', '+', '00', '00'] : null);
  if (offset) {
    const sign = offset[1] === '-' ? -1 : 1;
    const diffMin = sign * (Number(offset[2]) * 60 + Number(offset[3])) - 8 * 60;
    if (diffMin !== 0) {
      const t = Date.UTC(+y, +mo - 1, +d, +h, +mi, +sec) - diffMin * 60000;
      const b = new Date(t);
      const p = (n) => String(n).padStart(2, '0');
      return `${b.getUTCFullYear()}-${p(b.getUTCMonth() + 1)}-${p(b.getUTCDate())} ${p(b.getUTCHours())}:${p(b.getUTCMinutes())}:${p(b.getUTCSeconds())}`;
    }
  }
  return `${y}-${mo}-${d} ${h}:${mi}:${sec}`;
}

/* 北京时间自然日 / 分钟数：不依赖浏览器本地时区 */
export function bjClock(nowMs = Date.now()) {
  const d = new Date(nowMs + 8 * 3600 * 1000);
  return { day: d.toISOString().slice(0, 10), min: d.getUTCHours() * 60 + d.getUTCMinutes() };
}

export function todayStr(nowMs = Date.now()) {
  return bjClock(nowMs).day;
}

export function shiftYmd(days, nowMs = Date.now()) {
  return new Date(nowMs + 8 * 3600 * 1000 + days * 24 * 3600 * 1000).toISOString().slice(0, 10);
}

export function rateClass(rate) {
  if (rate == null) return 'is-none';
  if (rate >= 100) return 'is-ok';
  if (rate >= 80) return 'is-warn';
  return 'is-bad';
}

export function achClass(achieved) {
  if (achieved === true) return 'is-ok';
  if (achieved === false) return 'is-bad';
  return 'is-none';
}

/* 反馈表与时段明细的对齐键：站点 × 骑手 × 时段 */
export function feedbackKey(teamId, riderId, timeCode) {
  return JSON.stringify([String(teamId ?? ''), String(riderId ?? ''), String(timeCode ?? '')]);
}

/* 在线状态：1 上班 / 2 小休 / 3 下班 / 4 申请小休 / 5 申请下班 */
export function workStatusInfo(ws) {
  if (ws === 2) return { text: '小休', cls: 'is-rest', tagType: 'warning' };
  if (ws === 3) return { text: '下班', cls: 'is-offline', tagType: 'danger' };
  if (ws === 1) return { text: '上班', cls: 'is-online', tagType: 'success' };
  if (ws === 4 || ws === 5) return { text: ws === 4 ? '申请小休' : '申请下班', cls: 'is-leave', tagType: 'primary' };
  return { text: '-', cls: 'is-mute', tagType: 'info' };
}

export function hmMin(v) {
  if (v == null || v === '') return null;
  const a = String(v).split(':');
  if (a.length < 2) return null;
  const h = Number(a[0]);
  const m = Number(a[1]);
  return Number.isFinite(h) && Number.isFinite(m) ? h * 60 + m : null;
}

/* 时段时序：done / running / not_started + 剩余分钟数（跨日时段按次日结束处理） */
export function timing(p, { nowMs = Date.now(), date = '' } = {}) {
  const s = hmMin(p?.start_time);
  const e = hmMin(p?.end_time);
  if (s == null || e == null) return { run: 'done', remain: 0, span: 0 };
  const cross = e <= s;
  const span = cross ? (1440 - s) + e : e - s;
  const clock = bjClock(nowMs);
  const sel = String(date || '').slice(0, 10);
  let run, elapsed;
  if (sel && sel < clock.day) {
    run = 'done'; elapsed = span;
  } else if (sel && sel > clock.day) {
    run = 'not_started'; elapsed = 0;
  } else if (cross) {
    run = clock.min >= s ? 'running' : 'not_started';
    elapsed = run === 'running' ? Math.min(span, Math.max(0, clock.min - s)) : 0;
  } else if (clock.min >= e) {
    run = 'done'; elapsed = span;
  } else if (clock.min >= s) {
    run = 'running'; elapsed = Math.min(span, Math.max(0, clock.min - s));
  } else {
    run = 'not_started'; elapsed = 0;
  }
  return { run, remain: Math.max(0, span - elapsed), span, cross };
}

export function remainText(remainMin) {
  const m = Math.max(0, Math.round(remainMin || 0));
  return m >= 60 ? `${Math.floor(m / 60)}小时${m % 60}分` : `${m}分钟`;
}

/* 单骑手单时段状态：预估只看有效在线时长，单量仅展示不参与判定。
   后端 cell.achieved 是单量 + 时长双达标口径；时长要求为 0 视为免考核。 */
export function riderStatus(cell, p, info) {
  if (info.run === 'not_started') return { key: 'not_started', text: '未开始', tone: 'mute' };
  if (!cell || !cell.scheduled) return { key: 'unscheduled', text: '未排班', tone: 'mute' };
  if (cell.configured === false) return { key: 'unconfigured', text: '未配置', tone: 'mute' };
  if (cell.achieved === true) return { key: 'achieved', text: '达标', tone: 'done' };
  if (info.run === 'done') return { key: 'missed', text: '不可达标', tone: 'bad' };
  const reqSec = Math.max(0, toNum(p?.online_req_h) || 0) * 3600;
  const doneSec = cell.online_sec == null ? 0 : Math.max(0, toNum(cell.online_sec));
  return (reqSec <= 0 || doneSec + info.remain * 60 + 0.5 >= reqSec)
    ? { key: 'projected', text: '预估可达标', tone: 'project' }
    : { key: 'impossible', text: '不可达标', tone: 'bad' };
}

function sumMetric(stationRows, tc, key) {
  let n = 0;
  let has = false;
  for (const sr of stationRows || []) {
    const m = (sr.metrics || {})[tc] || {};
    if (m[key] == null) continue;
    has = true;
    n += toNum(m[key]);
  }
  return has ? n : null;
}

export function targetOf(stationRows, tc) { return sumMetric(stationRows, String(tc), 'target'); }
export function scheduledOf(stationRows, tc) { return sumMetric(stationRows, String(tc), 'scheduled'); }

/* 时段卡片：目标 / 排班取站点 metrics，骑手状态汇总取 rider_detail */
export function buildPeriodCards(stationRows, riderRows, periods, ctx) {
  return (periods || [])
    .filter((p) => !p.is_full_day && String(p.time_code) !== '9999')
    .map((p) => {
      const info = timing(p, ctx);
      const tc = String(p.time_code);
      const target = targetOf(stationRows, tc);
      let achievedN = 0, projectedN = 0, badN = 0;
      for (const r of riderRows || []) {
        const st = riderStatus((r.cells || {})[tc], p, info);
        if (st.key === 'achieved') achievedN++;
        else if (st.key === 'projected') projectedN++;
        else if (st.key === 'impossible' || st.key === 'missed') badN++;
      }
      const shown = info.run === 'running' ? achievedN + projectedN : achievedN;
      const scheduled = scheduledOf(stationRows, tc);
      const rate = pct(shown, scheduled);
      const targetRate = pct(shown, target);
      return {
        ...p, run: info.run, remain: info.remain, span: info.span,
        target, scheduled, achievedN, projectedN, badN,
        shown, rate, rateShown: rate == null ? null : Math.min(100, rate),
        // 双率口径：排班达成率 = shown / 排班，目标达成率 = shown / 目标；
        // 原 rate / rateShown 保留为排班率别名，移动端与既有调用不受影响。
        schedRate: rate, schedRateShown: rate == null ? null : Math.min(100, rate),
        targetRate, targetRateShown: targetRate == null ? null : Math.min(100, targetRate),
      };
    });
}

/* 站点实时在线（在线 = workStatus ∉ {2 小休, 3 下班}），按在线率升序 */
export function buildStationOnlineCards(stationRows, riderRows, tc) {
  const byTeam = new Map();
  for (const sr of stationRows || []) {
    byTeam.set(String(sr.team_id), {
      team_id: String(sr.team_id), team_name: sr.team_name,
      sched: 0, online: 0, rest: 0, offline: 0, restDeliv: 0, offlineDeliv: 0,
    });
  }
  for (const r of riderRows || []) {
    const g = byTeam.get(String(r.team_id));
    if (!g) continue;
    const cell = (r.cells || {})[String(tc)];
    if (!cell || !cell.scheduled) continue;
    g.sched++;
    const ws = cell.work_status;
    const hasDeliv = toNum(cell.delivery_order) > 0;
    if (ws === 2) { g.rest++; if (hasDeliv) g.restDeliv++; }
    else if (ws === 3) { g.offline++; if (hasDeliv) g.offlineDeliv++; }
    else g.online++;
  }
  return [...byTeam.values()].map((g) => {
    const rate = pct(g.online, g.sched);
    return {
      ...g, notOnline: g.rest + g.offline, rate,
      tone: rate == null ? '' : rate < 60 ? 'is-bad' : rate < 80 ? 'is-warn' : '',
    };
  }).sort((a, b) => (a.rate ?? Infinity) - (b.rate ?? Infinity));
}

/* 全局实时在线概况 */
export function buildOnlineStats(riderRows, tc) {
  let sched = 0, online = 0, rest = 0, offline = 0, offlineDeliv = 0;
  for (const r of riderRows || []) {
    const cell = (r.cells || {})[String(tc)];
    if (!cell || !cell.scheduled) continue;
    sched++;
    const ws = cell.work_status;
    if (ws === 2) rest++;
    else if (ws === 3) {
      offline++;
      if (toNum(cell.delivery_order) > 0) offlineDeliv++;
    } else online++;
  }
  return { sched, online, rest, offline, offlineDeliv, notOnline: rest + offline, rate: pct(online, sched) };
}

/* 站点预估达成：以有效在线时长口径逐站汇总骑手状态 */
export function buildStationAchievementCards(stationRows, riderRows, p, info) {
  const tc = String(p.time_code);
  const byTeam = new Map();
  for (const sr of stationRows || []) {
    byTeam.set(String(sr.team_id), {
      team_id: String(sr.team_id), team_name: sr.team_name,
      target: (sr.metrics || {})[tc]?.target ?? null,
      scheduled: (sr.metrics || {})[tc]?.scheduled ?? null,
      achievedN: 0, projectedN: 0, badN: 0,
    });
  }
  for (const r of riderRows || []) {
    const g = byTeam.get(String(r.team_id));
    if (!g) continue;
    const st = riderStatus((r.cells || {})[tc], p, info);
    if (st.key === 'achieved') g.achievedN++;
    else if (st.key === 'projected') g.projectedN++;
    else if (st.key === 'impossible' || st.key === 'missed') g.badN++;
  }
  return [...byTeam.values()].map((g) => {
    const shown = info.run === 'running' ? g.achievedN + g.projectedN : g.achievedN;
    const rate = pct(shown, g.target || g.scheduled);
    const schedRate = pct(shown, g.scheduled);
    const targetRate = pct(shown, g.target);
    return {
      ...g, rate, rateShown: rate == null ? null : Math.min(100, rate),
      schedRate, schedRateShown: schedRate == null ? null : Math.min(100, schedRate),
      targetRate, targetRateShown: targetRate == null ? null : Math.min(100, targetRate),
    };
  }).sort((a, b) => (a.rateShown ?? Infinity) - (b.rateShown ?? Infinity));
}

/* 骑手明细行：按选中时段展开，附时长进度；默认按异常优先排序 */
export function buildRiderDetailRows(riderRows, p, info, orderSort = '') {
  const tc = String(p.time_code);
  const reqSec = Math.max(0, toNum(p.online_req_h) || 0) * 3600;
  const remainSec = info.run === 'running' ? info.remain * 60 : 0;
  return (riderRows || []).filter((r) => {
    const cell = (r.cells || {})[tc] || {};
    return cell.scheduled === true || (cell.orders != null && toNum(cell.orders) > 0);
  }).map((r) => {
    const cell = (r.cells || {})[tc] || {};
    const status = riderStatus(cell, p, info);
    const doneSec = cell.online_sec == null ? null : Math.max(0, toNum(cell.online_sec));
    const donePct = reqSec > 0 && doneSec != null ? Math.min(100, doneSec / reqSec * 100) : (status.key === 'achieved' ? 100 : 0);
    const potentialPct = reqSec > 0 ? Math.min(100, ((doneSec || 0) + remainSec) / reqSec * 100) : donePct;
    const orders = cell.orders;
    const orderTarget = toNum(p.orders_req);
    return {
      rider_id: r.rider_id, rider_name: r.rider_name, team_id: r.team_id, team_name: r.team_name,
      time_code: tc, time_name: p.time_name,
      status, doneSec, reqSec,
      scheduled: cell.scheduled === true,
      workStatus: cell.work_status, deliveryOrder: toNum(cell.delivery_order),
      orders, orderTarget, ordersShort: orderTarget > 0 && orders != null && toNum(orders) < orderTarget,
      donePct: round1(donePct), potentialPct: round1(potentialPct),
      canProject: info.run === 'running',
    };
  }).sort((a, b) => {
    if (orderSort) {
      const dir = orderSort === 'asc' ? 1 : -1;
      const diff = toNum(a.orders) - toNum(b.orders);
      if (diff) return diff * dir;
      return String(a.rider_name || '').localeCompare(String(b.rider_name || ''), 'zh-Hans-CN');
    }
    const order = { done: 0, project: 1, bad: 2, mute: 3 };
    return (order[a.status.tone] - order[b.status.tone])
      || String(a.team_name || '').localeCompare(String(b.team_name || ''), 'zh-Hans-CN')
      || String(a.rider_name || '').localeCompare(String(b.rider_name || ''), 'zh-Hans-CN');
  });
}

/* 实时看板一次性组装：Web 与 Mobile 共用 */
export function buildRealtimeModel({ stationRows, riderRows, periods, date, nowMs }) {
  const ctx = { nowMs, date };
  const periodCards = buildPeriodCards(stationRows, riderRows, periods, ctx);
  const selected = periodCards.find((c) => c.run === 'running') || null;
  if (!selected) {
    return {
      periodCards, selected: null,
      overview: {
        rate: null, rateShown: null, schedRate: null, schedRateShown: null,
        targetRate: null, targetRateShown: null,
        target: null, scheduled: null, achievedN: 0, projectedN: 0, badN: 0,
      },
      onlineStats: null, stationOnlineCards: [], stationCards: [], riderDetailRows: [],
    };
  }
  const info = timing(selected, ctx);
  const tc = String(selected.time_code);
  return {
    periodCards,
    selected,
    overview: {
      rate: selected.rate, rateShown: selected.rateShown,
      schedRate: selected.schedRate, schedRateShown: selected.schedRateShown,
      targetRate: selected.targetRate, targetRateShown: selected.targetRateShown,
      target: selected.target,
      scheduled: selected.scheduled, achievedN: selected.achievedN,
      projectedN: selected.projectedN, badN: selected.badN,
    },
    onlineStats: info.run === 'running' ? buildOnlineStats(riderRows, tc) : null,
    stationOnlineCards: buildStationOnlineCards(stationRows, riderRows, tc),
    stationCards: buildStationAchievementCards(stationRows, riderRows, selected, info),
    riderDetailRows: buildRiderDetailRows(riderRows, selected, info),
  };
}

/* 实时在线率模拟（仅前端内存态）：把当前时段排班骑手调整到目标在线率。
   底层按骑手改动 online_sec 与 work_status，并同步校正该时段 online_ok/achieved，
   让在线率、未在线构成、有效在线时长与预估达成全部联动；不修改传入数据。 */
export function applyOnlineRateMock(riderRows, p, targetRate, ctx = {}) {
  const rate = Math.max(0, Math.min(100, Math.round(toNum(targetRate) * 10) / 10));
  const tc = String(p?.time_code ?? '');
  const rows = riderRows || [];
  if (!tc || !rows.length) return rows;
  const keyOf = (r) => `${r.team_id}|${r.rider_id}`;
  const cellOf = (r) => (r.cells || {})[tc] || {};
  const isOnline = (r) => cellOf(r).scheduled === true && cellOf(r).work_status !== 2 && cellOf(r).work_status !== 3;
  const scheduled = rows.filter((r) => cellOf(r).scheduled === true);
  if (!scheduled.length) return rows;
  const targetOnline = Math.round(scheduled.length * rate / 100);
  const curOnline = scheduled.filter(isOnline);
  const info = timing(p, ctx);
  const elapsedSec = Math.max(1, Math.round((info.span - info.remain) * 60));
  const reqSec = Math.max(0, toNum(p?.online_req_h) || 0) * 3600;
  const orderReq = toNum(p?.orders_req);

  // 降率优先关掉在线时长最少的骑手，升率优先恢复已有在线时长的骑手，尽量少改时长
  const turnOff = curOnline.slice()
    .sort((a, b) => (toNum(cellOf(a).online_sec) - toNum(cellOf(b).online_sec))
      || String(a.rider_id).localeCompare(String(b.rider_id)))
    .slice(0, Math.max(0, curOnline.length - targetOnline));
  const turnOn = scheduled.filter((r) => !isOnline(r)).slice()
    .sort((a, b) => (toNum(cellOf(b).online_sec) - toNum(cellOf(a).online_sec))
      || String(a.rider_id).localeCompare(String(b.rider_id)))
    .slice(0, Math.max(0, targetOnline - curOnline.length));

  const offKeys = new Set(turnOff.map(keyOf));
  const onKeys = new Set(turnOn.map(keyOf));
  return rows.map((r) => {
    const k = keyOf(r);
    const isOff = offKeys.has(k);
    const isOn = onKeys.has(k);
    if (!isOff && !isOn) return r;
    const cell = cellOf(r);
    const nextSec = isOff ? 0 : (toNum(cell.online_sec) > 0 ? toNum(cell.online_sec) : elapsedSec);
    const nextStatus = isOff ? (toNum(cell.delivery_order) > 0 ? 3 : 2) : 1;
    const onlineOk = reqSec <= 0 ? true : nextSec >= reqSec;
    const orderOk = cell.order_ok === undefined
      ? (cell.orders == null || toNum(cell.orders) >= orderReq)
      : cell.order_ok !== false;
    return {
      ...r,
      cells: {
        ...r.cells,
        [tc]: {
          ...cell,
          online_sec: nextSec,
          work_status: nextStatus,
          online_ok: onlineOk,
          achieved: cell.achieved == null ? cell.achieved : Boolean(orderOk && onlineOk),
        },
      },
    };
  });
}

/* ── 站点看板四张率值表 ─────────────────────────────────────────────── */
const SCORE_PASS_RATE = 95;

export function buildStationRateTables(stationRows, stationPeriods) {
  const allPeriods = (stationPeriods || []).filter((p) => !p.is_full_day);
  const periods = allPeriods.filter((p) => {
    const tc = String(p.time_code);
    return (stationRows || []).some((r) => toNum(((r.metrics || {})[tc] || {}).target) > 0);
  });
  const cellOf = (m, numKey, denKey) => {
    const n = m[numKey], d = m[denKey];
    return { rate: pct(toNum(n), toNum(d)), num: n == null ? '—' : toNum(n), den: d == null ? '—' : toNum(d) };
  };
  const sumCell = (list) => {
    let n = 0, d = 0, has = false;
    for (const c of list) {
      if (!c || c.num === '—' || c.den === '—') continue;
      has = true; n += toNum(c.num); d += toNum(c.den);
    }
    return has ? { rate: pct(n, d), num: n, den: d } : { rate: null, num: '—', den: '—' };
  };
  const scoreFull = (cells) => {
    let score = 0, hit = 0, total = 0;
    for (const p of allPeriods) {
      const c = cells[String(p.time_code)];
      if (!c) continue;
      total++;
      const noTarget = toNum(c.den) <= 0;
      if (!noTarget && (c.rate == null || c.rate < SCORE_PASS_RATE)) continue;
      hit++;
      const raw = Number(p.coefficient);
      score += Number.isFinite(raw) ? Math.max(0, Math.min(10, raw)) : 1;
    }
    return { score: Math.round(score * 100) / 100, hit, total };
  };
  const build = (numKey, denKey, numLabel, denLabel, title, scoreMode = false) => {
    const dataRows = (stationRows || []).map((r) => {
      const ms = r.metrics || {};
      const cells = {};
      for (const p of allPeriods) cells[String(p.time_code)] = cellOf(ms[String(p.time_code)] || {}, numKey, denKey);
      const full = scoreMode ? scoreFull(cells) : cellOf(ms['9999'] || {}, numKey, denKey);
      return { team_id: r.team_id, team_name: r.team_name, cells, full };
    });
    const totalCells = {};
    for (const p of allPeriods) totalCells[String(p.time_code)] = sumCell(dataRows.map((r) => r.cells[String(p.time_code)]));
    const totalRow = {
      team_id: '合计', team_name: '', cells: totalCells,
      full: scoreMode ? { score: null, hit: null, total: null } : sumCell(dataRows.map((r) => r.full)),
      _isTotal: true,
    };
    return { title, numLabel, denLabel, periods, scoreMode, rows: [totalRow, ...dataRows] };
  };
  return [
    build('achieved', 'target', '有效', '目标', '时段有效达成率（有效达成 / 目标）', true),
    build('achieved', 'scheduled', '有效', '排班', '时段排班有效出勤率（有效达成 / 排班）'),
    build('order', 'target', '有单', '目标', '时段出勤满足率（时段有单 / 目标）'),
    build('order', 'scheduled', '有单', '排班', '时段排班出勤率（时段有单 / 排班）'),
  ];
}

/* ── 骑手看板矩阵排序 ───────────────────────────────────────────────── */
function achRank(v) { return v === true ? 2 : v === false ? 1 : 0; }
function fieldValues(row, field) {
  if (field === 'rider_name') return [String(row.rider_name ?? '')];
  if (field === 'team_name') return [String(row.team_name ?? '')];
  if (field === 'full') return [achRank(row.full_day_achieved), row.full_day_orders ?? -1, row.full_day_online_h ?? -1];
  const c = (row.cells && row.cells[String(field)]) || {};
  return [achRank(c.achieved), c.orders ?? -1, c.online_sec ?? -1];
}

export function sortRiderRows(rows, field, order) {
  if (!field) return rows;
  return (rows || []).map((r) => ({ r, _sv: fieldValues(r, field) })).sort((a, b) => {
    const va = a._sv, vb = b._sv;
    for (let i = 0; i < va.length; i++) {
      const x = va[i], y = vb[i];
      if (x === y) continue;
      const c = (typeof x === 'string' || typeof y === 'string')
        ? String(x).localeCompare(String(y), 'zh-Hans-CN') : (x < y ? -1 : 1);
      return order === 'asc' ? c : -c;
    }
    return 0;
  }).map((o) => o.r);
}

/* ── 时段看板：骑手 × 时段展开 + 反馈对齐 ───────────────────────────── */
function periodRunState(p, date, now) {
  const sel = String(date || '').slice(0, 10);
  if (!sel || sel < now.day) return 'done';
  if (sel > now.day) return 'not_started';
  const s = hmMin(p.start_time), e = hmMin(p.end_time);
  if (s == null || e == null) return 'done';
  if (e <= s) return now.min >= s ? 'running' : 'not_started';
  if (now.min >= e) return 'done';
  if (now.min >= s) return 'running';
  return 'not_started';
}

function runningInfo(cell, p, target, now) {
  if (cell.achieved === true) return { text: '达标', cls: 'is-ok' };
  const s = hmMin(p.start_time), e = hmMin(p.end_time);
  if (s == null || e == null) return { text: '可达标', cls: 'is-warn' };
  const span = e > s ? e - s : (24 * 60 - s) + e;
  const elapsed = Math.max(0, Math.min(span, now.min - s));
  const remain = span - elapsed;
  const tgtO = toNum(target.orders_req), doneO = toNum(cell.orders);
  const tgtM = toNum(target.online_req_h) * 3600, doneM = toNum(cell.online_sec);
  if (Math.max(0, tgtM - doneM) > remain * 60) return { text: '不可达标', cls: 'is-bad' };
  const tp = span > 0 ? elapsed / span : 1;
  const op = tgtO > 0 ? doneO / tgtO : 1;
  const mp = tgtM > 0 ? doneM / tgtM : 1;
  return (op >= tp && mp >= tp) ? { text: '可达标', cls: 'is-warn' } : { text: '不可达标', cls: 'is-bad' };
}

export function buildPeriodRiderRows({ tpRows = [], riderRows = [], riderPeriods = [], feedbackMap = new Map(), date = '', nowMs = Date.now(), filters = {} }) {
  const { teamIds = [], periodCodes = [], achValues = [] } = filters;
  const source = teamIds.length ? riderRows.filter((r) => teamIds.includes(String(r.team_id))) : riderRows;
  const riders = source.slice().sort((a, b) =>
    String(a.team_name ?? '').localeCompare(String(b.team_name ?? ''), 'zh-Hans-CN')
    || String(a.rider_id ?? '').localeCompare(String(b.rider_id ?? ''), 'zh-Hans-CN'));
  const targets = new Map(riderPeriods.map((p) => [String(p.time_code), p]));
  const now = bjClock(nowMs);
  const rows = [];
  for (const p of tpRows) {
    const tc = String(p.time_code);
    if (tc === '9999') continue;
    if (periodCodes.length && !periodCodes.includes(tc)) continue;
    const target = targets.get(tc) || {};
    const runState = periodRunState(p, date, now);
    const orderTarget = target.orders_req == null ? '—' : toNum(target.orders_req);
    const onlineTarget = target.online_req_h == null ? '—' : fmtDur(toNum(target.online_req_h) * 3600);
    for (const r of riders) {
      const cell = r.cells?.[tc];
      if (!cell?.scheduled) continue;
      let achievedText, badgeClass;
      if (runState === 'not_started') { achievedText = '未开始'; badgeClass = 'is-none'; }
      else if (cell.configured === false) { achievedText = '未配置'; badgeClass = 'is-none'; }
      else if (runState === 'running') {
        const info = runningInfo(cell, p, target, now);
        achievedText = info.text; badgeClass = info.cls;
      } else { achievedText = cell.achieved === true ? '达标' : '不达标'; badgeClass = achClass(cell.achieved); }
      if (achValues.length && !achValues.includes(achievedText)) continue;
      const feedback = feedbackMap.get(feedbackKey(r.team_id, r.rider_id, tc));
      const remark = String(feedback?.remark ?? '').trim();
      const canFeedback = achievedText !== '达标';
      const feedbackUser = String(feedback?.feedback_user_name || feedback?.feedback_user || '').trim();
      const feedbackTime = fmtBJ(feedback?.feedback_time);
      rows.push({
        time_name: p.time_name, time_code: tc, start_time: p.start_time, end_time: p.end_time,
        team_id: r.team_id, team_name: r.team_name, rider_id: r.rider_id, rider_name: r.rider_name,
        achieved: cell.achieved, achievedText, badgeClass,
        orders: cell.orders ?? '—', orderTarget, orderOk: cell.order_ok,
        onlineDur: cell.online_sec == null ? '—' : fmtDur(cell.online_sec), onlineTarget, onlineOk: cell.online_ok,
        feedback: remark, feedbackText: canFeedback ? (remark || '未反馈') : '无需反馈',
        feedbackMeta: canFeedback && remark ? `${feedbackUser || '—'} · ${feedbackTime === '—' ? '—' : feedbackTime}` : '',
        canFeedback, hasFeedback: !!remark,
      });
    }
  }
  return rows;
}

/* ── 预排班按日聚合 ────────────────────────────────────────────────── */
export function buildPreDayTables(preRaw, filterTeamIds = null) {
  const byDate = new Map();
  for (const r of preRaw?.rows || []) {
    if (r.period === '休息') continue;
    if (!byDate.has(r.date)) byDate.set(r.date, new Map());
    const dayMap = byDate.get(r.date);
    if (!dayMap.has(r.team_id)) {
      dayMap.set(r.team_id, { team_id: r.team_id, team_name: r.team_name, cells: {}, _isTotal: false });
    }
    dayMap.get(r.team_id).cells[r.period] = { rate: r.rate, scheduled: r.scheduled, required: r.required, predict_order: r.predict_order };
  }
  const prePeriods = (preRaw?.periods || []).filter((p) => p !== '全天' && p !== '休息');
  const periods = ['全天', ...prePeriods];
  const tables = [];
  for (const date of [...byDate.keys()].sort()) {
    let dataRows = [...byDate.get(date).values()];
    if (filterTeamIds !== null) dataRows = dataRows.filter((r) => filterTeamIds.includes(String(r.team_id)));
    if (!dataRows.length) continue;
    dataRows.sort((a, b) => String(a.team_name).localeCompare(String(b.team_name), 'zh-Hans-CN'));
    const total = { team_name: '合计', cells: {}, _isTotal: true };
    for (const p of periods) {
      let n = 0, d = 0, has = false;
      for (const r of dataRows) {
        const c = r.cells[p];
        if (!c) continue;
        has = true; n += toNum(c.scheduled); d += toNum(c.required);
      }
      total.cells[p] = has ? { rate: pct(n, d), scheduled: n, required: d } : { rate: null, scheduled: '—', required: '—' };
    }
    tables.push({ date, rows: [total, ...dataRows], periods });
  }
  return tables;
}
