<template>
  <view v-if="open" class="att-sheet-mask" @click="$emit('close')">
    <view class="att-sheet" @click.stop>
      <view class="att-sheet-head"><text>筛选</text><text class="att-sheet-done" @click="apply">完成</text></view>
      <scroll-view class="att-sheet-body" scroll-y>
        <view class="att-sheet-label">站点（可多选）</view>
        <view class="att-opt-grid">
          <view class="att-opt" :class="{ active: !store.teamSelTouched }" @click="chooseAll">全部站点</view>
          <view class="att-opt" @click="store.toggleAllTeams()">{{ store.isAllTeamSelected ? '反选' : '全选' }}</view>
          <view v-for="t in store.teamOptions" :key="t.id" class="att-opt" :class="{ active: isTeamOn(t.id) }" @click="toggleTeam(t.id)">{{ t.name }}</view>
        </view>

        <view class="att-sheet-label">日期</view>
        <view class="att-opt-grid">
          <view v-for="d in datePresets" :key="d.key" class="att-opt" :class="{ active: customDate === d.value }" @click="customDate = d.value">{{ d.label }}</view>
        </view>
        <view style="height: 8px" />
        <input class="att-date-input" v-model="customDate" placeholder="自定义 YYYY-MM-DD" />

        <view class="att-sheet-label">骑手达成状态</view>
        <view class="att-opt-grid">
          <view v-for="o in statusOptions" :key="o.value" class="att-opt" :class="{ active: store.statusFilter === o.value }" @click="store.statusFilter = o.value">{{ o.label }}</view>
        </view>

        <view class="att-sheet-label">排班</view>
        <view class="att-opt-grid">
          <view v-for="o in schedOptions" :key="o.value" class="att-opt" :class="{ active: store.schedFilter === o.value }" @click="store.schedFilter = o.value">{{ o.label }}</view>
        </view>

        <view v-if="wsOptions.length" class="att-sheet-label">在线状态</view>
        <view v-if="wsOptions.length" class="att-opt-grid">
          <view v-for="o in wsOptions" :key="o" class="att-opt" :class="{ active: store.wsFilter.includes(o) }" @click="toggleIn(store.wsFilter, o)">{{ o }}</view>
        </view>

        <view v-if="delivOptions.length" class="att-sheet-label">配送中单量</view>
        <view v-if="delivOptions.length" class="att-opt-grid">
          <view v-for="o in delivOptions" :key="o" class="att-opt" :class="{ active: store.delivFilter.includes(o) }" @click="toggleIn(store.delivFilter, o)">{{ o }}</view>
        </view>

        <view class="att-sheet-label">时段看板 · 时段</view>
        <view class="att-opt-grid">
          <view v-for="p in periodOptions" :key="p.code" class="att-opt" :class="{ active: store.periodFilter.includes(p.code) }" @click="toggleIn(store.periodFilter, p.code)">{{ p.name }}</view>
        </view>

        <view class="att-sheet-label">时段看板 · 达标状态</view>
        <view class="att-opt-grid">
          <view v-for="a in achOptions" :key="a" class="att-opt" :class="{ active: store.achFilter.includes(a) }" @click="toggleIn(store.achFilter, a)">{{ a }}</view>
        </view>
      </scroll-view>
      <view class="att-sheet-actions">
        <view class="att-inline-btn ghost" @click="reset">重置筛选</view>
        <view class="att-inline-btn" @click="apply">完成</view>
      </view>
    </view>
  </view>
</template>

<script setup>
import { computed, ref, watch } from 'vue';
import { storeToRefs } from 'pinia';
import { useAttendanceStore } from '../../stores/attendance.js';
import { buildRealtimeModel, shiftYmd, workStatusInfo } from '@shared/attend-period/derive.js';

const props = defineProps({ open: { type: Boolean, default: false } });
const emit = defineEmits(['close']);
const store = useAttendanceStore();
const { stationRowsFiltered, riderRowsFiltered, riderPeriods, tpRows, date, nowTick } = storeToRefs(store);

const datePresets = computed(() => [
  { key: 'today', label: '今天', value: shiftYmd(0) },
  { key: 'y1', label: '昨天', value: shiftYmd(-1) },
  { key: 'y2', label: '前天', value: shiftYmd(-2) },
]);
const customDate = ref(date.value);
watch(() => props.open, (v) => { if (v) customDate.value = date.value; });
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
const achOptions = ['不达标', '不可达标', '可达标', '达标', '未开始'];
const periodOptions = computed(() => tpRows.value.filter((p) => String(p.time_code) !== '9999')
  .map((p) => ({ code: String(p.time_code), name: p.time_name })));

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

function isTeamOn(id) {
  return store.teamSelTouched ? store.teamSel.map(String).includes(String(id)) : true;
}
function toggleTeam(id) {
  const all = store.allTeamIds;
  const cur = store.teamSelTouched ? store.teamSel.map(String) : [...all];
  const hit = cur.includes(String(id));
  store.teamSel = hit ? cur.filter((x) => x !== String(id)) : [...cur, String(id)];
  store.markTeamTouched();
}
function chooseAll() {
  store.teamSelTouched = false;
  store.teamSel = [];
}
function toggleIn(arr, value) {
  const i = arr.indexOf(value);
  if (i >= 0) arr.splice(i, 1); else arr.push(value);
}
function reset() {
  store.teamSelTouched = false;
  store.teamSel = [];
  store.statusFilter = 'all';
  store.schedFilter = '';
  store.wsFilter = [];
  store.delivFilter = [];
  store.periodFilter = [];
  store.achFilter = [];
  store.keyword = '';
  customDate.value = shiftYmd(0);
}
function apply() {
  if (/^\d{4}-\d{2}-\d{2}$/.test(customDate.value)) store.setDate(customDate.value);
  emit('close');
}
</script>
