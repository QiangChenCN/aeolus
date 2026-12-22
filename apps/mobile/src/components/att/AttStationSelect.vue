<template>
  <view class="att-station-select">
    <view class="att-select-trigger" @click="open = !open">
      <text>{{ label }}</text>
      <svg class="att-select-arrow" :class="{ open }" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2">
        <path d="m6 9 6 6 6-6" stroke-linecap="round" stroke-linejoin="round" />
      </svg>
    </view>
    <view v-if="open" class="att-select-panel">
      <view class="att-select-option" :class="{ active: allSelected }" @click="toggleAll">
        <text>全部站点</text>
        <text class="att-select-check">{{ allSelected ? '✓' : '' }}</text>
      </view>
      <view
        v-for="t in store.teamOptions"
        :key="t.id"
        class="att-select-option"
        :class="{ active: isTeamOn(t.id) }"
        @click="toggleTeam(t.id)"
      >
        <text>{{ t.name }}</text>
        <text class="att-select-check">{{ isTeamOn(t.id) ? '✓' : '' }}</text>
      </view>
    </view>
  </view>
</template>

<script setup>
import { computed, ref } from 'vue';
import { useAttendanceStore } from '../../stores/attendance.js';

const props = defineProps({
  viewKey: { type: String, required: true },
});
const store = useAttendanceStore();
if (!store.viewFilters[props.viewKey]) throw new Error(`未知筛选视图：${props.viewKey}`);

const open = ref(false);
const f = computed(() => store.viewFilters[props.viewKey]);
const allSelected = computed(() => !f.value.teamSelTouched
  || (store.allTeamIds.length > 0 && f.value.teamSel.length === store.allTeamIds.length));
const label = computed(() => {
  if (!f.value.teamSelTouched) return '全部站点';
  if (!f.value.teamSel.length) return '未选择站点';
  if (allSelected.value) return '全部站点';
  return `${f.value.teamSel.length} 个站点`;
});

function isTeamOn(id) {
  return f.value.teamSelTouched ? f.value.teamSel.map(String).includes(String(id)) : true;
}
function toggleAll() {
  f.value.teamSelTouched = allSelected.value;
  f.value.teamSel = [];
}
function toggleTeam(id) {
  const all = store.allTeamIds;
  const cur = f.value.teamSelTouched ? f.value.teamSel.map(String) : [...all];
  const hit = cur.includes(String(id));
  f.value.teamSel = hit ? cur.filter((x) => x !== String(id)) : [...cur, String(id)];
  f.value.teamSelTouched = true;
}
</script>
