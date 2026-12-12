<template>
  <div class="dv-station-wrap" style="height: 100%; min-height: 0; overflow: auto">
    <div v-for="(t, i) in stationRateTables" :key="i" class="dv-rate-block">
      <section class="dv-rate-panel">
        <header class="dv-rate-header" @click="rateFolded[i] = !rateFolded[i]">
          <span class="dv-rate-title">{{ t.title }}</span>
          <el-icon class="dv-rate-fold" :class="{ 'is-folded': rateFolded[i] }"><ArrowDown /></el-icon>
        </header>
        <div v-show="!rateFolded[i]" class="dv-rate-table">
          <el-table v-loading="loading" :data="t.rows" stripe class="dv-table" :row-class-name="stationRowClass" :span-method="stationSpanMethod" empty-text="暂无站点数据">
            <el-table-column prop="team_id" label="站点ID" min-width="64" show-overflow-tooltip />
            <el-table-column prop="team_name" label="站点名称" min-width="108" show-overflow-tooltip />
            <el-table-column :label="t.scoreMode ? '得分' : '全天'" min-width="88" align="center">
              <template #default="{ row }">
                <div class="dv-cell">
                  <template v-if="t.scoreMode">
                    <span class="dv-cell-rate">{{ row._isTotal ? '' : (row.full.score == null ? '—' : row.full.score) }}</span>
                    <span v-if="row.full.hit !== null" class="dv-cell-sub">达标 {{ row.full.hit }} / {{ row.full.total }}</span>
                  </template>
                  <template v-else>
                    <span class="dv-cell-rate" :class="rateClass(row.full.rate)">
                      {{ row.full.rate == null ? '—' : (row.full.rate + '%') }}
                    </span>
                    <span class="dv-cell-sub">
                      <span class="dv-cell-label">{{ t.numLabel }}</span> {{ row.full.num }} / <span class="dv-cell-label">{{ t.denLabel }}</span> {{ row.full.den }}
                    </span>
                  </template>
                </div>
              </template>
            </el-table-column>
            <el-table-column v-for="p in t.periods" :key="p.time_code" :label="p.time_name" min-width="76" align="center">
              <template #default="{ row }">
                <div class="dv-cell">
                  <span class="dv-cell-rate" :class="rateClass(rateCell(row, p.time_code).rate)">
                    {{ rateCell(row, p.time_code).rate == null ? '—' : (rateCell(row, p.time_code).rate + '%') }}
                  </span>
                  <span class="dv-cell-sub">
                    <span class="dv-cell-label">{{ t.numLabel }}</span> {{ rateCell(row, p.time_code).num }} / <span class="dv-cell-label">{{ t.denLabel }}</span> {{ rateCell(row, p.time_code).den }}
                  </span>
                </div>
              </template>
            </el-table-column>
          </el-table>
        </div>
      </section>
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
