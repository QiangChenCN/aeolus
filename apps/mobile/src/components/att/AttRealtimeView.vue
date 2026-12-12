<template>
  <view>
    <view class="att-section">
      <view class="att-section-head">
        <text class="att-section-title">实时概况</text>
        <text class="att-section-sub">{{ selected ? selected.time_name + ' · 剩余 ' + remainText(selected.remain) : '当前不在时段内' }}</text>
      </view>
      <view class="seg-tabs">
        <view v-for="v in views" :key="v.key" class="seg-tab" :class="{ active: store.onlineView === v.key }" @click="store.onlineView = v.key">{{ v.label }}</view>
      </view>

      <view v-if="!selected" class="att-state">当前没有进行中的时段<text class="sub">可切换日期或下拉刷新</text></view>
      <template v-else>
        <view class="att-kpis">
          <view v-for="c in kpis" :key="c.label" class="att-kpi" :class="c.tone">
            <text class="att-kpi-value">{{ c.value }}</text>
            <text class="att-kpi-label">{{ c.label }}</text>
          </view>
        </view>

        <view class="att-overview">
          <view class="att-donut" :style="{ background: donutStyle }">
            <view class="att-donut-inner">
              <text class="att-donut-num">{{ donutValue }}</text>
              <text class="att-donut-unit">{{ store.onlineView === 'online' ? '在线率' : (selected.run === 'running' ? '预计有效' : '排班有效') }}</text>
            </view>
          </view>
          <view class="att-kv-list">
            <view v-for="kv in donutKvs" :key="kv.label" class="att-kv" :class="kv.tone">
              <text>{{ kv.label }}</text><b>{{ kv.value }}</b>
            </view>
          </view>
        </view>

        <view v-if="store.onlineView === 'achievement'" class="att-breakdown">
          <view class="att-breakdown-item done"><text class="att-breakdown-label">已达标</text><text class="att-breakdown-value">{{ model.overview.achievedN }}</text></view>
          <view class="att-breakdown-item project"><text class="att-breakdown-label">预估可达标</text><text class="att-breakdown-value">{{ model.overview.projectedN }}</text></view>
          <view class="att-breakdown-item bad"><text class="att-breakdown-label">不可达标</text><text class="att-breakdown-value">{{ model.overview.badN }}</text></view>
        </view>
      </template>
    </view>

    <view class="att-section">
      <view class="att-section-head">
        <text class="att-section-title">{{ store.onlineView === 'online' ? '站点在线（低率优先）' : '站点达成（低率优先）' }}</text>
        <text class="att-section-sub">点击展开 · {{ stationList.length }} 站</text>
      </view>
      <view v-if="stationList.length" class="att-list two-col">
        <view v-for="s in stationList" :key="s.team_id" class="att-card">
          <view class="att-card-head" @click="toggleStation(s.team_id)">
            <text class="att-card-name">{{ s.team_name }}</text>
            <text class="att-rate" :class="rateTone(s.rateShown ?? s.rate)">{{ fmtRate(s.rateShown ?? s.rate) }}</text>
          </view>
          <view class="att-bar"><i :class="rateTone(s.rateShown ?? s.rate)" :style="{ width: barWidth(s.rateShown ?? s.rate) }" /></view>
          <view class="att-card-foot">{{ stationFoot(s) }}</view>
          <view v-if="isStationOpen(s.team_id)" class="att-card-detail">
            <view v-for="d in stationDetails(s)" :key="d.label" class="att-detail-cell">
              <text class="att-detail-label">{{ d.label }}</text>
              <text class="att-detail-value">{{ d.value }}</text>
            </view>
          </view>
        </view>
      </view>
      <view v-else class="att-state">暂无站点数据</view>
    </view>

    <view class="att-section">
      <view class="att-section-head">
        <text class="att-section-title">骑手达成明细</text>
        <text class="att-section-sub">{{ filteredRiders.length }} 人 · 异常优先</text>
      </view>
      <input class="att-search" v-model="store.keyword" placeholder="搜索骑手 / 站点" confirm-type="search" />
      <view style="height: 8px" />
      <view class="att-chip-row">
        <view v-for="o in statusOptions" :key="o.value" class="att-chip" :class="{ active: store.statusFilter === o.value }" @click="store.statusFilter = o.value">{{ o.label }}</view>
        <view class="att-chip" @click="store.filterOpen = true">更多筛选</view>
      </view>
      <view style="height: 9px" />
      <view v-if="pagedRiders.length" class="att-list">
        <view v-for="r in pagedRiders" :key="r.rider_id + '_' + r.team_id" class="att-card">
          <view class="att-card-head">
            <text class="att-card-name">{{ r.rider_name || r.rider_id || '—' }}</text>
            <text class="att-sched" :class="{ no: !r.scheduled }">{{ r.scheduled ? '排班' : '未排班' }}</text>
            <text class="att-badge" :class="r.status.tone">{{ r.status.text }}</text>
          </view>
          <view class="att-card-foot">{{ r.team_name }} · {{ workText(r.workStatus) }} · 配送中 {{ r.deliveryOrder }}</view>
          <view class="att-card-foot">
            单 {{ fmtNum(r.orders) }}/{{ r.orderTarget || '免考核' }} · 时长 {{ fmtSec(r.doneSec) }}/{{ r.reqSec ? fmtSec(r.reqSec) : '免考核' }}
          </view>
          <view class="att-bar"><i :class="r.status.tone === 'bad' ? 'bad' : ''" :style="{ width: barWidth(r.donePct) }" /></view>
        </view>
      </view>
      <view v-else class="att-state">{{ store.keyword || store.statusFilter !== 'all' ? '该筛选条件下暂无骑手' : '暂无骑手明细' }}</view>
      <view v-if="filteredRiders.length > visibleCount" class="att-card-foot" style="text-align:center">继续上滑加载更多（{{ pagedRiders.length }}/{{ filteredRiders.length }}）</view>
    </view>
  </view>
</template>

<script setup>
import { computed, ref, watch } from 'vue';
import { storeToRefs } from 'pinia';
import { useAttendanceStore } from '../../stores/attendance.js';
import {
  buildRealtimeModel, workStatusInfo, remainText, fmtDurSec,
} from '@shared/attend-period/derive.js';

const store = useAttendanceStore();
const { stationRowsFiltered, riderRowsFiltered, riderPeriods, date, nowTick } = storeToRefs(store);

const views = [{ key: 'online', label: '实时在线' }, { key: 'achievement', label: '预估达成' }];
const statusOptions = [
  { label: '全部', value: 'all' },
  { label: '达标', value: 'achieved' },
  { label: '可达标', value: 'projected' },
  { label: '不可达标', value: 'bad' },
];

const model = computed(() => buildRealtimeModel({
  stationRows: stationRowsFiltered.value,
  riderRows: riderRowsFiltered.value,
  periods: riderPeriods.value,
  date: date.value,
  nowMs: nowTick.value,
}));
const selected = computed(() => model.value.selected);

function fmtRate(v) { return v == null ? '—' : `${v}%`; }
function fmtNum(v) { return v == null ? '—' : String(v); }
function fmtSec(v) { return v == null ? '—' : fmtDurSec(v); }
function workText(ws) { return workStatusInfo(ws).text; }
function rateTone(rate) {
  if (rate == null) return '';
  return rate < 60 ? 'bad' : rate < 80 ? 'warn' : 'good';
}
function barWidth(rate) { return `${Math.max(0, Math.min(100, Number(rate) || 0))}%`; }

const donutValue = computed(() => {
  const v = store.onlineView === 'online' ? model.value.onlineStats?.rate : model.value.overview.rateShown;
  return v == null ? '—' : `${v}%`;
});
const donutStyle = computed(() => {
  const v = Math.max(0, Math.min(100, Number(store.onlineView === 'online'
    ? model.value.onlineStats?.rate : model.value.overview.rateShown) || 0));
  return `conic-gradient(#ff5000 0 ${v}%, #ffeee6 ${v}% 100%)`;
});
const donutKvs = computed(() => {
  if (store.onlineView === 'online') {
    const s = model.value.onlineStats;
    return [
      { label: '排班人数', value: s?.sched ?? '—', tone: '' },
      { label: '在线人数', value: s?.online ?? '—', tone: '' },
      { label: '未在线（小休/下班）', value: s ? `${s.notOnline}（${s.rest}/${s.offline}）` : '—', tone: 'bad' },
    ];
  }
  const o = model.value.overview;
  return [
    { label: '目标人数', value: o.target ?? '—', tone: '' },
    { label: '排班人数', value: o.scheduled ?? '—', tone: '' },
    { label: '已达标 + 预估可达', value: o.achievedN + o.projectedN, tone: 'brand' },
  ];
});
const kpis = computed(() => {
  if (store.onlineView === 'online') {
    const s = model.value.onlineStats;
    return [
      { label: '排班人数', value: s?.sched ?? '—', tone: '' },
      { label: '在线人数', value: s?.online ?? '—', tone: 'ok' },
      { label: '未在线', value: s?.notOnline ?? '—', tone: 'bad' },
      { label: '在线率', value: fmtRate(s?.rate), tone: (s?.rate ?? 100) < 80 ? 'warn' : '' },
    ];
  }
  const o = model.value.overview;
  return [
    { label: '目标人数', value: o.target ?? '—', tone: '' },
    { label: '排班人数', value: o.scheduled ?? '—', tone: '' },
    { label: '已达标 + 预估可达', value: o.achievedN + o.projectedN, tone: 'ok' },
    { label: '不可达标', value: o.badN, tone: o.badN > 0 ? 'bad' : '' },
  ];
});

const stationList = computed(() => store.onlineView === 'online'
  ? model.value.stationOnlineCards : model.value.stationCards);
function stationFoot(s) {
  if (store.onlineView === 'online') {
    return `排班 ${s.sched} · 在线 ${s.online} · 未在线 ${s.notOnline}（小休 ${s.rest} · 下班 ${s.offline}）`;
  }
  return `排班 ${s.scheduled ?? '—'} · 达标 ${s.achievedN} · 预估达标 ${s.projectedN} · 不可达标 ${s.badN}`;
}
function stationDetails(s) {
  if (store.onlineView === 'online') {
    return [
      { label: '排班', value: s.sched },
      { label: '在线', value: s.online },
      { label: '小休', value: s.rest },
      { label: '下班', value: s.offline },
      { label: '背单下班', value: s.offlineDeliv },
      { label: '背单小休', value: s.restDeliv },
    ];
  }
  return [
    { label: '目标', value: s.target ?? '—' },
    { label: '排班', value: s.scheduled ?? '—' },
    { label: '已达标', value: s.achievedN },
    { label: '预估可达', value: s.projectedN },
    { label: '不可达标', value: s.badN },
    { label: '达成率', value: fmtRate(s.rateShown) },
  ];
}
function isStationOpen(id) { return !!store.expanded['rt_' + id]; }
function toggleStation(id) {
  const key = 'rt_' + id;
  store.expanded[key] = !store.expanded[key];
}

const toneOf = { achieved: 'done', projected: 'project', bad: 'bad' };
const wsText = (r) => {
  const t = workStatusInfo(r.workStatus).text;
  return t === '-' ? '未映射' : t;
};
const filteredRiders = computed(() => model.value.riderDetailRows.filter((r) => {
  if (store.statusFilter !== 'all' && r.status.tone !== toneOf[store.statusFilter]) return false;
  if (store.schedFilter && (r.scheduled ? 'yes' : 'no') !== store.schedFilter) return false;
  if (store.wsFilter.length && !store.wsFilter.includes(wsText(r))) return false;
  if (store.delivFilter.length && !store.delivFilter.includes(r.deliveryOrder)) return false;
  const kw = String(store.keyword || '').trim().toLowerCase();
  if (!kw) return true;
  return [r.rider_name, r.rider_id, r.team_name].some((v) => String(v || '').toLowerCase().includes(kw));
}));

const visibleCount = ref(20);
const pagedRiders = computed(() => filteredRiders.value.slice(0, visibleCount.value));
watch([() => store.keyword, () => store.statusFilter, () => store.schedFilter, () => store.wsFilter, () => store.delivFilter, filteredRiders],
  () => { visibleCount.value = 20; });
defineExpose({
  loadMore() { visibleCount.value += 20; },
  workStatusOptions() {
    return [...new Set(model.value.riderDetailRows.map(wsText))];
  },
  deliveryOptions() {
    return [...new Set(model.value.riderDetailRows.map((r) => r.deliveryOrder))].sort((a, b) => a - b);
  },
});
</script>
