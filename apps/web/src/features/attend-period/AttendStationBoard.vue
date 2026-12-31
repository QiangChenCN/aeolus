<template>
  <div class="sb">
    <header class="sb-bar">
      <div class="sb-bar-left">
        <h2 class="sb-title">站点达成率报表</h2>
        <span class="sb-legend num">
          <i class="sb-lg-dot is-ok" />≥100%
          <i class="sb-lg-dot is-warn" />≥80%
          <i class="sb-lg-dot is-bad" />&lt;80%
        </span>
      </div>
      <button type="button" class="sb-link" @click="toggleAllFold">{{ allFolded ? '展开全部' : '收起全部' }}</button>
    </header>

    <div class="sb-scroll">
      <section v-for="(t, i) in stationRateTables" :key="i" class="sb-card">
        <header class="sb-card-hd" role="button" tabindex="0" :aria-expanded="!rateFolded[i]" @click="rateFolded[i] = !rateFolded[i]" @keydown.enter.prevent="rateFolded[i] = !rateFolded[i]" @keydown.space.prevent="rateFolded[i] = !rateFolded[i]">
          <div class="sb-card-title">
            <span class="sb-card-dot" :class="{ 'is-score': t.scoreMode }" aria-hidden="true" />
            <span>{{ t.title }}</span>
            <span class="sb-card-tag num">{{ t.scoreMode ? '加权得分' : `${t.numLabel}/${t.denLabel}` }}</span>
          </div>
          <el-icon class="sb-fold" :class="{ 'is-folded': rateFolded[i] }"><ArrowDown /></el-icon>
        </header>
        <div v-show="!rateFolded[i]" class="sb-card-body">
          <el-table
            v-loading="loading" :data="t.rows" class="sb-table"
            :row-class-name="stationRowClass" :span-method="stationSpanMethod"
            empty-text="暂无站点数据"
          >
            <el-table-column prop="team_id" label="站点ID" min-width="96" show-overflow-tooltip />
            <el-table-column prop="team_name" label="站点名称" min-width="176" show-overflow-tooltip />
            <el-table-column :label="t.scoreMode ? '得分' : '全天'" min-width="96" align="center">
              <template #default="{ row }">
                <div class="dv-cell">
                  <template v-if="t.scoreMode">
                    <span class="dv-cell-rate sb-score">{{ row._isTotal ? '' : (row.full.score == null ? '—' : row.full.score) }}</span>
                    <span v-if="row.full.hit !== null" class="dv-cell-sub num">达标 {{ row.full.hit }} / {{ row.full.total }}</span>
                  </template>
                  <template v-else>
                    <span class="dv-cell-rate num" :class="rateClass(row.full.rate)">
                      {{ row.full.rate == null ? '—' : (row.full.rate + '%') }}
                    </span>
                    <span class="dv-cell-sub sb-sub num" :title="`${t.numLabel} ${row.full.num} / ${t.denLabel} ${row.full.den}`">
                      {{ row.full.num }}/{{ row.full.den }}
                    </span>
                  </template>
                </div>
              </template>
            </el-table-column>
            <el-table-column v-for="p in t.periods" :key="p.time_code" :label="p.time_name" min-width="84" align="center">
              <template #default="{ row }">
                <div class="dv-cell">
                  <span class="dv-cell-rate num" :class="rateClass(rateCell(row, p.time_code).rate)">
                    {{ rateCell(row, p.time_code).rate == null ? '—' : (rateCell(row, p.time_code).rate + '%') }}
                  </span>
                  <span class="dv-cell-sub sb-sub num" :title="`${t.numLabel} ${rateCell(row, p.time_code).num} / ${t.denLabel} ${rateCell(row, p.time_code).den}`">
                    {{ rateCell(row, p.time_code).num }}/{{ rateCell(row, p.time_code).den }}
                  </span>
                </div>
              </template>
            </el-table-column>
          </el-table>
        </div>
      </section>
      <div v-if="!stationRateTables.length" class="sb-empty">暂无站点数据</div>
    </div>
  </div>
</template>

<script setup>
import { computed } from 'vue';
import { storeToRefs } from 'pinia';
import { useAttendPeriodStore } from './store.js';
import { rateClass } from './helpers.js';
import { buildStationRateTables } from '@shared/attend-period/derive.js';

const store = useAttendPeriodStore();
const { stationRowsFiltered, stationPeriods, rateFolded, loading } = storeToRefs(store);

/* 四张率值表口径统一在 @shared/attend-period/derive.js 实现，移动端复用同一函数。 */
const stationRateTables = computed(() =>
  buildStationRateTables(stationRowsFiltered.value, stationPeriods.value));

const allFolded = computed(() => stationRateTables.value.length > 0
  && stationRateTables.value.every((_, i) => !!rateFolded.value[i]));
function toggleAllFold() {
  const next = !allFolded.value;
  stationRateTables.value.forEach((_, i) => { rateFolded.value[i] = next; });
}

function rateCell(row, tc) {
  return (row.cells && row.cells[String(tc)]) || { rate: null, num: '—', den: '—' };
}
function stationRowClass({ row }) { return row._isTotal ? 'dv-total-row' : ''; }
function stationSpanMethod({ row, columnIndex }) {
  if (!row._isTotal) return;
  if (columnIndex === 0) return { colspan: 2, rowspan: 1 };
  if (columnIndex === 1) return { colspan: 0, rowspan: 0 };
}
</script>

<style src="./attend-period.css" scoped></style>
<style scoped>
.sb { height: 100%; min-height: 0; display: flex; flex-direction: column; gap: var(--sp-12); }
.sb-bar { flex: none; display: flex; align-items: center; justify-content: space-between; gap: var(--sp-12); flex-wrap: wrap; padding: var(--sp-10) var(--sp-16); border: var(--bw) solid var(--el-border-color-lighter); border-radius: 12px; background: var(--el-bg-color); box-shadow: 0 1px 2px rgba(16, 24, 40, .04); }
.sb-bar-left { display: flex; align-items: center; gap: var(--sp-16); flex-wrap: wrap; min-width: 0; }
.sb-title { margin: 0; font-size: var(--el-font-size-medium); font-weight: var(--fw-semibold); color: var(--el-text-color-primary); }
.sb-legend { display: inline-flex; align-items: center; gap: var(--sp-6); font-size: 11px; color: var(--el-text-color-secondary); }
.sb-lg-dot { width: 7px; height: 7px; border-radius: 50%; display: inline-block; margin-left: var(--sp-6); }
.sb-lg-dot:first-child { margin-left: 0; }
.sb-lg-dot.is-ok { background: var(--ok, #2e7d32); }
.sb-lg-dot.is-warn { background: var(--warn, #ed6c02); }
.sb-lg-dot.is-bad { background: var(--danger, #d32f2f); }
.sb-link { flex: none; padding: 0 var(--sp-4); border: none; background: none; color: var(--el-color-primary); font-size: var(--el-font-size-extra-small); cursor: pointer; }
.sb-link:hover { opacity: .8; }
.sb-scroll { flex: 1; min-height: 0; overflow-y: auto; display: flex; flex-direction: column; gap: var(--sp-12); padding-right: var(--sp-2); }
.sb-card { flex: none; border: var(--bw) solid var(--el-border-color-lighter); border-radius: var(--r-modal); background: var(--el-bg-color); box-shadow: 0 1px 2px rgba(16, 24, 40, .04); overflow: hidden; }
.sb-card-hd { display: flex; align-items: center; justify-content: space-between; gap: var(--sp-12); padding: var(--sp-12) var(--sp-16); cursor: pointer; user-select: none; border-bottom: var(--bw) solid var(--el-border-color-lighter); transition: background var(--dur-fast); }
.sb-card-hd:hover { background: var(--el-fill-color-lighter); }
.sb-card-hd:focus-visible { outline: none; box-shadow: inset 0 0 0 2px var(--c-brand); }
.sb-card-title { display: flex; align-items: center; gap: var(--sp-8); flex-wrap: wrap; min-width: 0; font-size: var(--el-font-size-medium); font-weight: var(--fw-semibold); color: var(--el-text-color-primary); }
.sb-card-dot { width: 6px; height: 16px; border-radius: var(--r-pill); background: var(--c-brand); flex: none; }
.sb-card-dot.is-score { background: var(--el-color-success); }
.sb-card-tag { padding: 2px var(--sp-8); border-radius: var(--r-pill); background: var(--el-fill-color-light); color: var(--el-text-color-secondary); font-size: 11px; font-weight: var(--fw-medium); }
.sb-fold { color: var(--el-text-color-secondary); font-size: 14px; transition: transform var(--dur-base); }
.sb-fold.is-folded { transform: rotate(-90deg); }
.sb-card-body { padding: var(--sp-8) var(--sp-12) var(--sp-12); }
.sb-table {
  --el-table-header-bg-color: var(--el-fill-color-blank);
  --el-table-header-text-color: var(--el-text-color-regular);
  --el-table-row-hover-bg-color: var(--el-fill-color-light);
  --el-table-border-color: var(--el-border-color-lighter);
  font-size: var(--el-font-size-extra-small);
}
.sb-table :deep(.el-table__cell) { padding: 4px 0; }
.sb-table :deep(.cell) { padding-left: var(--sp-8); padding-right: var(--sp-8); }
.sb-table :deep(.el-table__header th.el-table__cell) { font-weight: var(--fw-semibold); }
.sb-table :deep(.dv-total-row > td.el-table__cell) { font-weight: var(--fw-bold); background: var(--el-fill-color-lighter); }
.sb-table :deep(.dv-total-row > td.el-table__cell:first-child .cell) { text-align: center; }
.sb-table :deep(.dv-cell) { gap: 2px; }
.sb-table :deep(.dv-cell-rate) { font-size: 14px; line-height: 1.25; }
.sb-table :deep(.dv-cell-rate.is-none), .sb-table :deep(.dv-cell-sub) { color: var(--el-text-color-placeholder); }
.sb-sub { font-size: 11px; white-space: nowrap; }
.sb-score { color: var(--el-color-success); }
.sb-empty { padding: var(--sp-40) 0; text-align: center; color: var(--el-text-color-secondary); font-size: var(--el-font-size-extra-small); }
@media (max-width: 680px) {
  .sb-bar { padding: var(--sp-10) var(--sp-12); }
  .sb-legend { width: 100%; }
  .sb-card-hd { padding: var(--sp-10) var(--sp-12); }
}
</style>
