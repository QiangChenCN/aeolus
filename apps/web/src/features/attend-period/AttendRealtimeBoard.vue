<template>
  <div class="rt">
    <div v-if="selected" class="rt-body">
      <div class="rt-left">
      <section v-if="leftView === 'online'" class="rt-panel rt-online-panel">
        <header class="rt-panel-hd">
          <div>
            <div class="rt-panel-title">实时在线</div>
            <div class="rt-panel-sub">
              {{ selected.time_name }} · {{ selected.start_time }} — {{ selected.end_time }}<span v-if="selected.run === 'running'" class="rt-remain">剩余 {{ remainText(selected) }}</span>
            </div>
          </div>
          <el-segmented v-model="leftView" :options="leftViewOptions" size="small" class="rt-left-seg" />
        </header>

        <div v-if="onlineStats" class="rt-donut-row">
          <div class="rt-donut" :style="onlineDonutStyle">
            <div class="rt-donut-inner">
              <div class="rt-donut-num">{{ onlineStats.rate == null ? '—' : onlineStats.rate }}<span class="rt-donut-pct">%</span></div>
              <div class="rt-donut-unit">在线率</div>
            </div>
          </div>
          <div class="rt-donut-side">
            <div class="rt-kv"><span>排班人数</span><b>{{ onlineStats.sched }}</b></div>
            <div class="rt-kv"><span>在线人数</span><b>{{ onlineStats.online }}</b></div>
            <div class="rt-kv is-bad"><span>未在线</span><b>{{ onlineStats.notOnline }}</b></div>
          </div>
        </div>
        <div v-if="onlineStats" class="rt-online-detail">
          未在线构成：小休 {{ onlineStats.rest }} 人 · 下班 {{ onlineStats.offline }} 人
          <span v-if="onlineStats.offlineDeliv" class="rt-online-tag">其中背单下班 {{ onlineStats.offlineDeliv }} 人</span>
        </div>

        <div class="rt-station-list">
          <div v-for="s in stationOnlineCards" :key="s.team_id" class="rt-station-row">
            <div class="rt-station-top">
              <span class="rt-station-name" :title="s.team_name">{{ s.team_name }}</span>
              <span class="rt-station-rate" :class="s.tone">
                {{ s.rate == null ? '—' : s.rate + '%' }}
              </span>
            </div>
            <div class="rt-station-bar"><i :class="s.tone" :style="{ width: barWidth(s.rate) }" /></div>
            <div class="rt-station-foot">
              排班 {{ s.sched }} · 在线 {{ s.online }} · 未在线 {{ s.notOnline }}（小休 {{ s.rest }}人 · 下班 {{ s.offline }}<span v-if="s.restDeliv"> · 背单小休 {{ s.restDeliv }}</span><span v-if="s.offlineDeliv"> · 背单下班 {{ s.offlineDeliv }}</span>）
            </div>
          </div>
          <div v-if="!stationOnlineCards.length" class="rt-empty">暂无站点在线数据</div>
        </div>
      </section>

      <section v-if="leftView === 'achievement'" class="rt-panel rt-station-panel">
        <header class="rt-panel-hd">
          <div>
            <div class="rt-panel-title">预估达成</div>
            <div class="rt-panel-sub">
              {{ selected.time_name }} · {{ selected.start_time }} — {{ selected.end_time }}<span v-if="selected.run === 'running'" class="rt-remain">剩余 {{ remainText(selected) }}</span>
            </div>
          </div>
          <el-segmented v-model="leftView" :options="leftViewOptions" size="small" class="rt-left-seg" />
        </header>

        <div class="rt-donut-row">
          <div class="rt-donut" :style="donutStyle">
            <div class="rt-donut-inner">
              <div class="rt-donut-num">{{ overview.rateShown == null ? '—' : overview.rateShown }}<span class="rt-donut-pct">%</span></div>
              <div class="rt-donut-unit">{{ selected.run === 'running' ? '预计排班有效' : '排班有效' }}</div>
            </div>
          </div>
          <div class="rt-donut-side">
            <div class="rt-kv"><span>目标人数</span><b>{{ overview.target == null ? '—' : overview.target }}</b></div>
            <div class="rt-kv"><span>排班人数</span><b>{{ overview.scheduled == null ? '—' : overview.scheduled }}</b></div>
            <div class="rt-kv is-brand"><span>已达标 + 预估可达</span><b>{{ overview.achievedN + overview.projectedN }}</b></div>
          </div>
        </div>

        <div class="rt-breakdown">
          <div class="rt-brk is-done">
            <span class="rt-brk-dot" /><span>已达标</span><b>{{ overview.achievedN }}</b>
          </div>
          <div class="rt-brk is-project">
            <span class="rt-brk-dot" /><span>预估可达标</span><b>{{ overview.projectedN }}</b>
          </div>
          <div class="rt-brk is-bad">
            <span class="rt-brk-dot" /><span>不可达标</span><b>{{ overview.badN }}</b>
          </div>
        </div>

        <div class="rt-station-list">
          <div v-for="s in stationCards" :key="s.team_id" class="rt-station-row">
            <div class="rt-station-top">
              <span class="rt-station-name" :title="s.team_name">{{ s.team_name }}</span>
              <span class="rt-station-rate" :class="{ 'is-est': selected.run === 'running' }">
                {{ s.rateShown == null ? '—' : s.rateShown + '%' }}
              </span>
            </div>
            <div class="rt-station-bar"><i :style="{ width: barWidth(s.rateShown) }" /></div>
            <div class="rt-station-foot">
              排班 {{ s.scheduled == null ? '—' : s.scheduled }} · 达标 {{ s.achievedN }} · 预估达标 {{ s.projectedN }} · 不可达标 {{ s.badN }}
            </div>
          </div>
          <div v-if="!stationCards.length" class="rt-empty">暂无站点数据</div>
        </div>
      </section>
      </div>

      <section class="rt-panel rt-riders">
        <header class="rt-panel-hd rt-riders-hd">
          <div class="rt-panel-title">骑手达成明细</div>
          <div class="rt-tools">
            <el-input v-model="keyword" clearable placeholder="搜索骑手姓名 / ID" size="small" class="rt-search" />
            <el-select v-model="schedFilter" clearable placeholder="排班" size="small" class="rt-sched-sel">
              <el-option label="排班" value="yes" />
              <el-option label="未排班" value="no" />
            </el-select>
            <el-select v-model="wsFilter" multiple collapse-tags collapse-tags-tooltip :max-collapse-tags="1"
                       clearable placeholder="在线状态" size="small" class="rt-ws-sel">
              <el-option v-for="opt in wsOptions" :key="opt" :label="opt" :value="opt" />
            </el-select>
            <el-select v-model="delivFilter" multiple collapse-tags collapse-tags-tooltip :max-collapse-tags="1"
                       clearable placeholder="配送中单量" size="small" class="rt-deliv-sel" @change="onDelivChange">
              <el-option label="全选" :value="SELECT_ALL" />
              <el-option v-for="v in delivOptions" :key="v" :label="String(v)" :value="v" />
            </el-select>
            <el-select v-model="statusFilter" clearable placeholder="达标状态" size="small" class="rt-status-sel">
              <el-option label="已达标" value="achieved" />
              <el-option label="可达标" value="projected" />
              <el-option label="不可达标" value="bad" />
            </el-select>
          </div>
        </header>

        <div class="rt-table">
          <el-table
            :data="pagedRiders" stripe size="small" class="rt-el-table" height="100%"
            empty-text="该筛选条件下暂无骑手" :default-sort="{ prop: 'orders', order: orderSort || undefined }"
            @sort-change="onOrderSortChange"
          >
            <el-table-column prop="rider_id" label="骑手ID" min-width="90" align="center" fixed show-overflow-tooltip />
            <el-table-column prop="rider_name" label="骑手" min-width="120" fixed>
              <template #default="{ row }">
                <span class="rt-rider">
                  <span class="rt-rider-top">
                    <b>{{ row.rider_name || '—' }}</b>
                    <span class="rt-sched-tag" :class="row.scheduled ? 'is-yes' : 'is-no'">
                      {{ row.scheduled ? '排班' : '未排班' }}
                    </span>
                  </span>
                </span>
              </template>
            </el-table-column>
            <el-table-column prop="team_name" label="站点" min-width="150" class-name="rt-col-nowrap" />
            <el-table-column label="在线状态" min-width="110" align="center">
              <template #default="{ row }">
                <span class="rt-ws" :class="workStatusInfo(row).cls">{{ workStatusInfo(row).text }}</span>
              </template>
            </el-table-column>
            <el-table-column prop="deliveryOrder" label="配送中单量" min-width="110" align="center">
              <template #default="{ row }">
                <span :class="{ 'rt-deliv': row.deliveryOrder > 0 }">{{ row.deliveryOrder }}</span>
              </template>
            </el-table-column>
            <el-table-column prop="orders" label="完成单量" min-width="150" align="center" sortable="custom">
              <template #default="{ row }">
                <span class="rt-orders" :class="{ 'is-short': row.ordersShort }" title="已达标需单量与时长同时达标；预估仅按时长">
                  {{ row.orders == null ? '—' : row.orders }}<em> / {{ row.orderTarget ? row.orderTarget : '免考核' }}</em>
                </span>
              </template>
            </el-table-column>
            <el-table-column label="有效在线时长" min-width="280" align="center">
              <template #default="{ row }">
                <span class="rt-prog-txt" :class="{ 'is-short': !!gapText(row) }" :title="gapText(row)">
                  {{ row.doneSec == null ? '—' : fmtH(row.doneSec) }}<em> / {{ row.reqSec ? fmtH(row.reqSec) : '免考核' }}</em>
                </span>
              </template>
            </el-table-column>
            <el-table-column label="达成状态" min-width="130" align="center">
              <template #default="{ row }">
                <span class="rt-status" :class="row.status.tone">{{ row.status.text }}</span>
              </template>
            </el-table-column>
          </el-table>
        </div>

        <div class="rt-pager">
          <el-pagination
            v-model:current-page="page" v-model:page-size="pageSize"
            :page-sizes="[25, 50, 100]" :total="filteredRiders.length"
            layout="total, sizes, prev, pager, next" background size="small"
            @size-change="page = 1"
          />
        </div>
      </section>
    </div>

    <div v-else class="rt-empty-board">
      <el-empty :description="emptyDescription" />
    </div>
  </div>
</template>

<script setup>
import { computed, onBeforeUnmount, onMounted, ref, watch } from 'vue';
import { storeToRefs } from 'pinia';
import { useAttendPeriodStore } from './store.js';
import {
  fmtDurSec as fmtH, workStatusInfo as sharedWorkStatusInfo,
  timing as sharedTiming, remainText as sharedRemainText,
  buildRealtimeModel, buildRiderDetailRows,
} from '@shared/attend-period/derive.js';

const store = useAttendPeriodStore();
const {
  riderRowsFiltered: riderRows, stationRowsFiltered: stationRows, riderPeriods: periods, date, needRefresh,
  keyword, statusFilter, schedFilter, wsFilter, delivFilter,
  page, pageSize, orderSort,
} = storeToRefs(store);

/* 左侧分段控制器：实时在线 / 预估达成 二选一展示 */
const leftView = ref('online');
const leftViewOptions = [
  { label: '实时在线', value: 'online' },
  { label: '预估达成', value: 'achievement' },
];

/* 北京时间时钟：每 30 秒跳一次，让进行中时段的剩余时长持续更新 */
const nowTick = ref(Date.now());
let timer = null;
onMounted(() => { timer = setInterval(() => { nowTick.value = Date.now(); }, 30000); });
onBeforeUnmount(() => { if (timer) clearInterval(timer); });

const emptyDescription = computed(() => needRefresh.value
  ? '当前暂无缓存数据，请点「刷新」拉取实时数据'
  : '暂无可展示的时段达成数据');

/* 口径实现统一在 @shared/attend-period/derive.js，这里只保留组件层适配。 */
function workStatusInfo(row) { return sharedWorkStatusInfo(row.workStatus); }
function remainText(p) { return sharedRemainText(p.remain); }
function gapText(r) {
  if (r.reqSec <= 0 || r.doneSec == null) return '';
  const gap = Math.ceil(r.reqSec - r.doneSec);
  if (gap <= 0) return '';
  return `距时长达标还差 ${fmtH(gap)}`;
}

/* 所有派生指标统一走共享实现，移动端复用同一函数 */
const model = computed(() => buildRealtimeModel({
  stationRows: stationRows.value,
  riderRows: riderRows.value,
  periods: periods.value,
  date: date.value,
  nowMs: nowTick.value,
}));
const periodCards = computed(() => model.value.periodCards);
const selected = computed(() => model.value.selected);
const overview = computed(() => model.value.overview);
const stationCards = computed(() => model.value.stationCards);
const stationOnlineCards = computed(() => model.value.stationOnlineCards);
const onlineStats = computed(() => model.value.onlineStats);
function barWidth(rate) { return Math.max(0, Math.min(100, Number(rate) || 0)) + '%'; }

const donutStyle = computed(() => {
  const v = Math.max(0, Math.min(100, Number(overview.value.rate) || 0));
  return { background: `conic-gradient(var(--c-brand) 0 ${v}%, var(--c-brand-soft) ${v}% 100%)` };
});
const onlineDonutStyle = computed(() => {
  const v = Math.max(0, Math.min(100, Number(onlineStats.value?.rate) || 0));
  return { background: `conic-gradient(var(--c-brand) 0 ${v}%, var(--c-brand-soft) ${v}% 100%)` };
});

/* 骑手明细行：按选中时段展开，附时长进度（实线=已达成，虚线=剩余可争取）。
   筛选态放在 Pinia store，切 tab 后仍保留。 */
/* 筛选项取自当前骑手明细实际出现的在线状态，按固定优先级排序 */
const WS_ORDER = ['上班', '小休', '申请小休', '下班', '申请下班', '未映射'];
const wsOptions = computed(() => {
  const keys = new Set();
  for (const r of allRiderRows.value) {
    const text = workStatusInfo(r).text;
    keys.add(text === '-' ? '未映射' : text);
  }
  return WS_ORDER.filter(k => keys.has(k)).concat([...keys].filter(k => !WS_ORDER.includes(k)).sort());
});
/* 完成单量排序：'' 默认按达成状态 | 'asc' 升序 | 'desc' 降序（由 el-table sort-change 驱动，对全量数据排序） */
function onOrderSortChange({ prop, order }) {
  orderSort.value = prop === 'orders' ? (order === 'ascending' ? 'asc' : order === 'descending' ? 'desc' : '') : '';
  page.value = 1;
}

const allRiderRows = computed(() => {
  const s = selected.value;
  if (!s) return [];
  const info = sharedTiming(s, { nowMs: nowTick.value, date: date.value });
  return buildRiderDetailRows(riderRows.value, s, info, orderSort.value);
});

/* 配送中单量筛选：选项去重自当前时段骑手明细的「配送中单量」列，数值升序。
   「全选」是下拉里的普通选项：未全选时点它全选，已全选时点它清空（反选），占位值不参与过滤。 */
const SELECT_ALL = '__ALL__';
const delivOptions = computed(() =>
  [...new Set((allRiderRows.value || []).map(r => r.deliveryOrder))].sort((a, b) => a - b)
);
function onDelivChange(sel) {
  const arr = Array.isArray(sel) ? sel : [];
  if (!arr.includes(SELECT_ALL)) {
    delivFilter.value = arr.filter(v => v !== SELECT_ALL);
    return;
  }
  const real = arr.filter(v => v !== SELECT_ALL);
  const isAll = delivOptions.value.length > 0 && delivOptions.value.every(v => real.includes(v));
  delivFilter.value = isAll ? [] : delivOptions.value.slice();
}

const filteredRiders = computed(() => {
  const kw = keyword.value.trim().toLowerCase();
  const toneOf = { achieved: 'done', projected: 'project', bad: 'bad' };
  const wsOptions = wsFilter.value || [];
  const delivSel = delivFilter.value || [];
  return allRiderRows.value.filter(r => {
    if (statusFilter.value && r.status.tone !== toneOf[statusFilter.value]) {
      return false;
    }
    if (schedFilter.value && (r.scheduled ? 'yes' : 'no') !== schedFilter.value) {
      return false;
    }
    if (wsOptions.length) {
      const info = workStatusInfo(r);
      const key = info.text === '-' ? '未映射' : info.text;
      if (!wsOptions.includes(key)) return false;
    }
    if (delivSel.length && !delivSel.includes(r.deliveryOrder)) return false;
    if (!kw) return true;
    return [r.rider_name, r.rider_id]
      .some(v => String(v || '').toLowerCase().includes(kw));
  });
});
const pagedRiders = computed(() => {
  const start = (page.value - 1) * pageSize.value;
  return filteredRiders.value.slice(start, start + pageSize.value);
});
watch([keyword, statusFilter, schedFilter, wsFilter, delivFilter], () => { page.value = 1; });
</script>

<style scoped>
.rt { height: 100%; min-height: 0; display: flex; flex-direction: column; gap: var(--sp-16); overflow: hidden; }

/* ── 主体两栏 ── */
.rt-body { flex: 1; min-height: 0; display: grid; grid-template-columns: minmax(300px, 360px) minmax(0, 1fr); gap: var(--sp-16); }
.rt-left { min-height: 0; display: flex; flex-direction: column; gap: var(--sp-16); }
.rt-left-seg { flex: none; }
.rt-online-panel { flex: 1; min-height: 0; }
.rt-station-panel { flex: 1; min-height: 0; }
.rt-panel { min-height: 0; display: flex; flex-direction: column; border: var(--bw) solid var(--el-border-color-lighter); border-radius: var(--r-modal); background: var(--el-bg-color); overflow: hidden; }
.rt-panel-hd { flex: none; display: flex; align-items: flex-start; justify-content: space-between; gap: var(--sp-12); padding: var(--sp-16) var(--sp-18) var(--sp-12); border-bottom: var(--bw) solid var(--el-border-color-lighter); }
.rt-panel-title { font-size: var(--el-font-size-large); font-weight: var(--fw-bold); color: var(--el-text-color-primary); }
.rt-panel-sub { font-size: var(--el-font-size-extra-small); color: var(--el-text-color-secondary); margin-top: var(--sp-4); font-variant-numeric: tabular-nums; }
.rt-remain { display: block; margin-top: var(--sp-2); }

/* 概览：甜甜圈 + 状态分布 */
.rt-donut-row { display: flex; align-items: center; gap: var(--sp-20); padding: var(--sp-12) var(--sp-18) var(--sp-8); }
.rt-donut { flex: none; width: 132px; height: 132px; border-radius: 50%; display: grid; place-items: center; box-shadow: 0 6px 18px color-mix(in srgb, var(--c-brand) 14%, transparent); }
.rt-donut-inner { width: 100px; height: 100px; border-radius: 50%; background: var(--el-bg-color); display: flex; flex-direction: column; align-items: center; justify-content: center; }
.rt-donut-num { font-size: 32px; font-weight: var(--fw-bold); color: var(--c-brand); line-height: 1.1; font-variant-numeric: tabular-nums; }
.rt-donut-pct { font-size: 18px; margin-left: 2px; }
.rt-donut-unit { font-size: 11px; color: var(--el-text-color-secondary); margin-top: var(--sp-2); }
.rt-donut-side { flex: 1; min-width: 0; display: flex; flex-direction: column; gap: var(--sp-10); }
.rt-kv { display: flex; align-items: baseline; justify-content: space-between; gap: var(--sp-8); font-size: var(--el-font-size-extra-small); color: var(--el-text-color-secondary); }
.rt-kv b { font-size: var(--el-font-size-large); color: var(--el-text-color-primary); font-variant-numeric: tabular-nums; }
.rt-kv.is-brand b { color: var(--c-brand); }
.rt-kv.is-bad b { color: var(--el-color-danger); }
/* 未在线构成明细（位于在线甜甜圈行下方） */
.rt-online-detail { font-size: 11px; color: var(--el-text-color-secondary); margin: 0 var(--sp-18) var(--sp-8); line-height: var(--lh-relaxed); text-align: center; }
.rt-online-tag { display: inline-block; margin-left: var(--sp-6); padding: 1px var(--sp-8); border-radius: var(--r-pill); color: var(--el-color-danger); background: var(--el-color-danger-light-9); }
/* 低在线率着色（与达成列表共通行布局，仅在线行带这两个类） */
.rt-station-rate.is-warn { color: var(--el-color-warning); }
.rt-station-rate.is-bad { color: #FF0000; }
.rt-station-bar i.is-warn { background: var(--el-color-warning); }
.rt-station-bar i.is-bad { background: #FF0000; }

.rt-breakdown { display: grid; grid-template-columns: 1fr 1fr; gap: var(--sp-8); padding: 0 var(--sp-18) var(--sp-12); }
.rt-brk { display: flex; align-items: center; gap: var(--sp-6); padding: var(--sp-8) var(--sp-10); border-radius: var(--el-border-radius-base); background: var(--el-fill-color-lighter); font-size: var(--el-font-size-extra-small); color: var(--el-text-color-regular); }
.rt-brk b { margin-left: auto; font-size: var(--el-font-size-medium); color: var(--el-text-color-primary); font-variant-numeric: tabular-nums; }
.rt-brk-dot { width: 8px; height: 8px; border-radius: 50%; flex: none; }
.rt-brk.is-done .rt-brk-dot { background: var(--c-brand); }
.rt-brk.is-project .rt-brk-dot { background: var(--c-brand-soft); border: var(--bw) solid var(--c-brand); }
.rt-brk.is-bad .rt-brk-dot { background: var(--el-color-danger); }

/* 站点达成情况 */
.rt-station-list { flex: 1; min-height: 0; overflow-y: auto; padding: var(--sp-12) var(--sp-18); display: flex; flex-direction: column; gap: var(--sp-14); }
.rt-station-row { flex: none; }
.rt-station-top { display: flex; align-items: baseline; justify-content: space-between; gap: var(--sp-8); }
.rt-station-name { font-size: var(--el-font-size-extra-small); color: var(--el-text-color-primary); overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.rt-station-rate { font-size: var(--el-font-size-medium); font-weight: var(--fw-bold); color: var(--c-brand); font-variant-numeric: tabular-nums; white-space: nowrap; }
.rt-station-bar { height: 6px; border-radius: var(--r-pill); background: var(--c-brand-soft); overflow: hidden; margin-top: var(--sp-6); }
.rt-station-bar i { display: block; height: 100%; border-radius: var(--r-pill); background: var(--c-brand); transition: width var(--dur-slow); }
.rt-station-foot { font-size: 11px; color: var(--el-text-color-secondary); margin-top: var(--sp-6); font-variant-numeric: tabular-nums; }

/* 骑手明细表 */
.rt-riders-hd { align-items: center; }
.rt-tools { display: flex; align-items: center; gap: var(--sp-8); flex-wrap: wrap; justify-content: flex-end; }
.rt-search { width: 130px; }
.rt-ws-sel { width: 130px; }
.rt-deliv-sel { width: 130px; }
.rt-sched-sel { width: 100px; }
.rt-status-sel { width: 100px; }
.rt-table { flex: 1; min-height: 0; display: flex; flex-direction: column; }
/* 表头 9 阶主题色浅底 + 主题色文字 */
.rt-el-table {
  --el-table-header-bg-color: var(--c-brand-soft);
  --el-table-header-text-color: var(--c-brand);
  --el-table-row-hover-bg-color: var(--c-brand-soft);
  font-size: var(--el-font-size-extra-small);
}
.rt-el-table :deep(.el-table__cell) { padding: var(--sp-6) 0; }
.rt-el-table :deep(.rt-col-nowrap .cell) { white-space: nowrap; overflow: visible; text-overflow: clip; }
.rt-el-table :deep(.cell) { padding-left: var(--sp-12); padding-right: var(--sp-12); }
/* 排序图标默认透明但保留占位，避免点击排序时列宽抖动；仅激活态显示箭头 */
.rt-el-table :deep(.caret-wrapper) { visibility: hidden; }
.rt-el-table :deep(.ascending .caret-wrapper),
.rt-el-table :deep(.descending .caret-wrapper) { visibility: visible; }
.rt-rider { display: flex; flex-direction: column; line-height: 1.35; min-width: 0; }
.rt-rider-top { display: flex; align-items: center; gap: var(--sp-6); min-width: 0; }
.rt-rider b { color: var(--el-text-color-primary); font-size: var(--el-font-size-small); overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.rt-sched-tag { flex: none; padding: 1px var(--sp-6); border-radius: var(--r-pill); font-size: 11px; white-space: nowrap; }
.rt-sched-tag.is-yes { color: var(--c-brand); background: var(--c-brand-soft); }
.rt-sched-tag.is-no { color: var(--el-text-color-secondary); background: var(--el-fill-color-light); }
.rt-team { color: var(--el-text-color-regular); overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
/* 在线状态徽标 / 配送中单量 */
.rt-ws { display: inline-block; padding: 2px var(--sp-8); border-radius: var(--r-pill); font-size: 11px; font-weight: var(--fw-semibold); white-space: nowrap; }
.rt-ws.is-online { color: var(--el-color-success); background: var(--el-color-success-light-9); }
.rt-ws.is-rest { color: var(--el-color-warning); background: var(--el-color-warning-light-9); }
.rt-ws.is-leave { color: var(--el-color-primary-light-3); background: var(--c-brand-soft); }
.rt-ws.is-offline { color: var(--el-color-danger); background: var(--el-color-danger-light-9); }
.rt-ws.is-mute { color: var(--el-text-color-secondary); background: var(--el-fill-color-light); }
.rt-deliv { color: var(--c-brand); font-weight: var(--fw-semibold); font-variant-numeric: tabular-nums; }
.rt-orders { font-variant-numeric: tabular-nums; color: var(--el-text-color-primary); white-space: nowrap; }
/* 要求值（单量 / 时长）统一置灰弱化，与已达成实绩区分 */
.rt-orders em, .rt-prog-txt em { font-style: normal; color: var(--el-text-color-placeholder); }
.rt-prog-txt { color: var(--el-text-color-regular); font-variant-numeric: tabular-nums; }
/* 单量 / 时长未达成 → 完成值统一正红；要求值 em 有自己的灰色规则，不受父级影响 */
.rt-orders.is-short, .rt-prog-txt.is-short { color: #FF0000; }
.rt-status { justify-self: start; padding: 3px var(--sp-10); border-radius: var(--r-pill); font-size: 11px; font-weight: var(--fw-semibold); white-space: nowrap; }
.rt-status.is-done { color: #fff; background: var(--c-brand); }
.rt-status.is-project { color: var(--c-brand-dark); background: var(--c-brand-soft); border: var(--bw) dashed var(--c-brand); }
.rt-status.is-bad { color: var(--el-color-danger); background: var(--el-color-danger-light-9); }
.rt-status.is-mute { color: var(--el-text-color-secondary); background: var(--el-fill-color-light); }
.rt-pager { flex: none; display: flex; justify-content: flex-end; padding: var(--sp-10) var(--sp-18); border-top: var(--bw) solid var(--el-border-color-lighter); }
.rt-empty, .rt-empty-board { padding: var(--sp-40) 0; text-align: center; color: var(--el-text-color-secondary); font-size: var(--el-font-size-extra-small); }
.rt-empty-board { flex: 1; display: grid; place-items: center; }
</style>
