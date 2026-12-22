<template>
  <view v-if="open" class="att-sheet-mask" @click="$emit('close')">
    <view class="att-sheet" @click.stop>
      <view class="att-sheet-head"><text>筛选</text><text class="att-sheet-done" @click="$emit('close')">完成</text></view>
      <scroll-view class="att-sheet-body" scroll-y>
        <view class="att-sheet-label">站点（可多选）</view>
        <AttStationSelect view-key="rider" />

        <view class="att-sheet-label">排序</view>
        <view class="att-opt-grid">
          <view v-for="o in sortOptions" :key="o.value" class="att-opt" :class="{ active: f.sortField === o.value }" @click="f.sortField = o.value">{{ o.label }}</view>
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
import { useAttendanceStore } from '../../stores/attendance.js';
import AttStationSelect from './AttStationSelect.vue';

defineProps({ open: { type: Boolean, default: false } });
defineEmits(['close']);
const store = useAttendanceStore();
const f = computed(() => store.riderFilters);

const sortOptions = [
  { label: '默认排序', value: '' },
  { label: '按骑手', value: 'rider_name' },
  { label: '按站点', value: 'team_name' },
  { label: '按全天', value: 'full' },
];

function reset() { store.resetViewFilters('rider'); }
</script>
