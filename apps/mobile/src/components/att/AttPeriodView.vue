<template>
  <view class="att-section">
    <view class="att-section-head">
      <text class="att-section-title">时段明细与反馈</text>
      <view class="att-section-actions">
        <text class="att-section-sub">{{ rows.length }} 条 · 未达标优先展示</text>
        <text class="att-section-filter" @click="store.filterOpen = true">筛选 ›</text>
      </view>
    </view>
    <view class="att-chip-row">
      <view class="att-chip" :class="{ active: !store.periodFilters.periodFilter.length }" @click="store.periodFilters.periodFilter = []">全部时段</view>
      <view v-for="p in periodOptions" :key="p.code" class="att-chip" :class="{ active: store.periodFilters.periodFilter.includes(p.code) }" @click="togglePeriod(p.code)">{{ p.name }}</view>
    </view>
    <view style="height: 7px" />
    <view class="att-chip-row">
      <view v-for="a in achOptions" :key="a" class="att-chip" :class="{ active: store.periodFilters.achFilter.includes(a) }" @click="toggleAch(a)">{{ a }}</view>
    </view>
    <view style="height: 9px" />

    <view v-if="pagedRows.length" class="att-list">
      <view v-for="(r, idx) in pagedRows" :key="r.time_code + r.team_id + r.rider_id + '_' + idx" class="att-card">
        <view class="att-card-head">
          <text class="att-card-name">{{ r.time_name }} · {{ r.rider_name || r.rider_id }}</text>
          <text class="att-badge" :class="r.badgeClass">{{ r.achievedText }}</text>
        </view>
        <view class="att-card-foot">{{ r.team_name }} · 完成单 {{ r.orders }}/{{ r.orderTarget }}</view>
        <view class="att-card-foot">有效在线 {{ r.onlineDur }}/{{ r.onlineTarget }}</view>
        <view class="att-card-foot">
          <text :class="{ 'att-miss': r.orderOk === false }">单量{{ r.orderOk === false ? '不足' : '达标' }}</text>
          <text> · </text>
          <text :class="{ 'att-miss': r.onlineOk === false }">时长{{ r.onlineOk === false ? '不足' : '达标' }}</text>
        </view>
        <view class="att-card-foot">
          <text>{{ r.feedbackText }}</text>
          <text v-if="r.feedbackMeta"> · {{ r.feedbackMeta }}</text>
        </view>
        <view v-if="r.canFeedback && canWrite" style="margin-top:8px; display:flex; justify-content:flex-end">
          <view class="att-inline-btn" @click="openFeedback(r)">{{ r.hasFeedback ? '编辑反馈' : '填写反馈' }}</view>
        </view>
      </view>
    </view>
    <view v-else class="att-state">当前筛选下暂无时段明细</view>
    <view v-if="rows.length > visibleCount" class="att-card-foot" style="text-align:center">继续上滑加载更多（{{ pagedRows.length }}/{{ rows.length }}）</view>
  </view>
</template>

<script setup>
import { computed, ref, watch } from 'vue';
import { storeToRefs } from 'pinia';
import { useAttendanceStore } from '../../stores/attendance.js';
import { useAuthStore } from '@shared/stores/auth.js';
import { buildPeriodRiderRows } from '@shared/attend-period/derive.js';

const store = useAttendanceStore();
const auth = useAuthStore();
const { tpRows, riderRowsFiltered, riderPeriods, feedbackMap, date, nowTick, filterTeamIds } = storeToRefs(store);
const canWrite = computed(() => auth.hasPerm('feedback:write'));
const achOptions = ['不达标', '不可达标', '可达标', '达标', '未开始'];
const periodOptions = computed(() => tpRows.value.filter((p) => String(p.time_code) !== '9999')
  .map((p) => ({ code: String(p.time_code), name: p.time_name })));

const allRows = computed(() => buildPeriodRiderRows({
  tpRows: tpRows.value,
  riderRows: riderRowsFiltered.value,
  riderPeriods: riderPeriods.value,
  feedbackMap: feedbackMap.value,
  date: date.value,
  nowMs: nowTick.value,
  filters: { teamIds: [], periodCodes: store.periodFilters.periodFilter, achValues: store.periodFilters.achFilter },
}));
// 异常优先：不可达标 / 不达标 → 可达标 → 未开始 → 达标
const rank = { '不可达标': 0, '不达标': 0, '可达标': 1, '未配置': 2, '未开始': 3, '达标': 4 };
const rows = computed(() => allRows.value.slice().sort((a, b) =>
  (rank[a.achievedText] ?? 5) - (rank[b.achievedText] ?? 5)
  || String(a.team_name).localeCompare(String(b.team_name), 'zh-Hans-CN')
  || String(a.rider_name).localeCompare(String(b.rider_name), 'zh-Hans-CN')));

function togglePeriod(code) {
  store.periodFilters.periodFilter = store.periodFilters.periodFilter.includes(code)
    ? store.periodFilters.periodFilter.filter((c) => c !== code) : [...store.periodFilters.periodFilter, code];
}
function toggleAch(a) {
  store.periodFilters.achFilter = store.periodFilters.achFilter.includes(a)
    ? store.periodFilters.achFilter.filter((x) => x !== a) : [...store.periodFilters.achFilter, a];
}
function openFeedback(row) { store.feedbackRow = row; }

const visibleCount = ref(20);
const pagedRows = computed(() => rows.value.slice(0, visibleCount.value));
watch([() => store.periodFilters.periodFilter, () => store.periodFilters.achFilter, filterTeamIds, rows], () => { visibleCount.value = 20; });
defineExpose({ loadMore() { visibleCount.value += 20; } });
</script>
