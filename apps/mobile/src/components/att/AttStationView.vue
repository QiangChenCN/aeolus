<template>
  <view class="att-section">
    <view class="att-section-head">
      <text class="att-section-title">站点时段达成</text>
      <text class="att-section-sub">{{ stationCount }} 个站点</text>
    </view>
    <input class="att-search" v-model="stationKeyword" placeholder="搜索站点" confirm-type="search" />
    <view style="height: 9px" />
    <view class="att-chip-row">
      <view v-for="(t, i) in tables" :key="t.title" class="att-chip" :class="{ active: i === tableIndex }" @click="tableIndex = i">{{ shortTitles[i] }}</view>
    </view>
    <view style="height: 9px" />
    <text class="att-meta">{{ current.title }} · 口径随 PC 端，无目标视为达成</text>
    <view style="height: 9px" />

    <view v-if="filteredRows.length" class="att-list two-col">
      <view v-for="(r, idx) in pagedRows" :key="r.team_id + '_' + idx" class="att-card">
        <view class="att-card-head">
          <text class="att-card-name">{{ r._isTotal ? '全部站点合计' : (r.team_name || r.team_id) }}</text>
          <text v-if="current.scoreMode" class="att-rate">{{ r.full.score == null ? '—' : r.full.score + ' 分' }}</text>
          <text v-else class="att-rate" :class="tone(r.full.rate)">{{ fmtRate(r.full.rate) }}</text>
        </view>
        <text class="att-card-foot">
          {{ current.scoreMode ? `达标 ${r.full.hit ?? '—'} / ${r.full.total ?? '—'} 个时段` : `${current.numLabel} ${r.full.num} / ${current.denLabel} ${r.full.den}` }}
        </text>
        <view style="height: 8px" />
        <view class="att-chip-row">
          <view v-for="p in current.periods" :key="p.time_code" class="att-chip"
                :class="{ active: isOpen(r, p.time_code) }" @click="toggle(r, p.time_code)">
            {{ p.time_name }} {{ fmtRate(cell(r, p.time_code).rate) }}
          </view>
        </view>
        <view v-if="openedFor(r)" class="att-card-detail">
          <view class="att-detail-cell">
            <text class="att-detail-label">时段</text>
            <text class="att-detail-value">{{ periodName(openedFor(r)) }}</text>
          </view>
          <view class="att-detail-cell">
            <text class="att-detail-label">{{ current.numLabel }}</text>
            <text class="att-detail-value">{{ cell(r, openedFor(r)).num }}</text>
          </view>
          <view class="att-detail-cell">
            <text class="att-detail-label">{{ current.denLabel }}</text>
            <text class="att-detail-value">{{ cell(r, openedFor(r)).den }}</text>
          </view>
          <view class="att-detail-cell">
            <text class="att-detail-label">达成率</text>
            <text class="att-detail-value">{{ fmtRate(cell(r, openedFor(r)).rate) }}</text>
          </view>
        </view>
      </view>
    </view>
    <view v-else class="att-state">暂无站点数据</view>
    <view v-if="filteredRows.length > visibleCount" class="att-card-foot" style="text-align:center">继续上滑加载更多</view>
  </view>
</template>

<script setup>
import { computed, ref, watch } from 'vue';
import { storeToRefs } from 'pinia';
import { useAttendanceStore } from '../../stores/attendance.js';
import { buildStationRateTables } from '@shared/attend-period/derive.js';

const store = useAttendanceStore();
const { stationRowsFiltered, stationPeriods } = storeToRefs(store);

const shortTitles = ['有效/目标', '有效/排班', '有单/目标', '有单/排班'];
const tables = computed(() => buildStationRateTables(stationRowsFiltered.value, stationPeriods.value));
const tableIndex = ref(0);
const current = computed(() => tables.value[tableIndex.value] || { title: '', rows: [], periods: [], numLabel: '有效', denLabel: '目标', scoreMode: false });
const stationKeyword = ref('');
const filteredRows = computed(() => {
  const kw = String(stationKeyword.value || '').trim().toLowerCase();
  if (!kw) return current.value.rows;
  return current.value.rows.filter((r) => !r._isTotal
    && String(r.team_name || r.team_id || '').toLowerCase().includes(kw));
});
const stationCount = computed(() => (stationKeyword.value.trim()
  ? filteredRows.value.length
  : Math.max(0, current.value.rows.length - 1)));

function fmtRate(v) { return v == null ? '—' : `${v}%`; }
function tone(rate) {
  if (rate == null) return '';
  return rate >= 100 ? 'good' : rate >= 80 ? 'warn' : 'bad';
}
function cell(row, tc) { return row.cells?.[String(tc)] || { rate: null, num: '—', den: '—' }; }
function periodName(tc) { return current.value.periods.find((p) => String(p.time_code) === String(tc))?.time_name || String(tc); }
function keyOf(row, tc) { return `st_${row.team_id}_${tc}_${tableIndex.value}`; }
function isOpen(row, tc) { return !!store.expanded[keyOf(row, tc)]; }
function toggle(row, tc) { const k = keyOf(row, tc); store.expanded[k] = !store.expanded[k]; }
function openedFor(row) {
  return current.value.periods.find((p) => store.expanded[keyOf(row, p.time_code)])?.time_code || null;
}

const visibleCount = ref(20);
const pagedRows = computed(() => filteredRows.value.slice(0, visibleCount.value));
watch(tableIndex, () => { visibleCount.value = 20; store.expanded = {}; });
watch(stationKeyword, () => { visibleCount.value = 20; });
defineExpose({ loadMore() { visibleCount.value += 20; } });
</script>
