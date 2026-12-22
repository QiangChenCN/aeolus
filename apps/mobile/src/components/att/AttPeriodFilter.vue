<template>
  <view v-if="open" class="att-sheet-mask" @click="$emit('close')">
    <view class="att-sheet" @click.stop>
      <view class="att-sheet-head"><text>筛选</text><text class="att-sheet-done" @click="$emit('close')">完成</text></view>
      <scroll-view class="att-sheet-body" scroll-y>
        <view class="att-sheet-label">站点（可多选）</view>
        <AttStationSelect view-key="period" />

        <view class="att-sheet-label">时段</view>
        <view class="att-opt-grid">
          <view v-for="p in periodOptions" :key="p.code" class="att-opt" :class="{ active: f.periodFilter.includes(p.code) }" @click="toggleIn(f.periodFilter, p.code)">{{ p.name }}</view>
        </view>

        <view class="att-sheet-label">达标状态</view>
        <view class="att-opt-grid">
          <view v-for="a in achOptions" :key="a" class="att-opt" :class="{ active: f.achFilter.includes(a) }" @click="toggleIn(f.achFilter, a)">{{ a }}</view>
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

defineProps({ open: { type: Boolean, default: false } });
defineEmits(['close']);
const store = useAttendanceStore();
const { tpRows } = storeToRefs(store);
const f = computed(() => store.periodFilters);

const achOptions = ['不达标', '不可达标', '可达标', '达标', '未开始'];
const periodOptions = computed(() => tpRows.value.filter((p) => String(p.time_code) !== '9999')
  .map((p) => ({ code: String(p.time_code), name: p.time_name })));

function toggleIn(arr, value) {
  const i = arr.indexOf(value);
  if (i >= 0) arr.splice(i, 1); else arr.push(value);
}
function reset() { store.resetViewFilters('period'); }
</script>
