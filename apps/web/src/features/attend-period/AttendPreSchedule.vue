<template>
  <div class="pr">
    <header class="pr-ctx">
      <div class="pr-ctx-left">
        <h2 class="pr-title">预排班</h2>
        <span v-if="preDayTables.length" class="pr-stat num">共 {{ preDayTables.length }} 天</span>
      </div>
      <div class="pr-tools">
        <!-- 日期框沿用 Element Plus 默认宽度，不做定宽收敛 -->
        <div class="range-picker">
          <el-date-picker
            v-model="preDates" type="daterange" value-format="YYYY-MM-DD"
            start-placeholder="开始日期" end-placeholder="结束日期" :clearable="false"
          />
        </div>
        <el-button type="primary" :disabled="preLoading" @click="store.loadPre(true)">
          <el-icon v-if="preLoading" class="is-loading"><Loading /></el-icon>
          <el-icon v-else><Refresh /></el-icon>
          {{ preLoaded ? '重新加载' : '加载预排班' }}
        </el-button>
      </div>
    </header>

    <!-- 错误显式暴露并给重试入口；出错时不再叠加「暂无数据」空态误导 -->
    <el-alert v-if="preError" type="error" :closable="false" show-icon class="pr-alert" role="alert">
      <template #title>{{ preError }}</template>
      <template #default>
        <button type="button" class="pr-retry" :disabled="preLoading" @click="store.loadPre(true)">重试</button>
      </template>
    </el-alert>

    <div v-loading="preLoading" class="pr-days">
      <section v-for="day in preDayTables" :key="day.date" class="pr-day">
        <header class="pr-day-hd">
          <span class="pr-day-date num">{{ day.date }}</span>
          <span class="pr-day-stat num">{{ Math.max(0, day.rows.length - 1) }} 站 · 合计行置顶</span>
        </header>
        <el-table :data="day.rows" stripe class="pr-table" :row-class-name="stationRowClass" empty-text="暂无预排班数据">
          <el-table-column prop="team_name" label="站点" min-width="180" fixed show-overflow-tooltip />
          <el-table-column label="全天" min-width="116" align="center">
            <template #default="{ row }">
              <div class="dv-cell pr-cell">
                <span class="dv-cell-rate num" :class="rateClass(preCell(row, '全天').rate)">
                  {{ preCell(row, '全天').rate == null ? '—' : (preCell(row, '全天').rate + '%') }}
                </span>
                <span class="dv-cell-sub pr-sub num" :title="`排班 ${preCell(row, '全天').scheduled} / 应排 ${preCell(row, '全天').required}`">
                  排{{ preCell(row, '全天').scheduled }} / 应{{ preCell(row, '全天').required }}
                </span>
              </div>
            </template>
          </el-table-column>
          <el-table-column v-for="p in prePeriods" :key="p" :label="p" min-width="116" align="center">
            <template #default="{ row }">
              <div class="dv-cell pr-cell">
                <span class="dv-cell-rate num" :class="rateClass(preCell(row, p).rate)">
                  {{ preCell(row, p).rate == null ? '—' : (preCell(row, p).rate + '%') }}
                </span>
                <span class="dv-cell-sub pr-sub num" :title="`排班 ${preCell(row, p).scheduled} / 应排 ${preCell(row, p).required}`">
                  排{{ preCell(row, p).scheduled }} / 应{{ preCell(row, p).required }}
                </span>
              </div>
            </template>
          </el-table-column>
        </el-table>
      </section>
      <el-empty v-if="!preDayTables.length && !preLoading && !preError" description="暂无预排班数据，点「加载预排班」拉取" />
    </div>
  </div>
</template>

<script setup>
import { computed, onMounted, watch } from 'vue';
import { storeToRefs } from 'pinia';
import { useAttendPeriodStore } from './store.js';
import { rateClass } from './helpers.js';
import { buildPreDayTables } from '@shared/attend-period/derive.js';

const store = useAttendPeriodStore();
const { preDates, preRaw, preLoading, preLoaded, preError } = storeToRefs(store);

const prePeriods = computed(() => (preRaw.value?.periods || []).filter((p) => p !== '全天' && p !== '休息'));
const preDayTables = computed(() => buildPreDayTables(preRaw.value, store.filterTeamIds));
function preCell(row, period) { return row.cells?.[period] || { rate: null, scheduled: '—', required: '—' }; }
function stationRowClass({ row }) { return row._isTotal ? 'dv-total-row' : ''; }

/* 进入预排班且尚未加载时自动拉取；日期范围/考勤数据变化后失效并重新拉取 */
onMounted(() => { store.loadPre(); });
watch(preDates, () => { store.invalidatePre(); store.loadPre(true); }, { deep: true });
watch(() => store.resp, () => { store.invalidatePre(); store.loadPre(true); });
</script>

<style src="./attend-period.css" scoped></style>
<style scoped>
.pr { height: 100%; min-height: 0; display: flex; flex-direction: column; gap: var(--sp-12); }
.pr-ctx { flex: none; display: flex; align-items: center; justify-content: space-between; gap: var(--sp-12); flex-wrap: wrap; padding: var(--sp-10) var(--sp-16); border: var(--bw) solid var(--el-border-color-lighter); border-radius: 12px; background: var(--el-bg-color); box-shadow: 0 1px 2px rgba(16, 24, 40, .04); }
.pr-ctx-left { display: flex; align-items: center; gap: var(--sp-12); flex-wrap: wrap; min-width: 0; }
.pr-title { margin: 0; font-size: var(--el-font-size-medium); font-weight: var(--fw-semibold); color: var(--el-text-color-primary); }
.pr-stat { font-size: var(--el-font-size-extra-small); color: var(--el-text-color-secondary); }
.pr-tools { display: flex; align-items: center; gap: var(--sp-10); flex-wrap: wrap; }
.pr-alert { flex: none; }
.pr-retry { padding: 0 var(--sp-6); border: none; background: none; color: var(--el-color-primary); font-size: var(--el-font-size-extra-small); font-weight: var(--fw-medium); cursor: pointer; }
.pr-retry:hover { text-decoration: underline; }
.pr-days { flex: 1; min-height: 0; overflow-y: auto; display: flex; flex-direction: column; gap: var(--sp-12); padding-right: var(--sp-2); }
.pr-day { flex: none; border: var(--bw) solid var(--el-border-color-lighter); border-radius: var(--r-modal); background: var(--el-bg-color); box-shadow: 0 1px 2px rgba(16, 24, 40, .04); overflow: hidden; }
.pr-day-hd { display: flex; align-items: center; justify-content: space-between; gap: var(--sp-12); padding: var(--sp-10) var(--sp-16); border-bottom: var(--bw) solid var(--el-border-color-lighter); }
.pr-day-date { font-size: var(--el-font-size-medium); font-weight: var(--fw-semibold); color: var(--el-text-color-primary); font-variant-numeric: tabular-nums; }
.pr-day-stat { font-size: 11px; color: var(--el-text-color-placeholder); }
.pr-table {
  --el-table-header-bg-color: var(--el-fill-color-blank);
  --el-table-header-text-color: var(--el-text-color-regular);
  --el-table-row-hover-bg-color: var(--el-fill-color-light);
  --el-table-border-color: var(--el-border-color-lighter);
  font-size: var(--el-font-size-extra-small);
}
.pr-table :deep(.el-table__cell) { padding: 5px 0; }
.pr-table :deep(.cell) { padding-left: var(--sp-10); padding-right: var(--sp-10); }
.pr-table :deep(.el-table__header th.el-table__cell) { font-weight: var(--fw-semibold); }
.pr-table :deep(.dv-total-row > td.el-table__cell) { font-weight: var(--fw-bold); background: var(--el-fill-color-lighter); }
.pr-table :deep(.dv-total-row > td.el-table__cell:first-child .cell) { text-align: center; }
.pr-cell { gap: 2px; }
.pr-table :deep(.dv-cell-rate) { font-size: 15px; line-height: 1.25; }
.pr-table :deep(.dv-cell-rate.is-none), .pr-table :deep(.dv-cell-sub) { color: var(--el-text-color-placeholder); }
.pr-sub { font-size: 11px; white-space: nowrap; }
@media (max-width: 680px) {
  .pr-ctx { padding: var(--sp-10) var(--sp-12); }
  .pr-tools { width: 100%; }
}
</style>
