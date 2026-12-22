<template>
  <view v-if="open" class="att-sheet-mask" @click="$emit('close')">
    <view class="att-sheet att-realtime-filter" @click.stop>
      <view class="att-sheet-head"><text>筛选</text></view>
      <scroll-view class="att-sheet-body" scroll-y>
        <view class="att-sheet-label">站点（可多选）</view>
        <AttStationSelect view-key="realtime" />

        <view class="att-sheet-label">骑手达成状态</view>
        <view class="att-opt-grid">
          <view v-for="o in statusOptions" :key="o.value" class="att-opt" :class="{ active: f.statusFilter === o.value }" @click="f.statusFilter = o.value">{{ o.label }}</view>
        </view>

        <view class="att-sheet-label">排班</view>
        <view class="att-opt-grid">
          <view v-for="o in schedOptions" :key="o.value" class="att-opt" :class="{ active: f.schedFilter === o.value }" @click="f.schedFilter = o.value">{{ o.label }}</view>
        </view>

        <view v-if="wsOptions.length" class="att-sheet-label">在线状态</view>
        <view v-if="wsOptions.length" class="att-opt-grid">
          <view v-for="o in wsOptions" :key="o" class="att-opt" :class="{ active: f.wsFilter.includes(o) }" @click="toggleIn(f.wsFilter, o)">{{ o }}</view>
        </view>

        <view v-if="delivOptions.length" class="att-sheet-label">配送中单量</view>
        <view v-if="delivOptions.length" class="att-opt-grid">
          <view v-for="o in delivOptions" :key="o" class="att-opt" :class="{ active: f.delivFilter.includes(o) }" @click="toggleIn(f.delivFilter, o)">{{ o }}</view>
        </view>
      </scroll-view>
      <view class="att-sheet-actions">
        <view class="att-inline-btn ghost" @click="reset">重置筛选</view>
        <view class="att-inline-btn" @click="$emit('close')">完成</view>
      </view>
    </view>
  </view>
</template>

<script setup>
import { computed } from 'vue';
import { storeToRefs } from 'pinia';
import { useAttendanceStore } from '../../stores/attendance.js';
import AttStationSelect from './AttStationSelect.vue';
import { buildRealtimeModel, workStatusInfo } from '@shared/attend-period/derive.js';

defineProps({ open: { type: Boolean, default: false } });
defineEmits(['close']);
const store = useAttendanceStore();
const { stationRowsFiltered, riderRowsFiltered, riderPeriods, date, nowTick } = storeToRefs(store);
const f = computed(() => store.realtimeFilters);

const statusOptions = [
  { label: '全部', value: 'all' },
  { label: '已达标', value: 'achieved' },
  { label: '可达标', value: 'projected' },
  { label: '不可达标', value: 'bad' },
];
const schedOptions = [
  { label: '全部', value: '' },
  { label: '排班', value: 'yes' },
  { label: '未排班', value: 'no' },
];
const detailRows = computed(() => buildRealtimeModel({
  stationRows: stationRowsFiltered.value,
  riderRows: riderRowsFiltered.value,
  periods: riderPeriods.value,
  date: date.value,
  nowMs: nowTick.value,
}).riderDetailRows);
const wsOptions = computed(() => [...new Set(detailRows.value.map((r) => {
  const t = workStatusInfo(r.workStatus).text;
  return t === '-' ? '未映射' : t;
}))]);
const delivOptions = computed(() => [...new Set(detailRows.value.map((r) => Number(r.deliveryOrder) || 0))].sort((a, b) => a - b));

function toggleIn(arr, value) {
  const i = arr.indexOf(value);
  if (i >= 0) arr.splice(i, 1); else arr.push(value);
}
function reset() { store.resetViewFilters('realtime'); }
</script>
