/**
 * 标准达成播报 —— 独立取数与计算（不复用「标准达成看板」的任何代码 / 接口）。
 *
 * 由 pipeline 从 PG 读回三源（运单/排班 cron_kv + 考勤 attendance_realtime payload JSONB）
 * 与「标准达成设置」（standard_grade_settings.json），自行实现口径：
 *   · 有效单 = 配送成功 + 非逆向 + 非改派 + 骑手接单时间归属当日 + trackingId 去重
 *   · 骑手集合 = 当日排班(考勤 status==2) ∪ 当日有完成单的骑手
 *   · 达成 = 有效单≥标准1单量 且 有效在线≥标准1时长 且 全天背单≥(月,站)阈值
 *   · 背单时长缺失 → achieved=null（背单时长未知，不判达成也不判未达成）
 *
 * 本模块只做纯函数计算，不发起任何 HTTP、不写文件、不依赖 Nest。
 */

import {
  ATTENDANCE_WORK_STATUS_DICT,
  BROADCAST_ACCEPT_KEYS,
  BROADCAST_CREATE_KEYS,
  BROADCAST_RIDER_ID_KEYS,
  BROADCAST_RIDER_NAME_KEYS,
  BROADCAST_TEAM_KEYS,
} from '@aeolus/shared';

const BJ = 8 * 3600 * 1000;

export interface GradeLevel {
  level: number;
  min_orders: number;
  min_minutes: number;
}

export interface SiteGrade {
  levels: GradeLevel[];
  threshold_pct: number | null;
  cap_pct: number | null;
  carry_min_hours: number;
}

export interface StationRow {
  team_id: string;
  team_name: string;
  scale_target: number | null;
  threshold_count: number | null;
  cap_count: number | null;
  scheduled_num: number | null;
  schedule_rate: number | null;
  rider_with_order: number;
  achieved_num: number;
  achieved_rate: number | null;
  unachieved_num: number;
  carry_unknown_num: number;
  expected_achievable_num: number;
  expected_achievable_rate: number | null;
  std_count: [number, number, number, number, number];
  /** 达成状态=未达标 的骑手人数（与 std_count 标准1~5 口径一致，均按 achieved_standard 统计）。 */
  unmet_num: number;
  data_time: string | null;
}

export interface RiderRow {
  rider_id: string;
  rider_name: string;
  team_id: string;
  team_name: string;
  scheduled: boolean;
  valid_orders: number;
  valid_online_min: number;
  carry_min: number | null;
  achieved: boolean | null;
  achieved_standard: string;
  next_order_gap: number;
  next_duration_gap: number | null;
  carry_gap: number | null;
  forecast: string;
  online_status: string;
}

export interface TeamResult {
  station: StationRow;
  riders: RiderRow[];
  /** 未达成标准5明细：按达成状态分级（未达标→标准1~4→背单时长未知），组内按缺口从大到小。 */
  unachieved: RiderRow[];
  fetched_at: string | null;
}

// ──────────────────────────── 通用小工具 ────────────────────────────

export function bjYmd(d = new Date()): string {
  const x = new Date(d.getTime() + BJ);
  const p = (n: number) => String(n).padStart(2, '0');
  return `${x.getUTCFullYear()}-${p(x.getUTCMonth() + 1)}-${p(x.getUTCDate())}`;
}

function num(v: unknown): number {
  const n = Number(v);
  return Number.isFinite(n) ? n : 0;
}

function toMin(sec: unknown): number {
  return num(sec) / 60;
}

function pct(a: number, b: number | null): number | null {
  if (b == null || b <= 0) return null;
  return Math.round((a * 1000) / b) / 10;
}

function ceilPct(base: number | null, p: number | null): number | null {
  if (base == null || p == null) return null;
  return Math.ceil((base * p) / 100);
}

function floorPct(base: number | null, p: number | null): number | null {
  if (base == null || p == null) return null;
  return Math.floor((base * p) / 100);
}

/** 多键兼容取值。 */
function val(obj: Record<string, any>, keys: readonly string[]): unknown {
  for (const k of keys) {
    if (obj[k] != null && obj[k] !== '') return obj[k];
  }
  return null;
}

function dayOf(ms: number): string {
  return bjYmd(new Date(ms));
}

const RIDER_ID_KEYS = BROADCAST_RIDER_ID_KEYS;
const RIDER_NAME_KEYS = BROADCAST_RIDER_NAME_KEYS;
const TEAM_KEYS = BROADCAST_TEAM_KEYS;
const ACCEPT_KEYS = BROADCAST_ACCEPT_KEYS;
const CREATE_KEYS = BROADCAST_CREATE_KEYS;

function truthy(v: unknown): boolean {
  if (v == null || v === '') return false;
  return !['0', '0.0', 'false', 'none', 'null'].includes(String(v).trim().toLowerCase());
}

function isCompleted(o: Record<string, any>): boolean {
  const desc = String(val(o, ['状态描述', 'stateDesc', 'statusDesc', 'statusName']) || '');
  if (desc) return desc.includes('成功') && !desc.includes('未') && !desc.includes('不');
  const st = String(val(o, ['状态', 'state', 'status', 'statusCode', 'orderStatus']) || '');
  return ['40', '40.0', '配送成功'].includes(st);
}

function isExcludedType(o: Record<string, any>): boolean {
  return truthy(val(o, ['isReverse', '是否逆向单'])) || truthy(val(o, ['isReassign', '是否改派']));
}

function acceptMs(o: Record<string, any>): number | null {
  const raw = val(o, ACCEPT_KEYS) ?? val(o, CREATE_KEYS);
  if (raw == null) return null;
  const n = Number(raw);
  return Number.isFinite(n) ? n : null;
}

// ──────────────────────────── 等级配置 ────────────────────────────

const DEFAULT_LEVELS: [number, number][] = [
  [18, 6],
  [21, 6],
  [26, 6],
  [32, 7],
  [39, 8],
];
const DEFAULT_THRESHOLD = 80;
const DEFAULT_CAP = 100;
const DEFAULT_CARRY = 4;

/** 归一化 5 档等级：[{level,min_orders,min_minutes}...]，index 0=未定级占位。 */
function normalizeLevels(arr: unknown): GradeLevel[] {
  const src = Array.isArray(arr) ? arr : [];
  const out: GradeLevel[] = [{ level: 0, min_orders: 0, min_minutes: 0 }];
  for (let i = 0; i < 5; i++) {
    const item = (src[i] && typeof src[i] === 'object' ? src[i] : {}) as Record<string, any>;
    const [dOrders, dHours] = DEFAULT_LEVELS[i];
    let orders = num(item.orders ?? dOrders);
    let hours = num(item.hours ?? dHours);
    if (orders < 0) orders = 0;
    if (hours < 0) hours = 0;
    if (hours > 24) hours = 24;
    out.push({
      level: i + 1,
      min_orders: Math.round(orders),
      min_minutes: Math.round(hours * 60 * 100) / 100,
    });
  }
  return out;
}

function normPct(v: unknown, cap: number | null): number | null {
  if (v == null || v === '') return null;
  const f = Number(v);
  if (!Number.isFinite(f) || f < 0 || (cap != null && f > cap)) return null;
  return f;
}

/**
 * 从标准达成设置里取某 (月,站) 配置。
 * 返回 null 表示该站该月未配置（不参与考核 / 看板隐藏）。
 */
export function siteGrade(cfgText: string, month: string, teamId: string): SiteGrade | null {
  let data: Record<string, any>;
  try {
    data = JSON.parse(cfgText);
  } catch {
    return null;
  }
  const dflt = (data?.default && typeof data.default === 'object' ? data.default : {}) as Record<string, any>;
  const months = data?.months && typeof data.months === 'object' ? data.months : {};
  const entry = months[month];
  if (!entry || typeof entry !== 'object') return null;
  const raw = entry[teamId];
  if (!raw || typeof raw !== 'object') return null;
  const useDefault = raw.use_default === true;
  const src: Record<string, any> = useDefault ? dflt : raw;
  const levels = normalizeLevels(src.levels ?? (useDefault ? dflt.levels : undefined));
  const threshold = normPct(
    src.threshold_pct ?? (useDefault ? dflt.threshold_pct : undefined),
    100,
  );
  const cap = normPct(src.cap_pct ?? (useDefault ? dflt.cap_pct : undefined), null);
  const carryRaw = src.carry_min_hours ?? (useDefault ? dflt.carry_min_hours : undefined);
  let carry = DEFAULT_CARRY;
  if (carryRaw != null && carryRaw !== '') {
    const f = Number(carryRaw);
    if (Number.isFinite(f)) carry = Math.max(0, Math.min(24, f));
  }
  return { levels, threshold_pct: threshold, cap_pct: cap, carry_min_hours: carry };
}

/** 该月配置参与考核的站点 id 列表。 */
export function configuredTeams(cfgText: string, month: string): string[] {
  try {
    const data = JSON.parse(cfgText);
    const months = data?.months && typeof data.months === 'object' ? data.months : {};
    const entry = months[month];
    if (!entry || typeof entry !== 'object') return [];
    return Object.keys(entry).map(String).filter(Boolean);
  } catch {
    return [];
  }
}

/** 站点名兜底：从落盘站点目录 JSON 读（teams.json: {teams:[{id,name}]}）。 */
export function teamNames(teamsText: string | null): Map<string, string> {
  const map = new Map<string, string>();
  if (!teamsText) return map;
  try {
    const data = JSON.parse(teamsText);
    for (const t of data?.teams || []) map.set(String(t.id), String(t.name));
  } catch {
    /* ignore */
  }
  return map;
}

// ──────────────────────────── 核心计算 ────────────────────────────

/** 全天有效单统计：{riderId: 有效单数}，按 trackingId 去重。 */
function validOrdersByRider(orders: Record<string, any>[], teamId: string, date: string): {
  byRider: Map<string, number>;
  completedByRider: Map<string, { name: string; completed: number }>;
} {
  const byRider = new Map<string, number>();
  const completedByRider = new Map<string, { name: string; completed: number }>();
  const seenValid = new Set<string>();
  const seenCompleted = new Set<string>();
  const team = String(teamId).trim();

  for (const o of orders || []) {
    const ot = val(o, TEAM_KEYS);
    if (ot != null && String(ot).trim() !== team) continue;
    const ms = acceptMs(o);
    if (ms == null || dayOf(ms) !== date) continue;
    const ridRaw = val(o, RIDER_ID_KEYS);
    if (ridRaw == null) continue;
    const rid = String(ridRaw);
    const tid = o?.trackingId != null ? String(o.trackingId) : null;
    const name = String(val(o, RIDER_NAME_KEYS) || '');

    // 完成单（用于补齐未排班骑手 / 有单人数），不叠加逆向/改派剔除
    if (isCompleted(o)) {
      let ok = true;
      if (tid != null) {
        if (seenCompleted.has(tid)) ok = false;
        else seenCompleted.add(tid);
      }
      if (ok) {
        const rec = completedByRider.get(rid) || { name: '', completed: 0 };
        rec.completed += 1;
        if (!rec.name && name) rec.name = name;
        completedByRider.set(rid, rec);
      }
    }

    // 有效单
    if (isCompleted(o) && !isExcludedType(o)) {
      let ok = true;
      if (tid != null) {
        if (seenValid.has(tid)) ok = false;
        else seenValid.add(tid);
      }
      if (ok) byRider.set(rid, (byRider.get(rid) || 0) + 1);
    }
  }
  return { byRider, completedByRider };
}

/** 当前等级定位：[level,name,gaps]。背单不足时任何等级都不给。 */
function gradeOf(
  validOrders: number,
  validMin: number | null,
  levels: GradeLevel[],
  carryMin: number | null,
  carryTargetMin: number,
): { level: number; name: string; nextOrderGap: number; nextDurGap: number | null; carryGap: number | null } {
  const carryOk = carryTargetMin <= 0 || (carryMin != null && carryMin >= carryTargetMin);
  let carryGap: number | null = null;
  if (carryTargetMin > 0) carryGap = carryMin == null ? null : Math.max(0, Math.round((carryTargetMin - carryMin) * 10) / 10);
  else carryGap = 0;

  let cur = levels[0];
  if (validMin != null && carryOk) {
    for (const g of levels) {
      if (validOrders >= g.min_orders && validMin >= g.min_minutes) cur = g;
    }
  }
  const idx = levels.indexOf(cur);
  const next = levels[idx + 1] || null;
  let nextOrderGap = 0;
  let nextDurGap: number | null = 0;
  if (next) {
    nextOrderGap = Math.max(0, next.min_orders - validOrders);
    nextDurGap = validMin == null
      ? null
      : Math.max(0, Math.round((next.min_minutes - validMin) * 10) / 10);
  }
  return {
    level: cur.level,
    name: cur.level > 0 ? `标准${cur.level}` : '未达标',
    nextOrderGap,
    nextDurGap,
    carryGap,
  };
}

/** 单站计算：站点行 + 骑手行 + 未达成明细。 */
export function computeTeam(
  teamId: string,
  teamName: string,
  date: string,
  sched: Record<string, any>[],
  orders: Record<string, any>[],
  att: { tc?: number; rows?: Record<string, any>[]; fetched_at?: string } | null,
  grade: SiteGrade,
): TeamResult {
  const levels = grade.levels;
  const base = levels[1] || { level: 1, min_orders: 0, min_minutes: 0 };
  const orderTarget = base.min_orders;
  const durTarget = base.min_minutes;
  const carryTarget = grade.carry_min_hours * 60;
  const fetched_at = att?.fetched_at || null;

  const { byRider, completedByRider } = validOrdersByRider(orders, teamId, date);
  const ridersRaw = att?.rows || [];

  // 骑手集合：排班(status==2) ∪ 今日有完成单
  const rawById = new Map<string, Record<string, any>>();
  for (const r of ridersRaw) {
    const id = r?.knightId != null ? String(r.knightId) : null;
    if (id) rawById.set(id, r);
  }
  const picked: { id: string; raw: Record<string, any>; scheduled: boolean }[] = [];
  const pickedIds = new Set<string>();
  for (const r of ridersRaw) {
    if (String(r?.status) !== '2') continue;
    const id = r?.knightId != null ? String(r.knightId) : null;
    if (!id || pickedIds.has(id)) continue;
    picked.push({ id, raw: r, scheduled: true });
    pickedIds.add(id);
  }
  for (const [id, rec] of completedByRider) {
    if (pickedIds.has(id)) continue;
    const src = rawById.get(id) || {};
    picked.push({
      id,
      raw: {
        knightId: id,
        knightName: rec.name || src.knightName || '',
        teamId: src.teamId ?? Number(teamId),
        workStatus: src.workStatus,
        fullDayValidOnlineTime: src.fullDayValidOnlineTime,
        fullDayDeliveryTime: src.fullDayDeliveryTime,
      },
      scheduled: false,
    });
    pickedIds.add(id);
  }

  const riders: RiderRow[] = [];
  for (const p of picked) {
    const r = p.raw;
    const name = String(r?.knightName || val(r, RIDER_NAME_KEYS) || '');
    const validOrders = byRider.get(p.id) || 0;
    const fv = r?.fullDayValidOnlineTime;
    const validMin = fv == null || fv === '' ? null : Math.round(toMin(fv) * 10) / 10;
    const fc = r?.fullDayDeliveryTime;
    const carryMin = fc == null || fc === '' ? null : Math.round(toMin(fc) * 10) / 10;

    // 达成判定
    const orderOk = orderTarget <= 0 || validOrders >= orderTarget;
    const durOk = durTarget <= 0 || (validMin != null && validMin >= durTarget);
    const carryUnknown = carryTarget <= 0 ? false : carryMin == null;
    const carryOk = carryTarget <= 0 || (carryMin != null && carryMin >= carryTarget);
    let achieved: boolean | null;
    let achievedStandard = '未达标';
    if (carryUnknown) {
      achieved = null;
      achievedStandard = '背单时长未知';
    } else {
      achieved = orderOk && durOk && carryOk;
    }

    const g = gradeOf(validOrders, validMin, levels, carryMin, carryTarget);
    if (!carryUnknown) achievedStandard = g.name;

    // 预计达成（简化：看当前缺口是否仍可补；未排班且时长未知记「时长未知」）
    let forecast: string;
    if (achieved === true) forecast = '已达成';
    else if (carryUnknown) forecast = '背单时长未知';
    else if (!p.scheduled && validMin == null) forecast = '时长未知';
    else {
      const orderGap = Math.max(0, orderTarget - validOrders);
      const durGap = validMin == null ? durTarget : Math.max(0, durTarget - validMin);
      const cGap = g.carryGap ?? 0;
      // 距离全天结束的剩余分钟（当天才外推；历史日 remaining=0）
      const dayEndMs = new Date(`${date}T23:59:59+08:00`).getTime();
      const remaining = Math.max(0, (dayEndMs - Date.now()) / 60000);
      const canCover = (orderGap === 0 || remaining >= 1) && (durGap === 0 || remaining >= durGap) && (cGap === 0 || remaining >= cGap);
      if (!canCover) forecast = '不可达标';
      else {
        const score = orderGap + durGap / 6 + cGap / 6;
        forecast = score <= 3 ? '轻松' : score <= 10 ? '一般' : '困难';
      }
    }

    const ws = r?.workStatus;
    const onlineStatus = ws == null ? '—' : (ATTENDANCE_WORK_STATUS_DICT[String(ws)] ?? '未知');

    riders.push({
      rider_id: p.id,
      rider_name: name,
      team_id: teamId,
      team_name: teamName,
      scheduled: p.scheduled,
      valid_orders: validOrders,
      valid_online_min: validMin ?? 0,
      carry_min: carryMin,
      achieved,
      achieved_standard: achievedStandard,
      next_order_gap: g.nextOrderGap,
      next_duration_gap: g.nextDurGap,
      carry_gap: g.carryGap,
      forecast,
      online_status: onlineStatus,
    });
  }

  // 站点汇总
  const dayRows = sched.filter((r) => Number(r?.time_code) === 9999);
  const dr = dayRows[0] || null;
  const scaleTarget = dr ? (dr.predict_num == null ? null : num(dr.predict_num)) : null;
  const scheduledNum = dr ? (dr.actual_num == null ? null : num(dr.actual_num)) : null;
  const riderWithOrder = riders.filter((r) => r.valid_orders >= 1).length;
  const achievedNum = riders.filter((r) => r.achieved === true).length;
  const carryUnknownNum = riders.filter((r) => r.achieved === null).length;
  const unachievedNum = riders.length - achievedNum - carryUnknownNum;
  const expectedNum = riders.filter((r) => r.forecast !== '不可达标' && r.forecast !== '背单时长未知').length;
  const stdCount: [number, number, number, number, number] = [0, 0, 0, 0, 0];
  let unmetNum = 0;
  for (const r of riders) {
    const m = /^标准([1-5])$/.exec(r.achieved_standard);
    if (m) stdCount[Number(m[1]) - 1] += 1;
    else if (r.achieved_standard === '未达标') unmetNum += 1;
  }

  const station: StationRow = {
    team_id: teamId,
    team_name: teamName,
    scale_target: scaleTarget,
    threshold_count: ceilPct(scaleTarget, grade.threshold_pct),
    cap_count: floorPct(scaleTarget, grade.cap_pct),
    scheduled_num: scheduledNum,
    schedule_rate: pct(scheduledNum ?? 0, scaleTarget),
    rider_with_order: riderWithOrder,
    achieved_num: achievedNum,
    achieved_rate: pct(achievedNum, scaleTarget),
    unachieved_num: unachievedNum,
    carry_unknown_num: carryUnknownNum,
    expected_achievable_num: expectedNum,
    expected_achievable_rate: pct(expectedNum, scaleTarget),
    std_count: stdCount,
    unmet_num: unmetNum,
    data_time: fetched_at,
  };

  // 未达成明细：达成状态不是「标准5」的全部骑手。
  // 先按达成状态分级（未达标→标准1~4→背单时长未知垫底），同级内再按缺口从大到小。
  const rankOf = (s: string): number => {
    if (s === '未达标') return 0;
    const m = /^标准([1-4])$/.exec(s);
    return m ? Number(m[1]) : 5;
  };
  const unachieved = riders
    .filter((r) => r.achieved_standard !== '标准5')
    .sort((a, b) => {
      const ra = rankOf(a.achieved_standard);
      const rb = rankOf(b.achieved_standard);
      if (ra !== rb) return ra - rb;
      const ga = (a.next_order_gap + (a.next_duration_gap ?? 0) / 60) * (a.achieved === null ? 0.5 : 1);
      const gb = (b.next_order_gap + (b.next_duration_gap ?? 0) / 60) * (b.achieved === null ? 0.5 : 1);
      return gb - ga || a.valid_orders - b.valid_orders;
    });

  return { station, riders, unachieved, fetched_at };
}
