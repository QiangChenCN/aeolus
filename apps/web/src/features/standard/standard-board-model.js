// 标准达成看板的纯函数派生模型：与 StandardView.vue 的展示/排序/配色共用，便于单测。
// 口径严格沿用原 StandardView.vue 与 services/compute/analytics/domains/standard/，
// 不新增后端字段、不改变任何业务计算公式。

export const RATE_RED = '#f56c6c';
export const RATE_ORANGE = '#e6a23c';
export const RATE_GREEN = '#1aac5a';

export const ALL_SENTINEL = '__all__';

export function num(v) {
  const n = Number(v);
  return Number.isFinite(n) ? n : 0;
}

export function fmtInt(v) {
  const n = Number(v);
  return Number.isFinite(n) ? Math.round(n).toLocaleString('zh-CN') : '—';
}

export function fmtPct(v) {
  return v == null ? '—' : (Math.round(Number(v) * 10) / 10) + '%';
}

export function fmtDur(m) {
  if (m == null) return '—';
  const total = Math.round(Number(m) || 0);
  const h = Math.floor(total / 60);
  const mm = total % 60;
  return `${String(h).padStart(2, '0')}小时${String(mm).padStart(2, '0')}分钟`;
}

export function rateCls(v) {
  if (v == null) return '';
  if (v >= 80) return 'rate-good';
  if (v >= 50) return 'rate-mid';
  return 'rate-bad';
}

export function cmpVal(a, b) {
  if (typeof a === 'number' && typeof b === 'number') return a - b;
  return String(a == null ? '' : a).localeCompare(String(b == null ? '' : b), 'zh-Hans-CN');
}

export function mixHex(a, b, t) {
  const rgb = (hex) => [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16));
  const [r1, g1, b1] = rgb(a);
  const [r2, g2, b2] = rgb(b);
  const k = Math.max(0, Math.min(1, t));
  const ch = (x, y) => Math.round(x + (y - x) * k);
  return `rgb(${ch(r1, r2)}, ${ch(g1, g2)}, ${ch(b1, b2)})`;
}

/** 门槛/封顶人数换算为百分数边界；天应排或任一配置缺失则返回 null */
export function countBounds(row) {
  const target = Number(row.scale_target);
  if (!Number.isFinite(target) || target <= 0 || row.threshold_count == null || row.cap_count == null) return null;
  return {
    threshold: (Number(row.threshold_count) / target) * 100,
    cap: (Number(row.cap_count) / target) * 100,
  };
}

/** 站点优先取「标准达成设置」的百分比配置（与 achieved_rate 同为百分数口径），合计行按人数换算 */
export function boundsFor(row, gradeCfg = { default: { threshold: null, cap: null }, teams: {} }) {
  if (row._isTotal) return countBounds(row);
  const cfg = (gradeCfg.teams && gradeCfg.teams[String(row.team_id)]) || gradeCfg.default;
  if (cfg && Number.isFinite(cfg.threshold) && Number.isFinite(cfg.cap)) {
    return { threshold: cfg.threshold, cap: cfg.cap };
  }
  return countBounds(row);
}

/**
 * 达成率 / 预计达成率渐变配色：门槛以下红，门槛~100% 红橙渐变，100% 橙，
 * 100%~封顶 橙绿渐变，封顶以上绿。配置缺失返回 null，由调用方回退三档色。
 */
export function gradientRateColor(row, key, gradeCfg) {
  const rate = Number(row[key]);
  if (!Number.isFinite(rate)) return null;
  const b = boundsFor(row, gradeCfg);
  if (!b || !Number.isFinite(b.threshold) || !Number.isFinite(b.cap)) return null;
  if (rate < b.threshold) return RATE_RED;
  if (rate < 100) return mixHex(RATE_RED, RATE_ORANGE, b.threshold < 100 ? (rate - b.threshold) / (100 - b.threshold) : 0);
  if (rate <= 100) return RATE_ORANGE;
  if (b.cap > 100) {
    if (rate < b.cap) return mixHex(RATE_ORANGE, RATE_GREEN, (rate - 100) / (b.cap - 100));
    return RATE_GREEN;
  }
  return RATE_GREEN;
}

export function gradientRateCell(row, key, gradeCfg) {
  const color = gradientRateColor(row, key, gradeCfg);
  return color ? { cls: 'rate-colored', style: { color } } : { cls: rateCls(row[key]), style: {} };
}

/** 合计行：与后端 rate 字段同为百分数口径，按分子/分母汇总后换算 */
export function totalRowOf(list) {
  const sum = (k) => list.reduce((a, r) => a + (num(r[k])), 0);
  const sumConfigured = (k) => {
    const vals = list.map((r) => r[k]).filter((v) => v != null).map(Number);
    return vals.length ? vals.reduce((a, b) => a + b, 0) : null;
  };
  const target = sum('scale_target');
  const scheduled = sum('scheduled_num');
  const achieved = sum('achieved_num');
  const exp = sum('expected_achievable_num');
  const expScheduled = sum('expected_scheduled_num');
  const expUnscheduled = sum('expected_unscheduled_num');
  const pct = (n, d) => (d ? Math.round((n / d) * 1000) / 10 : null);
  return {
    team_name: '合计',
    scale_target: target,
    threshold_count: sumConfigured('threshold_count'),
    cap_count: sumConfigured('cap_count'),
    scheduled_num: scheduled,
    schedule_rate: pct(scheduled, target),
    rider_with_order: sum('rider_with_order'),
    achieved_num: achieved,
    achieved_rate: pct(achieved, target),
    expected_achievable_num: exp,
    expected_scheduled_num: expScheduled,
    expected_unscheduled_num: expUnscheduled,
    expected_achievable_rate: pct(exp, target),
    scheduled_expected_achievable_rate: pct(expScheduled, scheduled),
    _isTotal: true,
  };
}

export function sortRows(list, prop, order) {
  const arr = list.slice();
  if (!prop || !order) return arr;
  const mul = order === 'ascending' ? 1 : -1;
  arr.sort((a, b) => mul * cmpVal(a[prop], b[prop]));
  return arr;
}

export const OVERVIEW_SORTS = [
  { value: 'risk', label: '风险优先（低于门槛置顶）' },
  { value: 'achieved_asc', label: '达成率升序' },
  { value: 'achieved_desc', label: '达成率降序' },
  { value: 'schedule_desc', label: '排班满足率降序' },
  { value: 'target_desc', label: '天应排降序' },
  { value: 'name', label: '站点名' },
];

/** 站点总览排序：默认按「低于门槛 + 达成率升序」，让最需要介入的站点排在最前 */
export function sortOverview(list, sortBy, gradeCfg) {
  const arr = list.slice();
  const rateVal = (r) => (r.achieved_rate == null ? -Infinity : Number(r.achieved_rate));
  switch (sortBy) {
    case 'achieved_asc':
      return arr.sort((a, b) => rateVal(a) - rateVal(b) || cmpVal(a.team_name, b.team_name));
    case 'achieved_desc':
      return arr.sort((a, b) => rateVal(b) - rateVal(a) || cmpVal(a.team_name, b.team_name));
    case 'schedule_desc':
      return arr.sort((a, b) => num(b.schedule_rate) - num(a.schedule_rate) || cmpVal(a.team_name, b.team_name));
    case 'target_desc':
      return arr.sort((a, b) => num(b.scale_target) - num(a.scale_target) || cmpVal(a.team_name, b.team_name));
    case 'name':
      return arr.sort((a, b) => cmpVal(a.team_name, b.team_name));
    default:
      return arr.sort((a, b) => {
        const ba = boundsFor(a, gradeCfg);
        const bb = boundsFor(b, gradeCfg);
        const ra = ba ? rateVal(a) < ba.threshold : false;
        const rb = bb ? rateVal(b) < bb.threshold : false;
        if (ra !== rb) return ra ? -1 : 1;
        return rateVal(a) - rateVal(b) || cmpVal(a.team_name, b.team_name);
      });
  }
}

export const STD_RANK = { '标准5': 5, '标准4': 4, '标准3': 3, '标准2': 2, '标准1': 1, '未达标': 0, '时长未知': -1, '背单时长未知': -2 };
export function stdRank(label) { return STD_RANK[label] ?? -2; }
export function stdType(label) {
  if (label === '标准5' || label === '标准4') return 'success';
  if (label === '标准3') return 'warning';
  if (label === '标准2' || label === '标准1') return 'primary';
  if (label === '未达标') return 'danger';
  if (label === '背单时长未知') return 'warning';
  return 'info';
}
export function onlineTagType(code) {
  if (code == null) return 'info';
  if (code === 3) return 'danger';
  if (code === 2) return 'warning';
  return 'success';
}
export function onlineSort(code) {
  if (code == null) return -1;
  if (code === 3) return 0;
  if (code === 2) return 1;
  return 2;
}
export const FC_RANK = { '已达成': 4, '轻松': 3, '一般': 2, '困难': 1, '时长未知': 0, '不可达标': -1, '背单时长未知': -2 };
export function fcRank(level) { return level == null ? -1 : (level); }
export function fcType(label) {
  if (label === '已达成' || label === '轻松') return 'success';
  if (label === '一般') return 'warning';
  if (label === '困难' || label === '不可达标') return 'danger';
  if (label === '背单时长未知') return 'warning';
  return 'info';
}

/** 骑手看板各列排序取值（与列 prop 对应） */
export function riderSortVal(row, prop) {
  switch (prop) {
    case 'valid_online_min': return Number(row.valid_online_min) || 0;
    case 'achieved_standard': return stdRank(row.achieved_standard);
    case 'std1_forecast_level': return fcRank(row.std1_forecast_level);
    case 'online_status_code': return onlineSort(row.online_status_code);
    default: {
      const v = row[prop];
      return v == null ? (typeof v === 'string' ? '' : -Infinity) : v;
    }
  }
}

/** 骑手看板列元信息：label=表头；fmt=展示文本；tag=是否带 el-tag；statusText=在线状态文案 */
export const RIDER_COLUMNS = [
  { prop: 'rider_id', label: '骑手ID' },
  { prop: 'rider_name', label: '骑手姓名', extra: 46 },
  { prop: 'team_name', label: '所属站点' },
  { prop: 'valid_orders', label: '有效完成单量' },
  { prop: 'valid_online_min', label: '有效出勤时长', fmt: fmtDur },
  { prop: 'full_day_carry_min', label: '全天背单时长', fmt: fmtDur },
  { prop: 'achieved_standard', label: '达成标准', tag: true },
  { prop: 'std1_forecast_level', label: '预计可达标', tag: true },
  { prop: 'next_level_order_gap', label: '距下一标准单量差值' },
  { prop: 'prev_level_duration_gap', label: '距下一标准时长差异', fmt: fmtDur },
  { prop: 'carry_gap_min', label: '全天背单时长差异', fmt: fmtDur },
  { prop: 'online_status_code', label: '在线状态', tag: true, statusText: true },
  { prop: 'delivering_orders', label: '配送中单量' },
  { prop: 'non_today_orders', label: '非今日订单' },
  { prop: 'reverse_orders', label: '逆向单' },
  { prop: 'reassign_orders', label: '改派单' },
];

export function riderColText(row, c) {
  if (c.statusText) return row.online_status || '—';
  if (c.fmt) return c.fmt(row[c.prop]);
  const v = row[c.prop];
  return v == null ? '' : String(v);
}

export const COL_GROUPS = [
  { name: '单量', cols: [
    { prop: 'valid_orders', label: '有效完成单量' },
    { prop: 'delivering_orders', label: '配送中单量' },
    { prop: 'non_today_orders', label: '非今日订单' },
    { prop: 'reverse_orders', label: '逆向单' },
    { prop: 'reassign_orders', label: '改派单' },
    { prop: 'next_level_order_gap', label: '距下一标准单量差值' },
  ]},
  { name: '时长', cols: [
    { prop: 'valid_online_min', label: '有效出勤时长' },
    { prop: 'full_day_carry_min', label: '全天背单时长' },
    { prop: 'prev_level_duration_gap', label: '距下一标准时长差异' },
    { prop: 'carry_gap_min', label: '全天背单时长差异' },
  ]},
  { name: '达成', cols: [
    { prop: 'achieved_standard', label: '达成标准' },
    { prop: 'std1_forecast_level', label: '预计可达标' },
    { prop: 'online_status_code', label: '在线状态' },
  ]},
];

export const DEFAULT_COL_VIS = COL_GROUPS.flatMap((g) => g.cols).reduce((m, c) => {
  m[c.prop] = true;
  return m;
}, {});

/** 把后端/网络异常转为人话，原始信息完整保留便于排查 */
export function humanizeErr(msg) {
  const s = String(msg || '');
  if (/EAI_AGAIN|ENOTFOUND/.test(s)) return `${s}（DNS 解析失败，检查本机网络）`;
  if (/ETIMEDOUT|UND_ERR|timed out|超时/.test(s)) return `${s}（连接上游超时，稍后重试）`;
  if (/ECONNRESET|ECONNREFUSED/.test(s)) return `${s}（连接被重置/拒绝，稍后重试）`;
  return s;
}

/** 后端 HTTP 200 但业务失败的统一提取：ok===false 或 data_status==='error' */
export function apiErrorOf(res) {
  if (!res || res.ok === false || res.data_status === 'error') {
    const code = res && res.code ? `（${res.code}）` : '';
    return `${(res && res.error) || '后端返回失败，未给出错误详情'}${code}`;
  }
  return '';
}
