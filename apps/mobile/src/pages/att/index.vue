<template>
  <view class="m-screen">
    <AuthGate>
      <scroll-view
        class="m-scroll"
        scroll-y
        refresher-enabled
        :refresher-triggered="store.pulling"
        @refresherrefresh="onPullRefresh"
        :scroll-top="scrollTop"
        @scroll="onScroll"
        @scrolltolower="onScrollLower"
      >
        <view class="att-hero">
          <view class="att-hero-top">
            <view class="att-hero-titles">
              <view class="att-eyebrow">AEOLUS · ATTENDANCE</view>
              <view class="att-title">排班出勤</view>
            </view>
            <view class="att-hero-actions">
              <view class="att-icon-btn" aria-label="筛选" @click="store.filterOpen = true">
                <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9"><path d="M4 6h16M7 12h10M10 18h4" stroke-linecap="round" /></svg>
              </view>
              <view class="att-icon-btn" :class="{ 'att-spinning': store.loading }" aria-label="刷新" @click="store.refresh()">
                <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9"><path d="M20 11a8 8 0 1 0-2.3 6.1" stroke-linecap="round" /><path d="M20 4.5V11h-6.5" stroke-linecap="round" stroke-linejoin="round" /></svg>
              </view>
            </view>
          </view>
          <view class="att-status">
            <view class="att-live-dot" :class="statusDot" />
            <text>{{ statusText }}</text>
            <text class="att-status-sep">·</text>
            <text>{{ store.fetchedAt ? '更新 ' + fmtBJ(store.fetchedAt).slice(5, 19) : '尚未读取' }}</text>
            <text v-if="store.loading" class="att-eta">刷新中（约 30~120 秒）</text>
          </view>
          <view class="att-filter-pill" @click="store.filterOpen = true">
            <text>{{ store.filterSummary }}</text>
            <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2"><path d="m9 6 6 6-6 6" stroke-linecap="round" stroke-linejoin="round" /></svg>
          </view>
        </view>

        <view class="att-control">
          <view class="seg-tabs">
            <view v-for="v in views" :key="v.key" class="seg-tab" :class="{ active: store.view === v.key }" @click="setView(v.key)">{{ v.label }}</view>
          </view>
        </view>

        <view v-if="store.error" class="att-notice danger">{{ store.error }}</view>
        <view v-else-if="store.needRefresh" class="att-notice">暂无缓存数据，点右上角刷新拉取实时数据（约 30~120 秒）</view>
        <view v-else-if="store.dataNote" class="att-notice info">{{ store.dataNote }}</view>

        <AttRealtimeView v-if="store.view === 'realtime'" ref="realtimeRef" />
        <AttStationView v-else-if="store.view === 'station'" ref="stationRef" />
        <AttRiderView v-else-if="store.view === 'rider'" ref="riderRef" />
        <AttPeriodView v-else-if="store.view === 'period'" ref="periodRef" />
        <AttPreScheduleView v-else-if="store.view === 'pre'" ref="preRef" />

        <view class="att-page-foot">
          <text>口径与桌面版一致 · 数据来自风神考勤看板</text>
          <text class="att-desktop-link" @click="toDesktop">切换桌面版查看完整矩阵 ›</text>
        </view>
        <view class="att-bottom-space" />
      </scroll-view>
    </AuthGate>

    <AttFilterSheet :open="store.filterOpen" @close="store.filterOpen = false" />
    <AttFeedbackSheet :row="store.feedbackRow" @close="store.feedbackRow = null" />
    <AppTabBar current="att" />
    <wd-toast />
  </view>
</template>

<script setup>
import { computed, onMounted, onUnmounted, ref } from 'vue';
import { onLoad, onShow } from '@dcloudio/uni-app';
import { useToast } from 'wot-design-uni';
import { fmtBJ } from '@shared/attend-period/derive.js';
import { setManualView, targetPath } from '@shared/utils/view-mode.js';
import AuthGate from '../../components/AuthGate.vue';
import AppTabBar from '../../components/AppTabBar.vue';
import AttRealtimeView from '../../components/att/AttRealtimeView.vue';
import AttStationView from '../../components/att/AttStationView.vue';
import AttRiderView from '../../components/att/AttRiderView.vue';
import AttPeriodView from '../../components/att/AttPeriodView.vue';
import AttPreScheduleView from '../../components/att/AttPreScheduleView.vue';
import AttFilterSheet from '../../components/att/AttFilterSheet.vue';
import AttFeedbackSheet from '../../components/att/AttFeedbackSheet.vue';
import { useAttendanceStore } from '../../stores/attendance.js';
import { useTabStateStore } from '../../stores/tab-state.js';

const store = useAttendanceStore();
const tabState = useTabStateStore();
const toast = useToast();

const views = [
  { key: 'realtime', label: '实时看板' },
  { key: 'station', label: '站点看板' },
  { key: 'rider', label: '骑手看板' },
  { key: 'period', label: '时段看板' },
  { key: 'pre', label: '预排班' },
];
const components = {
  realtime: AttRealtimeView,
  station: AttStationView,
  rider: AttRiderView,
  period: AttPeriodView,
  pre: AttPreScheduleView,
};
const realtimeRef = ref(null);
const stationRef = ref(null);
const riderRef = ref(null);
const periodRef = ref(null);
const preRef = ref(null);
const viewRefs = { realtime: realtimeRef, station: stationRef, rider: riderRef, period: periodRef, pre: preRef };

const statusDot = computed(() => store.error ? 'error' : (store.isCache ? 'cache' : ''));
const statusText = computed(() => store.error ? '数据加载失败' : store.isCache ? '缓存数据' : '实时数据');

const scrollTop = ref(tabState.getScroll('att'));
function onScroll(e) { tabState.setScroll('att', e.detail.scrollTop); }
function onScrollLower() {
  const target = viewRefs[store.view]?.value;
  if (target && typeof target.loadMore === 'function') target.loadMore();
}
async function onPullRefresh() { await store.pullRefresh(); }
function setView(key) {
  if (store.view === key) return;
  store.view = key;
  tabState.setFilter('att-view', views.findIndex((v) => v.key === key));
  scrollTop.value = 0;
  tabState.setScroll('att', 0);
}

onLoad((options) => {
  if (options?.view && components[options.view]) {
    store.view = options.view;
  } else {
    const i = tabState.getFilter('att-view', 0);
    store.view = views[i]?.key || 'realtime';
  }
});
onShow(() => { scrollTop.value = tabState.getScroll('att'); });

let timer = null;
onMounted(() => {
  void store.ensureInit();
  timer = setInterval(() => store.tick(), 30000);
});
onUnmounted(() => { if (timer) clearInterval(timer); });

function toDesktop() {
  if (typeof document === 'undefined' || typeof window === 'undefined') {
    toast.show('请在浏览器中打开以切换桌面版');
    return;
  }
  setManualView('desktop');
  window.location.replace(targetPath('mobile', window.location.pathname, window.location.search));
}
</script>
