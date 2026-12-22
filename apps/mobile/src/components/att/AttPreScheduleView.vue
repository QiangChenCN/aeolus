<template>
  <view class="att-section">
    <view class="att-section-head">
      <text class="att-section-title">预排班</text>
      <view class="att-section-actions">
        <text class="att-section-sub">按日期查看各站点时段排班满足率</text>
        <text class="att-section-filter" @click="store.filterOpen = true">筛选 ›</text>
      </view>
    </view>
    <view class="att-card">
      <view class="att-meta">开始日期</view>
      <input class="att-date-input" v-model="store.preDates[0]" placeholder="YYYY-MM-DD" />
      <view style="height: 8px" />
      <view class="att-meta">结束日期</view>
      <input class="att-date-input" v-model="store.preDates[1]" placeholder="YYYY-MM-DD" />
      <view style="height: 10px" />
      <view v-if="auth.hasPerm('data:refresh')" class="att-inline-btn" style="text-align:center" @click="reloadPre">{{ store.preLoading ? '加载中…' : (store.preLoaded ? '重新加载' : '加载预排班') }}</view>
    </view>
    <view v-if="store.preError" class="att-notice danger" style="margin-left:0; margin-right:0">{{ store.preError }}</view>

    <view v-for="day in days" :key="day.date" style="margin-top:14px">
      <view class="att-section-head">
        <text class="att-section-title">{{ day.date }}</text>
        <text class="att-section-sub">{{ day.rows.length - 1 }} 站</text>
      </view>
      <view class="att-list two-col">
        <view v-for="(r, idx) in day.rows" :key="r.team_id + '_' + idx" class="att-card">
          <view class="att-card-head">
            <text class="att-card-name">{{ r._isTotal ? '全部站点合计' : (r.team_name || r.team_id) }}</text>
            <text class="att-rate" :class="tone(preCell(r, '全天').rate)">{{ fmtRate(preCell(r, '全天').rate) }}</text>
          </view>
          <view class="att-card-foot">全天 排 {{ preCell(r, '全天').scheduled }} / 应 {{ preCell(r, '全天').required }}</view>
          <view style="height: 8px" />
          <view class="att-chip-row">
            <view v-for="p in day.periods" :key="p" class="att-chip" :class="{ active: isOpen(day.date, r, p) }" @click="toggle(day.date, r, p)">
              {{ p }} {{ fmtRate(preCell(r, p).rate) }}
            </view>
          </view>
          <view v-if="openedFor(day.date, r)" class="att-card-detail">
            <view class="att-detail-cell">
              <text class="att-detail-label">时段</text>
              <text class="att-detail-value">{{ openedFor(day.date, r) }}</text>
            </view>
            <view class="att-detail-cell">
              <text class="att-detail-label">已排</text>
              <text class="att-detail-value">{{ preCell(r, openedFor(day.date, r)).scheduled }}</text>
            </view>
            <view class="att-detail-cell">
              <text class="att-detail-label">应排</text>
              <text class="att-detail-value">{{ preCell(r, openedFor(day.date, r)).required }}</text>
            </view>
            <view class="att-detail-cell">
              <text class="att-detail-label">满足率</text>
              <text class="att-detail-value">{{ fmtRate(preCell(r, openedFor(day.date, r)).rate) }}</text>
            </view>
          </view>
        </view>
      </view>
    </view>

    <view v-if="!days.length && !store.preLoading" class="att-state">{{ store.preError ? '加载失败，请重试' : '暂无预排班数据' }}</view>
    <view v-if="store.preLoading && !days.length" class="att-state">预排班加载中（需导出并解析排班表，约 30~120 秒）…</view>
  </view>
</template>

<script setup>
import { computed, onMounted, watch } from 'vue';
import { storeToRefs } from 'pinia';
import { useAuthStore } from '@shared/stores/auth.js';
import { useAttendanceStore } from '../../stores/attendance.js';
import { buildPreDayTables } from '@shared/attend-period/derive.js';

const auth = useAuthStore();
const store = useAttendanceStore();
const { preRaw, filterTeamIds } = storeToRefs(store);
const days = computed(() => buildPreDayTables(preRaw.value, filterTeamIds.value));

function preCell(row, p) { return row.cells?.[p] || { rate: null, scheduled: '—', required: '—' }; }
function fmtRate(v) { return v == null ? '—' : `${v}%`; }
function tone(rate) {
  if (rate == null) return '';
  return rate >= 100 ? 'good' : rate >= 80 ? 'warn' : 'bad';
}
function keyOf(date, row, p) { return `pre_${date}_${row.team_id}_${p}`; }
function isOpen(date, row, p) { return !!store.expanded[keyOf(date, row, p)]; }
function toggle(date, row, p) { const k = keyOf(date, row, p); store.expanded[k] = !store.expanded[k]; }
function openedFor(date, row) {
  return (days.value.find((d) => d.date === date)?.periods || []).find((p) => store.expanded[keyOf(date, row, p)]) || null;
}
function reloadPre() {
  if (!auth.hasPerm('data:refresh')) return;
  store.loadPre(true);
}

onMounted(() => { store.loadPre(); });
watch(() => store.preDates.slice(), () => { store.invalidatePre(); store.loadPre(true); }, { deep: true });
watch(filterTeamIds, () => { store.invalidatePre(); store.loadPre(true); });
</script>
