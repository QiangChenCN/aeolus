<template>
  <view class="att-section">
    <view class="att-section-head">
      <text class="att-section-title">骑手时段达成</text>
      <view class="att-section-actions">
        <text class="att-section-sub">{{ sortedRows.length }} 人 · 点击时段查看明细</text>
        <text class="att-section-filter" @click="store.filterOpen = true">筛选 ›</text>
      </view>
    </view>
    <view style="display:flex; gap:8px; align-items:center">
      <input class="att-search" v-model="store.riderFilters.keyword" placeholder="搜索骑手 / 站点" confirm-type="search" />
      <view class="att-sort" @click="cycleSort">{{ sortLabel }}</view>
    </view>
    <view style="height: 9px" />

    <view v-if="pagedRows.length" class="att-list">
      <view v-for="r in pagedRows" :key="r.rider_id + '_' + r.team_id" class="att-card">
        <view class="att-card-head">
          <text class="att-card-name">{{ r.rider_name || r.rider_id || '—' }}</text>
          <text class="att-badge" :class="achTone(r.full_day_achieved)">{{ fullText(r.full_day_achieved) }}</text>
        </view>
        <view class="att-card-foot">{{ r.team_name }} · 全天 单{{ r.full_day_orders ?? '—' }} · 时{{ fullHour(r.full_day_online_h) }}h</view>
        <view style="height: 8px" />
        <view class="att-chip-row">
          <view v-for="p in periods" :key="p.time_code" class="att-chip" :class="{ active: isOpen(r, p.time_code) }" @click="toggle(r, p.time_code)">
            {{ p.time_name }} {{ badge(r, p.time_code) }}
          </view>
        </view>
        <view v-if="openedFor(r)" class="att-card-detail">
          <view class="att-detail-cell">
            <text class="att-detail-label">时段</text>
            <text class="att-detail-value">{{ periodName(openedFor(r)) }}</text>
          </view>
          <view class="att-detail-cell">
            <text class="att-detail-label">状态</text>
            <text class="att-detail-value">{{ badge(r, openedFor(r)) }}</text>
          </view>
          <view class="att-detail-cell">
            <text class="att-detail-label">完成单量</text>
            <text class="att-detail-value">{{ cell(r, openedFor(r)).orders ?? 0 }}</text>
          </view>
          <view class="att-detail-cell">
            <text class="att-detail-label">有效时长</text>
            <text class="att-detail-value">{{ hour(cell(r, openedFor(r)).online_sec) }}h</text>
          </view>
        </view>
      </view>
    </view>
    <view v-else class="att-state">暂无骑手数据</view>
    <view v-if="sortedRows.length > visibleCount" class="att-card-foot" style="text-align:center">继续上滑加载更多</view>
  </view>
</template>

<script setup>
import { computed, ref, watch } from 'vue';
import { storeToRefs } from 'pinia';
import { useAttendanceStore } from '../../stores/attendance.js';
import { sortRiderRows } from '@shared/attend-period/derive.js';

const store = useAttendanceStore();
const { riderRowsFiltered, riderPeriods } = storeToRefs(store);
const periods = computed(() => riderPeriods.value.filter((p) => !p.is_full_day && String(p.time_code) !== '9999'));
const sortFields = ['', 'rider_name', 'team_name', 'full'];
const sortLabel = computed(() => ({
  '': '默认排序', rider_name: '按骑手', team_name: '按站点', full: '按全天',
}[store.riderFilters.sortField] || '默认排序'));
function cycleSort() {
  const i = sortFields.indexOf(store.riderFilters.sortField);
  store.riderFilters.sortField = sortFields[(i + 1) % sortFields.length];
  store.riderFilters.sortOrder = 'asc';
}
const rows = computed(() => {
  const kw = String(store.riderFilters.keyword || '').trim().toLowerCase();
  const list = kw
    ? riderRowsFiltered.value.filter((r) => [r.rider_name, r.rider_id, r.team_name].some((v) => String(v || '').toLowerCase().includes(kw)))
    : riderRowsFiltered.value;
  return sortRiderRows(list, store.riderFilters.sortField, store.riderFilters.sortOrder);
});

function cell(row, tc) { return row.cells?.[String(tc)] || {}; }
function badge(row, tc) {
  const c = cell(row, tc);
  if (!c.scheduled) return '未排班';
  if (c.configured === false) return '未配置';
  if (c.achieved === true) return '达标';
  if (c.achieved === false) return '未达标';
  return '—';
}
function achTone(v) { return v === true ? 'done' : v === false ? 'bad' : 'mute'; }
function fullText(v) { return v == null ? '—' : v ? '全天达标' : '全天未达标'; }
function hour(sec) { return sec == null ? '—' : String(Math.round((sec / 3600) * 10) / 10); }
function fullHour(v) { return v == null ? '—' : String(v); }
function periodName(tc) { return periods.value.find((p) => String(p.time_code) === String(tc))?.time_name || String(tc); }
function keyOf(row, tc) { return `rd_${row.team_id}_${row.rider_id}_${tc}`; }
function isOpen(row, tc) { return !!store.expanded[keyOf(row, tc)]; }
function toggle(row, tc) { const k = keyOf(row, tc); store.expanded[k] = !store.expanded[k]; }
function openedFor(row) { return periods.value.find((p) => store.expanded[keyOf(row, p.time_code)])?.time_code || null; }

const visibleCount = ref(20);
const sortedRows = computed(() => rows.value);
const pagedRows = computed(() => sortedRows.value.slice(0, visibleCount.value));
watch(rows, () => { visibleCount.value = 20; });
defineExpose({ loadMore() { visibleCount.value += 20; } });
</script>
