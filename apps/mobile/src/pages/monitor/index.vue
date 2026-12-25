<template>
  <view class="m-screen monitor-page">
    <AuthGate>
      <scroll-view
        class="m-scroll"
        scroll-y
        :refresher-enabled="canRefresh"
        :refresher-triggered="pulling"
        @refresherrefresh="onPullRefresh"
      >
        <view class="hero">
          <view class="hero-top">
            <view class="hero-btn" @click="goBack" aria-label="返回">
              <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.1"><path d="m15 5-7 7 7 7" stroke-linecap="round" stroke-linejoin="round"/></svg>
            </view>
            <view class="hero-titles">
              <view class="eyebrow">AEOLUS · LIVE MONITOR</view>
              <view class="hero-title">实时监控</view>
            </view>
            <view class="hero-actions">
              <view class="hero-btn" @click="filterOpen = true" aria-label="筛选">
                <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9"><path d="M4 6h16M7 12h10M10 18h4" stroke-linecap="round"/></svg>
              </view>
              <view v-if="canRefresh" class="hero-btn" :class="{ spinning: loading }" @click="manualRefresh" aria-label="刷新">
                <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9"><path d="M20 11a8 8 0 1 0-2.3 6.1" stroke-linecap="round"/><path d="M20 4.5V11h-6.5" stroke-linecap="round" stroke-linejoin="round"/></svg>
              </view>
            </view>
          </view>
          <view class="hero-status">
            <view class="live-dot" :class="connState"></view>
            <text>{{ statusText }}</text>
            <text class="status-sep">·</text>
            <text>{{ lastUpdated ? '更新 ' + lastUpdated.slice(5, 19) : '尚未读取' }}</text>
            <text v-if="countdown > 0 && !isHistory" class="status-eta">{{ countdown }}s</text>
          </view>
          <view class="hero-filter" @click="filterOpen = true">
            <text>{{ filterSummary }}</text>
            <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2"><path d="m9 6 6 6-6 6" stroke-linecap="round" stroke-linejoin="round"/></svg>
          </view>
        </view>

        <view class="control">
          <view class="seg-tabs">
            <view v-for="m in metricTabs" :key="m.key" class="seg-tab" :class="{ active: metricView === m.key }" @click="metricView = m.key">{{ m.label }}</view>
          </view>
          <view class="sort-btn" @click="cycleSort">
            <text>{{ sortLabel }}</text>
            <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M7 8h10M7 12h7M7 16h4" stroke-linecap="round"/></svg>
          </view>
        </view>

        <view v-if="noticeText" class="notice" :class="noticeLevel">
          <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9"><circle cx="12" cy="12" r="9"/><path d="M12 8v5" stroke-linecap="round"/><circle cx="12" cy="16" r=".6" fill="currentColor"/></svg>
          <text>{{ noticeText }}</text>
        </view>

        <view class="section">
          <view class="section-head">
            <text class="section-title">核心指标</text>
            <text class="section-sub">{{ rangeLabel }}</text>
          </view>
          <view class="kpi-grid">
            <view v-for="c in cards" :key="c.label" class="kpi-card" :class="{ warn: c.warn }">
              <text class="kpi-value">{{ cardText(c) }}</text>
              <text class="kpi-label">{{ c.label }}</text>
            </view>
          </view>
          <view class="ratio-strip">
            <view class="ratio-item"><text class="ratio-label">T8准时率</text><text class="ratio-value">{{ fmtRate(agg.ontime, 2) }}</text></view>
            <view class="ratio-item"><text class="ratio-label">物流妥投率</text><text class="ratio-value">{{ fmtRate(agg.fulfill) }}</text></view>
            <view class="ratio-item"><text class="ratio-label">不满意率</text><text class="ratio-value">{{ fmtRate(agg.unsat) }}</text></view>
          </view>
        </view>

        <view class="section">
          <view class="section-head">
            <text class="section-title">站点明细</text>
            <text class="section-sub">{{ rows.length }} 个站点 · 点击展开</text>
          </view>
          <view v-if="loading && !rows.length" class="state-box"><text>数据读取中…</text></view>
          <view v-else-if="!rows.length" class="state-box">
            <text>{{ isHistory ? '该区间暂无历史数据' : '暂无实时数据' }}</text>
            <text class="state-sub">{{ isHistory ? '历史明细按日落库，可切换日期重试' : '可下拉刷新或点击右上角刷新' }}</text>
          </view>
          <view v-else class="site-list">
            <view v-for="row in sortedRows" :key="row.team_id" class="site-card" :class="{ open: expanded === row.team_id }">
              <view class="site-summary" @click="toggleSite(row)">
                <view class="site-line">
                  <text class="site-name">{{ row.team_name }}</text>
                  <view class="weather-tag" :class="weatherCls(row)">{{ row.weather_level || '天气—' }}</view>
                  <view class="adverse" :class="adverseCls(row.adverse_ratio)">恶单 {{ fmtRatio(row.adverse_ratio) }}%</view>
                </view>
                <view class="site-primary">
                  <view v-for="m in primaryMetrics(row)" :key="m.label" class="sp-item">
                    <text class="sp-value" :class="m.cls">{{ m.value }}</text>
                    <text class="sp-label">{{ m.label }}</text>
                  </view>
                </view>
                <view class="site-foot">
                  <text>推单 {{ row.pushed_order_volume }} · 完成 {{ row.delivery_completed }}</text>
                  <svg class="caret" :class="{ open: expanded === row.team_id }" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2"><path d="m6 9 6 6 6-6" stroke-linecap="round" stroke-linejoin="round"/></svg>
                </view>
              </view>
              <view v-if="expanded === row.team_id" class="site-detail">
                <view class="detail-grid">
                  <view
                    v-for="d in detailMetrics(row)"
                    :key="d.label"
                    class="detail-cell"
                    :class="{ tappable: !!d.drill }"
                    @click="d.drill && openDrill(row, d)"
                  >
                    <text class="d-label">{{ d.label }}</text>
                    <text class="d-value" :class="d.cls">{{ d.value }}</text>
                  </view>
                </view>
              </view>
            </view>
          </view>
        </view>

        <view class="page-foot">
          <text>口径与桌面版一致 · 数据来自风神考核看板</text>
          <text class="desktop-link" @click="toDesktop">切换桌面版查看完整明细 ›</text>
        </view>
        <view class="bottom-space" />
      </scroll-view>
    </AuthGate>

    <view v-if="filterOpen" class="sheet-mask" @click="filterOpen = false">
      <view class="sheet" @click.stop>
        <view class="sheet-head"><text>筛选</text><text class="sheet-done" @click="filterOpen = false">完成</text></view>
        <view class="sheet-label">站点</view>
        <view class="opt-grid">
          <view class="opt" :class="{ active: teamSel === '__all__' }" @click="chooseTeam('__all__')">全部站点</view>
          <view v-for="t in teamOptions" :key="t.id" class="opt" :class="{ active: String(teamSel) === String(t.id) }" @click="chooseTeam(t.id)">{{ t.name }}</view>
        </view>
        <view class="sheet-label">日期</view>
        <view class="opt-grid">
          <view v-for="d in datePresets" :key="d.key" class="opt" :class="{ active: activePreset === d.key }" @click="chooseDate(d)">{{ d.label }}</view>
        </view>
        <block v-if="canAutoRefresh">
          <view class="sheet-label">自动刷新</view>
          <view class="opt-grid">
            <view v-for="r in refreshModes" :key="r.key" class="opt" :class="{ active: refreshModeKey === r.key }" @click="chooseRefreshMode(r)">{{ r.label }}</view>
          </view>
        </block>
        <text class="sheet-hint">实时模式下由服务端定时取数并推送更新；历史区间只读。</text>
      </view>
    </view>

    <view v-if="drillInfo" class="sheet-mask" @click="drillInfo = null">
      <view class="sheet drill-sheet" @click.stop>
        <view class="sheet-head"><text>{{ drillInfo.label }}</text><text class="sheet-done" @click="drillInfo = null">关闭</text></view>
        <view class="drill-value">{{ drillInfo.value }}</view>
        <text class="drill-site">{{ drillInfo.site }}</text>
        <text class="sheet-hint">{{ drillInfo.tip }}</text>
        <view class="drill-btn" @click="toDesktop">前往桌面版查看逐单明细</view>
      </view>
    </view>

    <wd-toast />
  </view>
</template>

<script setup>
import { computed, onMounted, onUnmounted, ref, watch } from 'vue';
import { onHide, onLoad, onShow } from '@dcloudio/uni-app';
import { useToast } from 'wot-design-uni';
import { getBearerToken } from '@shared/api/request.js';
import { useAuthStore } from '@shared/stores/auth.js';
import { setManualView, targetPath } from '@shared/utils/view-mode.js';
import { WEATHER_KEY_BY_NAME, WEATHER_RANK_BY_KEY } from '@shared/dicts/weather.js';
import AuthGate from '../../components/AuthGate.vue';
import {
  fetchTeams, fetchAssessmentTeams, fetchAssessmentStation, fetchAssessmentRefresh,
  fetchRefreshCooldown, markRefreshCooldown, fetchAssessmentAutoConfig, saveAssessmentAutoConfig,
} from '../../api/monitor.js';

const toast = useToast();
const auth = useAuthStore();
const metricTabs = [
  { key: 'score', label: '得分' },
  { key: 'rate', label: '达成' },
  { key: 'order', label: '违规' },
];
const metricView = ref('score');
const sortMode = ref('default');
const sortModes = ['default', 'pushed', 'name'];
const sortLabel = computed(() => ({ default: '默认排序', pushed: '按推单', name: '按站名' }[sortMode.value]));
function cycleSort() {
  sortMode.value = sortModes[(sortModes.indexOf(sortMode.value) + 1) % sortModes.length];
}

/* ── 日期 / 筛选 ───────────────────────────────────────────────────────── */
function todayYmd() {
  return new Date(Date.now() + 8 * 3600 * 1000).toISOString().slice(0, 10);
}
function shiftYmd(days) {
  return new Date(Date.now() + 8 * 3600 * 1000 + days * 24 * 3600 * 1000).toISOString().slice(0, 10);
}
const datePresets = [
  { key: 'today', label: '今天（实时）', start: () => todayYmd(), end: () => todayYmd() },
  { key: '7d', label: '近 7 天', start: () => shiftYmd(-6), end: () => todayYmd() },
  { key: '30d', label: '近 30 天', start: () => shiftYmd(-29), end: () => todayYmd() },
];
const dateRange = ref([todayYmd(), todayYmd()]);
const activePreset = computed(() => {
  const [s, e] = dateRange.value;
  const hit = datePresets.find((d) => d.start() === s && d.end() === e);
  return hit ? hit.key : 'custom';
});
function chooseDate(d) {
  dateRange.value = [d.start(), d.end()];
  filterOpen.value = false;
}
const rangeStart = () => (dateRange.value && dateRange.value[0]) || todayYmd();
const rangeEnd = () => (dateRange.value && dateRange.value[1]) || todayYmd();
const isHistory = computed(() => !(rangeStart() === rangeEnd() && rangeEnd() === todayYmd()));
// 与 Web 一致：历史模式下按钮只是只读提示，不要求 data:refresh；实时刷新才受该权限码约束。
const refreshPerm = computed(() => (isHistory.value ? 'view' : 'data:refresh'));
const canRefresh = computed(() => auth.hasPerm(refreshPerm.value));
const canAutoRefresh = computed(() => auth.hasPerm('data:auto-refresh'));
const rangeLabel = computed(() => (rangeStart() === rangeEnd() ? rangeStart() : `${rangeStart()} ~ ${rangeEnd()}`));

const teams = ref([]);
const teamsCfg = ref([]);
const teamSel = ref('__all__');
const teamOptions = computed(() => teams.value.filter((t) => !teamsCfg.value.length || teamsCfg.value.includes(String(t.id))));
const teamLabel = computed(() => (teamSel.value === '__all__'
  ? '全部站点'
  : (teamOptions.value.find((t) => String(t.id) === String(teamSel.value))?.name || '所选站点')));
const filterOpen = ref(false);
const filterSummary = computed(() => `${teamLabel.value} · ${isHistory.value ? rangeLabel.value : '今天实时'}`);
function chooseTeam(id) {
  teamSel.value = id;
  filterOpen.value = false;
  void load();
}

onLoad((options) => {
  if (options && metricTabs.some((m) => m.key === options.view)) metricView.value = options.view;
  if (options && options.team) teamSel.value = options.team;
});

/* ── 数据状态 ─────────────────────────────────────────────────────────── */
const rows = ref([]);
const loading = ref(false);
const pulling = ref(false);
const lastUpdated = ref('');
const errorMsg = ref('');
const refreshNote = ref('');
const noDataNote = ref('');
const periodNote = ref('');
const drillInfo = ref(null);
let loaders = 0;
function beginLoad() { loaders += 1; loading.value = true; }
function endLoad() { loaders = Math.max(0, loaders - 1); if (!loaders) loading.value = false; }

const partialNote = computed(() => {
  const p = rows.value.find((r) => r.data_status === 'partial');
  return p ? (p.data_note || '部分站点数据不完整') : '';
});
const noticeText = computed(() => errorMsg.value || refreshNote.value || noDataNote.value || periodNote.value || partialNote.value);
const noticeLevel = computed(() => (errorMsg.value || refreshNote.value ? 'danger' : (noDataNote.value ? 'info' : 'warn')));

function num(x) { const n = Number(x); return Number.isFinite(n) ? n : 0; }
function pct(n, d) { return d > 0 ? (n / d) * 100 : null; }
function fmtRate(v, digits = 3) {
  if (v == null) return '—';
  const n = Number(v);
  return Number.isFinite(n) ? String(Number(n.toFixed(digits))) + '%' : '—';
}
function fmtRatio(v) {
  if (v == null) return '—';
  const n = Number(v);
  return Number.isFinite(n) ? n.toFixed(2) : String(v);
}
function fmtVal(v) { return v == null || v === '' ? '—' : String(v); }
function beijingMs(s) {
  if (typeof s !== 'string' || !s) return NaN;
  const m = /^(\d{4})-(\d{2})-(\d{2})[ T](\d{2}):(\d{2}):(\d{2})/.exec(s);
  return m ? Date.UTC(+m[1], +m[2] - 1, +m[3], +m[4] - 8, +m[5], +m[6]) : NaN;
}

/* ── 汇总（与 Web 端 cards / agg 口径一致） ───────────────────────────── */
const agg = computed(() => {
  const r = rows.value.reduce((a, x) => ({
    pushed: a.pushed + num(x.pushed_order_volume),
    completed: a.completed + num(x.delivery_completed),
    t8: a.t8 + num(x.t8_timeout),
    complaint: a.complaint + num(x.complaint),
    bad: a.bad + num(x.bad_review),
    claim: a.claim + num(x.claim),
    cancel: a.cancel + num(x.cancel_liable),
    early: a.early + num(x.early_delivered),
  }), { pushed: 0, completed: 0, t8: 0, complaint: 0, bad: 0, claim: 0, cancel: 0, early: 0 });
  return {
    ...r,
    ontime: pct(r.completed - r.t8, r.completed),
    unsat: pct(r.complaint * 5 + r.bad * 5 + r.claim, r.pushed),
    fulfill: pct(r.completed, r.completed + r.cancel + r.early * 2),
  };
});
const cards = computed(() => [
  { label: '推配送单量', raw: agg.value.pushed },
  { label: '配送完成单', raw: agg.value.completed },
  { label: 'T8超时单', raw: agg.value.t8, warn: num(agg.value.t8) > 0 },
  { label: '投诉', raw: agg.value.complaint, warn: num(agg.value.complaint) > 0 },
  { label: '差评', raw: agg.value.bad, warn: num(agg.value.bad) > 0 },
  { label: '索赔', raw: agg.value.claim, warn: num(agg.value.claim) > 0 },
  { label: '物流责取消', raw: agg.value.cancel, warn: num(agg.value.cancel) > 0 },
  { label: '提前点送达', raw: agg.value.early, warn: num(agg.value.early) > 0 },
]);
function cardText(c) { return c.raw == null ? '—' : String(c.raw); }

/* ── 着色口径：得分满分 100；达成按分层目标线；天气/恶单占比分档 ─────── */
function scoreCls(v) {
  if (v == null) return '';
  const n = Number(v);
  return Number.isFinite(n) && n < 100 ? 'bad' : '';
}
function targetCls(value, tiers, direction, scores) {
  if (value == null || !tiers) return '';
  const v = Number(value);
  if (!Number.isFinite(v)) return '';
  const scoreMap = { t0: 0, t60: 60, t100: 100, ...(scores || {}) };
  const anchors = Object.entries(tiers)
    .filter(([, thr]) => thr != null && Number.isFinite(Number(thr)))
    .map(([k, thr]) => ({ score: Number(scoreMap[k]), thr: Number(thr) }))
    .filter((a) => Number.isFinite(a.score))
    .sort((a, b) => a.score - b.score);
  if (anchors.length < 2) return '';
  let s;
  const lo = anchors[0];
  const hi = anchors[anchors.length - 1];
  if ((lo.thr < hi.thr && v <= lo.thr) || (lo.thr > hi.thr && v >= lo.thr)) s = lo.score;
  else if ((lo.thr < hi.thr && v >= hi.thr) || (lo.thr > hi.thr && v <= hi.thr)) s = hi.score;
  else {
    s = hi.score;
    for (let i = 1; i < anchors.length; i++) {
      const a = anchors[i - 1];
      const b = anchors[i];
      if (b.thr === a.thr) continue;
      if (Math.min(a.thr, b.thr) <= v && v <= Math.max(a.thr, b.thr)) {
        s = a.score + (b.score - a.score) * (v - a.thr) / (b.thr - a.thr);
        break;
      }
    }
  }
  if (s >= hi.score - 1e-9) return 'ok';
  if (s >= anchors[anchors.length - 2].score - 1e-9) return 'warn';
  return s > lo.score + 1e-9 ? 'bad' : 'deep';
}
/* 天气等级字典统一取自 @shared/dicts/weather.js（web / mobile 共用同一份） */
const WEATHER_RANK = WEATHER_RANK_BY_KEY;
const WEATHER_KEY_MAP = WEATHER_KEY_BY_NAME;
function weatherKey(row) {
  return row.weather_key || WEATHER_KEY_MAP[String(row.weather_level || '')] || 'normal';
}
function weatherCls(row) { return WEATHER_RANK[weatherKey(row)] == null ? 'light' : weatherKey(row); }
function adverseCls(v) {
  if (v == null) return '';
  const n = Number(v);
  return n >= 35 ? 'danger' : (n > 10 ? 'warn' : '');
}

/* ── 三种指标视图：卡片主指标 + 展开后的完整网格 ─────────────────────── */
const SCORE_FIELDS = [
  ['total_score', '总分'], ['t8_ontime_score', 'T8准时率得分'],
  ['fulfillment_score', '物流妥投率得分'], ['unsat_score', '不满意得分'],
  ['compound_overtime_score', '复合超时时长得分'], ['call_rate_score', '电联率得分'],
  ['im_reply_rate_score', 'IM回复率得分'], ['visit_rate_score', '商家拜访率得分'],
];
const RATE_FIELDS = [
  ['t8_ontime_rate', 'T8准时率', 'pos', 'ontime_rate', 't8_ontime_tiers', 2],
  ['fulfillment_rate', '物流妥投率', 'pos', 'delivery_rate', 'fulfillment_tiers'],
  ['unsat_rate', '不满意率', 'neg', 'unsat_rate', 'unsat_tiers'],
  ['avg_compound_overtime_sec', '复合超时(秒)', 'neg', 'compound_overtime', 'compound_tiers'],
  ['call_rate', '电联率', 'pos', 'call_rate', 'call_rate_tiers'],
  ['im_reply_rate', 'IM回复率', 'pos', 'im_reply_rate', 'im_reply_rate_tiers'],
  ['visit_rate', '商家拜访率', 'pos', 'visit_rate', 'visit_rate_tiers'],
];
const ORDER_FIELDS = [
  ['early_delivered', '提前点送达'], ['t8_timeout', 'T8超时'],
  ['gaobi_order', '高比单T8超时'], ['false_report_slow_unfinished', '虚假报备取消'],
  ['cancel_liable', '物流责取消'], ['gaobi_cancel_liable', '高比单责取消'],
  ['complaint', '投诉'], ['bad_review', '差评'], ['claim', '索赔'],
];
const DRILL_TIPS = {
  early_delivered: '违规处罚看板 · 违规类型 1039（提前点送达）',
  t8_timeout: '配送超时看板 · 运单明细',
  gaobi_order: '配送超时看板 · 按高比单过滤',
  false_report_slow_unfinished: '违规处罚看板 · 违规类型 1004（违规取消）',
  cancel_liable: '违规处罚看板 · 违规分类 CANCEL',
  gaobi_cancel_liable: '违规处罚看板 · 违规分类 CANCEL（无高比单细分）',
  complaint: '违规处罚看板 · 违规分类 COMPLAIN',
  bad_review: '违规处罚看板 · 违规分类 BAD_REVIEW',
  claim: '违规处罚看板 · 违规分类 CLAIM',
};

function rateValue(row, f) {
  const [key, , , , , digits] = f;
  const v = row[key];
  if (digits) return fmtRate(v, digits);
  if (key === 'avg_compound_overtime_sec') return fmtVal(v);
  return fmtRate(v);
}
function rateCls(row, f) {
  const [key, , direction, scoreKey, tierKey] = f;
  return targetCls(row[key], row[tierKey], direction, row.tier_scores && row.tier_scores[scoreKey]);
}
function primaryMetrics(row) {
  if (metricView.value === 'score') {
    return [
      { label: '总分', value: fmtVal(row.total_score), cls: scoreCls(row.total_score) },
      { label: 'T8得分', value: fmtVal(row.t8_ontime_score), cls: scoreCls(row.t8_ontime_score) },
      { label: '妥投得分', value: fmtVal(row.fulfillment_score), cls: scoreCls(row.fulfillment_score) },
    ];
  }
  if (metricView.value === 'rate') {
    return RATE_FIELDS.slice(0, 3).map((f) => ({ label: f[1], value: rateValue(row, f), cls: rateCls(row, f) }));
  }
  return [
    { label: 'T8超时', value: fmtVal(row.t8_timeout), cls: num(row.t8_timeout) > 0 ? 'bad' : '' },
    { label: '投诉', value: fmtVal(row.complaint), cls: num(row.complaint) > 0 ? 'bad' : '' },
    { label: '差评', value: fmtVal(row.bad_review), cls: num(row.bad_review) > 0 ? 'bad' : '' },
  ];
}
function detailMetrics(row) {
  if (metricView.value === 'score') {
    return SCORE_FIELDS.map(([key, label]) => ({ label, value: fmtVal(row[key]), cls: scoreCls(row[key]) }));
  }
  if (metricView.value === 'rate') {
    return RATE_FIELDS.map((f) => ({ label: f[1], value: rateValue(row, f), cls: rateCls(row, f) }));
  }
  return ORDER_FIELDS.map(([key, label]) => ({
    label, value: fmtVal(row[key]), cls: num(row[key]) > 0 ? 'bad' : '', drill: num(row[key]) > 0,
  }));
}
function openDrill(row, d) {
  drillInfo.value = {
    site: row.team_name,
    label: d.label,
    value: d.value,
    tip: DRILL_TIPS[ORDER_FIELDS.find((f) => f[1] === d.label)?.[0]] || '请在桌面版查看逐单明细',
  };
}
function toggleSite(row) { expanded.value = expanded.value === row.team_id ? null : row.team_id; }
const expanded = ref(null);
const sortedRows = computed(() => {
  const list = [...rows.value];
  if (sortMode.value === 'pushed') return list.sort((a, b) => num(b.pushed_order_volume) - num(a.pushed_order_volume));
  if (sortMode.value === 'name') return list.sort((a, b) => String(a.team_name || '').localeCompare(String(b.team_name || ''), 'zh-CN'));
  return list;
});

/* ── 读盘 / 刷新 ──────────────────────────────────────────────────────── */
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
function teamIds() {
  return teamSel.value === '__all__' ? teamOptions.value.map((t) => t.id) : [teamSel.value];
}
function applyRows(resp) {
  if (resp && resp.ok && Array.isArray(resp.rows)) {
    rows.value = resp.rows.filter((r) => r && num(r.pushed_order_volume) > 0);
    if (resp.data_status === 'no_data') noDataNote.value = resp.data_note || '今日运单明细尚未落盘，可点击刷新或等待自动取数';
    if (isHistory.value && resp.data_status === 'empty' && resp.data_note) periodNote.value = resp.data_note;
  } else if (resp && resp.ok === false) {
    errorMsg.value = (resp.error && (resp.error.message || resp.error)) || '考核数据计算出错，请稍后重试';
  }
}
async function readStation({ updateTime = true } = {}) {
  const resp = await fetchAssessmentStation({ teams: teamIds(), start: rangeStart(), end: rangeEnd() })
    .catch((e) => { errorMsg.value = e.message || '读取考核数据失败，请稍后重试'; return null; });
  applyRows(resp);
  if (updateTime && !isHistory.value && resp && resp.ok && resp.fetched_at) lastUpdated.value = resp.fetched_at;
  return resp;
}
async function readAfterRefresh(beforeFa) {
  const before = beijingMs(beforeFa);
  for (let i = 0; i < 5; i++) {
    const resp = await readStation({ updateTime: false });
    const fa = beijingMs(resp && resp.fetched_at);
    if (!resp || !Number.isFinite(fa) || (Number.isFinite(before) && fa > before)) {
      if (resp && resp.ok && resp.fetched_at) lastUpdated.value = resp.fetched_at;
      return;
    }
    if (i < 4) await sleep(3000);
  }
  if (!refreshNote.value) refreshNote.value = '已发起刷新，但数据暂未更新，请稍后重试';
}
async function load({ silent = false, fetch = false, manual = false } = {}) {
  beginLoad();
  errorMsg.value = '';
  refreshNote.value = '';
  noDataNote.value = '';
  periodNote.value = '';
  const beforeFa = lastUpdated.value;
  try {
    if (fetch && !isHistory.value) {
      refreshCycleActive = true;
      const combined = await fetchAssessmentRefresh({ teams: teamIds(), date: todayYmd(), manual })
        .catch((e) => {
          refreshNote.value = '刷新失败：' + (e.message || e);
          return null;
        });
      if (combined && combined.cooldown) {
        refreshNote.value = combined.error || `刷新冷却中，${combined.remaining_sec || 0}s 后可用`;
      } else if (combined) {
        const failed = (r) => !r || (r.cooldown !== true && r.ok !== true);
        const vFail = failed(combined.violation);
        const dFail = failed(combined.delivery);
        if (vFail && dFail) refreshNote.value = '两路取数均失败，请稍后重试';
        else if (vFail) refreshNote.value = '违规明细本次拉取失败，违规类指标可能为上次数据';
        else if (dFail) refreshNote.value = '运单明细本次拉取失败，订单类指标暂不展示';
        const remain = combined.remaining_sec;
        if (remain != null && Number.isFinite(Number(remain))) {
          cooldownRemaining.value = Number(remain);
          if (remain > 0) startCooldownTick();
        }
      }
      const didRefresh = !!(combined && ((combined.violation && combined.violation.ok) || (combined.delivery && combined.delivery.ok)));
      if (didRefresh) await readAfterRefresh(beforeFa);
      else await readStation();
      if (manual && didRefresh) clearReadback();
    } else {
      await readStation();
    }
  } catch (e) {
    if (!silent) errorMsg.value = e.message || '加载失败';
  } finally {
    refreshCycleActive = false;
    endLoad();
    if (autoRefresh.value) countdown.value = intervalSec.value;
  }
}

/* ── 实时调度：SSE 优先，断开时用只读轮询兜底；历史区间关闭 ──────────── */
const autoRefresh = ref(true);
const intervalSec = ref(600);
const refreshModes = [
  { key: 'off', label: '关闭', enabled: false, sec: 600 },
  { key: '300', label: '5 分钟', enabled: true, sec: 300 },
  { key: '600', label: '10 分钟', enabled: true, sec: 600 },
  { key: '900', label: '15 分钟', enabled: true, sec: 900 },
];
const refreshModeKey = computed(() => (autoRefresh.value ? String(intervalSec.value) : 'off'));
const cooldownRemaining = ref(0);
const countdown = ref(0);
const connState = ref('connecting');
const statusText = computed(() => ({
  connecting: '连接中', live: '实时连接', poll: '轮询更新', off: isHistory.value ? '历史只读' : '已暂停',
}[connState.value]));
let es = null;
let pollTimer = null;
let tickTimer = null;
let cooldownTimer = null;
let rbTimer = null;
let rbPendingAt = 0;
let refreshCycleActive = false;

function beijingMsOfEvent(ms) { return Number(ms) || 0; }
function clearReadback() {
  if (rbTimer) { clearTimeout(rbTimer); rbTimer = null; }
  rbPendingAt = 0;
}
function scheduleReadback(at) {
  rbPendingAt = Math.max(rbPendingAt, beijingMsOfEvent(at));
  if (rbTimer) clearTimeout(rbTimer);
  rbTimer = setTimeout(() => {
    rbTimer = null;
    if (refreshCycleActive || !rbPendingAt) return;
    const since = Number(rbPendingAt);
    const fa = beijingMs(lastUpdated.value);
    rbPendingAt = 0;
    // 事件时戳可能比落库时刻晚数秒，容差 15s 内视为已收到。
    if (Number.isFinite(since) && Number.isFinite(fa) && fa >= since - 15000) return;
    void load();
  }, 600);
}
function stopTick() { if (tickTimer) { clearInterval(tickTimer); tickTimer = null; } }
function startTick() {
  stopTick();
  tickTimer = setInterval(() => { if (countdown.value > 0) countdown.value--; }, 1000);
}
function stopPoll() { if (pollTimer) { clearInterval(pollTimer); pollTimer = null; } }
function startPoll() {
  if (pollTimer || !autoRefresh.value || isHistory.value) return;
  connState.value = 'poll';
  stopTick();
  pollTimer = setInterval(() => void load({ silent: true }), 60000);
  startTick();
  countdown.value = 60;
}
function closeSse() { if (es) { try { es.close(); } catch (e) { /* ignore */ } es = null; } }
function initSse() {
  if (!autoRefresh.value || isHistory.value) { connState.value = 'off'; return; }
  if (typeof EventSource === 'undefined') { startPoll(); return; }
  let url = '/api/assessment-fetch/stream';
  const token = getBearerToken();
  if (token) url += '?token=' + encodeURIComponent(token);
  try {
    // EventSource 默认不带凭据，必须显式声明，否则会被会话守卫拒成 401。
    es = new EventSource(url, { withCredentials: true });
  } catch (e) { startPoll(); return; }
  connState.value = 'connecting';
  es.onopen = () => {
    connState.value = 'live';
    stopPoll();
    countdown.value = intervalSec.value;
    startTick();
  };
  es.onerror = () => {
    closeSse();
    connState.value = 'poll';
    startPoll();
  };
  es.onmessage = (ev) => {
    let p = {};
    try { p = JSON.parse(ev.data); } catch (e) { return; }
    if (p && p.type === 'updated') {
      countdown.value = intervalSec.value;
      scheduleReadback(p.at);
    }
  };
}
function stopRealtime() {
  closeSse();
  stopPoll();
  stopTick();
  clearReadback();
  connState.value = 'off';
  countdown.value = 0;
}
function startRealtime() {
  stopRealtime();
  if (isHistory.value || !autoRefresh.value) { connState.value = 'off'; return; }
  initSse();
}
function startCooldownTick() {
  if (cooldownTimer) clearInterval(cooldownTimer);
  cooldownTimer = setInterval(() => {
    if (cooldownRemaining.value > 0) cooldownRemaining.value--;
    else { clearInterval(cooldownTimer); cooldownTimer = null; }
  }, 1000);
}

async function chooseRefreshMode(r) {
  if (!canAutoRefresh.value) return;
  autoRefresh.value = r.enabled;
  intervalSec.value = r.sec;
  if (!r.enabled && cooldownRemaining.value <= 0) {
    try {
      const s = await markRefreshCooldown();
      cooldownRemaining.value = s && s.remaining_sec != null ? s.remaining_sec : 60;
    } catch (e) { cooldownRemaining.value = 60; }
    startCooldownTick();
  }
  saveAssessmentAutoConfig({ enabled: r.enabled, intervalSec: r.sec })
    .catch(() => toast.show('自动刷新设置保存失败'));
  startRealtime();
}

async function manualRefresh() {
  if (!canRefresh.value) return;
  if (isHistory.value) { toast.show('历史区间只读，请切换到今天'); return; }
  if (cooldownRemaining.value > 0) { toast.show(`刷新冷却中，${cooldownRemaining.value}s 后可用`); return; }
  await load({ fetch: true, manual: true });
  if (!errorMsg.value && !refreshNote.value) toast.show('已刷新');
}
async function onPullRefresh() {
  if (!canRefresh.value) return;
  pulling.value = true;
  await manualRefresh();
  pulling.value = false;
}

watch(dateRange, () => {
  expanded.value = null;
  startRealtime();
  void load();
});

onMounted(async () => {
  await Promise.all([
    fetchTeams().then((t) => { teams.value = (t && t.teams) || []; }).catch(() => {}),
    fetchAssessmentTeams().then((c) => { teamsCfg.value = (c && c.teams) || []; }).catch(() => {}),
    fetchRefreshCooldown().then((s) => {
      if (s && s.remaining_sec > 0) { cooldownRemaining.value = s.remaining_sec; startCooldownTick(); }
    }).catch(() => {}),
    fetchAssessmentAutoConfig().then((c) => {
      if (c && typeof c.enabled === 'boolean') autoRefresh.value = c.enabled;
      if (c && c.intervalSec) intervalSec.value = c.intervalSec;
    }).catch(() => {}),
  ]);
  await load();
  initialized.value = true;
  startRealtime();
});
const initialized = ref(false);
onShow(() => { if (initialized.value) startRealtime(); });
onHide(() => stopRealtime());
onUnmounted(() => {
  stopRealtime();
  stopCooldownTick();
});

function goBack() {
  uni.navigateBack({ fail: () => uni.redirectTo({ url: '/pages/index/index' }) });
}
function toDesktop() {
  if (typeof document === 'undefined' || typeof window === 'undefined') {
    toast.show('请在浏览器中打开以切换桌面版');
    return;
  }
  setManualView('desktop');
  window.location.replace(targetPath('mobile', window.location.pathname, window.location.search));
}
</script>

<style scoped>
.monitor-page { background: var(--paper); }
.hero {
  padding: var(--m-top-gap) 18px 16px;
  background: linear-gradient(145deg, var(--brand-500) 0%, var(--brand-600) 92%);
  color: #fff;
  border-bottom-right-radius: 28px;
  position: relative;
  overflow: hidden;
}
.hero::after {
  content: 'A'; position: absolute; right: -6px; top: -34px;
  font-size: 128px; font-weight: 800; font-style: italic;
  color: rgba(255,255,255,.09); line-height: 1; pointer-events: none;
}
.hero-top { display: flex; align-items: center; gap: 10px; position: relative; z-index: 1; }
.hero-titles { flex: 1; min-width: 0; }
.eyebrow { font-size: 10px; letter-spacing: .16em; opacity: .78; }
.hero-title { margin-top: 2px; font-size: 23px; font-weight: 800; }
.hero-actions { display: flex; gap: 8px; }
.hero-btn {
  width: 34px; height: 34px; border-radius: 11px;
  display: grid; place-items: center; flex-shrink: 0;
  background: rgba(255,255,255,.18); color: #fff;
}
.hero-btn svg { width: 19px; height: 19px; }
.hero-btn:active { background: rgba(255,255,255,.32); }
.hero-btn.spinning svg { animation: spin 1s linear infinite; }
@keyframes spin { to { transform: rotate(360deg); } }
.hero-status {
  display: flex; align-items: center; gap: 7px; flex-wrap: wrap;
  margin-top: 10px; font-size: 12px; opacity: .95; position: relative; z-index: 1;
}
.live-dot { width: 7px; height: 7px; border-radius: 50%; background: #fff; box-shadow: 0 0 0 3px rgba(255,255,255,.22); }
.live-dot.live { background: #a8f0b8; box-shadow: 0 0 0 3px rgba(168,240,184,.25); }
.live-dot.poll { background: #ffe1a8; box-shadow: 0 0 0 3px rgba(255,225,168,.25); }
.live-dot.connecting { animation: pulse 1s ease-in-out infinite; }
@keyframes pulse { 50% { opacity: .35; } }
.status-sep { opacity: .6; }
.status-eta { margin-left: auto; font-variant-numeric: tabular-nums; opacity: .85; }
.hero-filter {
  display: flex; align-items: center; justify-content: space-between;
  margin-top: 10px; padding: 9px 12px; border-radius: 12px;
  background: rgba(255,255,255,.16); font-size: 12.5px; position: relative; z-index: 1;
}
.hero-filter svg { width: 14px; height: 14px; }
.hero-filter:active { background: rgba(255,255,255,.26); }

.control {
  display: flex; align-items: center; justify-content: space-between; gap: 10px;
  margin: 12px 18px 0;
}
.sort-btn {
  display: flex; align-items: center; gap: 4px;
  font-size: 12px; color: var(--ink-500); padding: 6px 4px; white-space: nowrap;
}
.sort-btn svg { width: 15px; height: 15px; }
.sort-btn:active { opacity: .6; }

.notice {
  display: flex; gap: 8px; align-items: flex-start;
  margin: 12px 18px 0; padding: 10px 12px;
  border-radius: 12px; font-size: 12px; line-height: 1.5;
  background: #fff4e0; color: #966000; border: 1px solid #f7dfae;
}
.notice.danger { background: #fbedec; color: #a52a20; border-color: #f5cecb; }
.notice.info { background: var(--brand-50); color: var(--brand-600); border-color: #ffddc9; }
.notice svg { width: 15px; height: 15px; flex-shrink: 0; margin-top: 1px; }

.section { margin-top: 16px; }
.section-head { display: flex; align-items: baseline; gap: 8px; margin: 0 18px 10px; }
.section-title { font-size: 15px; font-weight: 800; }
.section-sub { font-size: 11.5px; color: var(--ink-500); }
.kpi-grid {
  display: grid; grid-template-columns: repeat(2, minmax(0, 1fr));
  gap: 9px; margin: 0 18px;
}
.kpi-card {
  background: var(--card); border: 1px solid var(--line);
  border-radius: 14px; padding: 12px 13px; min-width: 0;
}
.kpi-value {
  display: block; font-size: 21px; font-weight: 800; line-height: 1.15;
  font-variant-numeric: tabular-nums; color: var(--ink-900);
}
.kpi-card.warn .kpi-value { color: var(--danger); }
.kpi-label { display: block; margin-top: 5px; font-size: 11.5px; color: var(--ink-500); }
.ratio-strip {
  display: flex; gap: 6px; margin: 9px 18px 0;
  padding: 10px 12px; border-radius: 12px;
  background: var(--card); border: 1px solid var(--line);
}
.ratio-item { flex: 1; min-width: 0; text-align: center; }
.ratio-label { display: block; font-size: 10.5px; color: var(--ink-500); }
.ratio-value { display: block; margin-top: 3px; font-size: 14px; font-weight: 700; font-variant-numeric: tabular-nums; }

.state-box {
  margin: 0 18px; padding: 40px 16px; border-radius: 14px;
  background: var(--card); border: 1px solid var(--line);
  text-align: center; color: var(--ink-500); font-size: 13px;
}
.state-sub { display: block; margin-top: 6px; font-size: 11.5px; color: var(--ink-300); }
.site-list { margin: 0 18px; display: flex; flex-direction: column; gap: 10px; }
.site-card {
  background: var(--card); border: 1px solid var(--line);
  border-radius: var(--radius-m); overflow: hidden;
}
.site-card.open { border-color: #ffc9aa; box-shadow: 0 6px 18px rgba(255,80,0,.08); }
.site-summary { padding: 13px 14px 11px; }
.site-summary:active { background: var(--paper); }
.site-line { display: flex; align-items: center; gap: 7px; min-width: 0; }
.site-name {
  flex: 1; min-width: 0; font-size: 14.5px; font-weight: 700;
  overflow: hidden; text-overflow: ellipsis; white-space: nowrap;
}
.weather-tag {
  flex-shrink: 0; font-size: 10.5px; padding: 3px 8px; border-radius: 999px;
  background: #eaf7ee; color: #1e8e4b;
}
.weather-tag.light { background: #eef4fa; color: #49779f; }
.weather-tag.moderate { background: #fff4e0; color: #b87400; }
.weather-tag.severe { background: #fbedec; color: var(--danger); }
.adverse { flex-shrink: 0; font-size: 10.5px; color: var(--ink-500); font-variant-numeric: tabular-nums; }
.adverse.warn { color: #b87400; font-weight: 700; }
.adverse.danger { color: var(--danger); font-weight: 700; }
.site-primary {
  display: grid; grid-template-columns: repeat(3, minmax(0, 1fr));
  gap: 6px; margin-top: 12px;
}
.sp-item { background: var(--paper); border-radius: 10px; padding: 9px 6px; text-align: center; min-width: 0; }
.sp-value {
  display: block; font-size: 16px; font-weight: 800;
  font-variant-numeric: tabular-nums; overflow: hidden; text-overflow: ellipsis; white-space: nowrap;
}
.sp-value.bad { color: var(--danger); }
.sp-value.ok { color: #1e8e4b; }
.sp-value.warn { color: #c07a00; }
.sp-value.deep { color: #a52a20; }
.sp-label { display: block; margin-top: 4px; font-size: 10.5px; color: var(--ink-500); }
.site-foot {
  display: flex; align-items: center; justify-content: space-between;
  margin-top: 10px; font-size: 11px; color: var(--ink-500);
}
.caret { width: 15px; height: 15px; transition: transform 180ms var(--ease-out-quart); }
.caret.open { transform: rotate(180deg); }
.site-detail { border-top: 1px solid var(--line); padding: 12px; background: #fffdfb; }
.detail-grid { display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); gap: 8px; }
.detail-cell {
  background: var(--card); border: 1px solid var(--line);
  border-radius: 10px; padding: 9px 10px; min-width: 0;
}
.detail-cell.tappable { border-color: #ffc9aa; }
.detail-cell.tappable:active { background: var(--brand-50); }
.d-label { display: block; font-size: 10.5px; color: var(--ink-500); overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.d-value {
  display: block; margin-top: 4px; font-size: 14px; font-weight: 700;
  font-variant-numeric: tabular-nums; overflow: hidden; text-overflow: ellipsis; white-space: nowrap;
}
.d-value.bad { color: var(--danger); }
.d-value.ok { color: #1e8e4b; }
.d-value.warn { color: #c07a00; }
.d-value.deep { color: #a52a20; }

.page-foot { margin: 24px 18px 4px; text-align: center; font-size: 11px; color: var(--ink-300); line-height: 1.8; }
.desktop-link { display: block; color: var(--brand-600); font-size: 12px; }
.bottom-space { height: 20px; }

.sheet-mask {
  position: fixed; inset: 0; z-index: 50;
  background: rgba(23,12,5,.42);
  display: flex; align-items: flex-end; justify-content: center;
}
.sheet {
  width: 100%; max-width: 560px; max-height: 78vh; overflow-y: auto;
  background: var(--card); border-radius: 22px 22px 0 0;
  padding: 18px 18px calc(20px + env(safe-area-inset-bottom, 0px));
  box-sizing: border-box;
}
.sheet-head {
  display: flex; justify-content: space-between; align-items: center;
  font-size: 16px; font-weight: 800; margin-bottom: 14px;
}
.sheet-done { font-size: 13px; font-weight: 600; color: var(--brand-600); padding: 6px 2px; }
.sheet-label { margin: 14px 0 8px; font-size: 11px; font-weight: 700; color: var(--ink-300); letter-spacing: .1em; }
.opt-grid { display: flex; flex-wrap: wrap; gap: 8px; }
.opt {
  padding: 9px 14px; border-radius: 10px;
  background: var(--paper); border: 1px solid var(--line);
  font-size: 13px; color: var(--ink-700);
}
.opt.active { background: var(--c-brand-soft); border-color: #ffc9aa; color: var(--c-brand); font-weight: 700; }
.opt:active { opacity: .7; }
.sheet-hint { display: block; margin-top: 14px; font-size: 11.5px; color: var(--ink-500); line-height: 1.6; }
.drill-sheet { text-align: left; }
.drill-value { font-size: 30px; font-weight: 800; color: var(--danger); font-variant-numeric: tabular-nums; }
.drill-site { display: block; margin-top: 4px; font-size: 13px; color: var(--ink-700); }
.drill-btn {
  margin-top: 16px; padding: 12px; border-radius: 12px; text-align: center;
  background: var(--brand-500); color: #fff; font-size: 14px; font-weight: 700;
}
.drill-btn:active { opacity: .85; }

/* 横屏 / 大屏手机与平板：指标与站点卡片横向铺开，减少纵向滚动 */
@media (min-width: 560px) {
  .kpi-grid { grid-template-columns: repeat(4, minmax(0, 1fr)); }
  .detail-grid { grid-template-columns: repeat(4, minmax(0, 1fr)); }
}
@media (orientation: landscape) and (min-height: 380px) {
  .hero { --m-top-gap: calc(env(safe-area-inset-top, 0px) + 8px); padding-bottom: 12px; }
  .hero-title { font-size: 20px; }
  .hero-status { margin-top: 8px; }
  .hero-filter { margin-top: 8px; }
  .section { margin-top: 12px; }
  .site-list { display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); align-items: start; }
  .sheet { max-height: 86vh; }
}
/* 小屏机型（如 iPhone SE）压缩留白，保证首屏可见 KPI */
@media (max-width: 360px) {
  .hero { padding-left: 14px; padding-right: 14px; }
  .control, .section-head, .kpi-grid, .ratio-strip, .site-list { margin-left: 14px; margin-right: 14px; }
  .kpi-value { font-size: 18px; }
  .sp-value { font-size: 14px; }
}
</style>
