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
import { toNum, pct, rateClass } from './helpers.js';

const store = useAttendPeriodStore();
const { stationRowsFiltered, stationPeriods, rateFolded, loading } = storeToRefs(store);

/* 四张率值表：行=站点、列=时段，单元格含率值/分子/分母；首行为合计行。
   ① 的「得分」列：时段有效达成率 ≥ 95%（无目标视为达成）记该时段达标，累加该时段系数；
   其余三张沿用后端 metrics['9999']。
   整列所有站点都无目标的时段不展示列，但得分计算仍包含它们。 */
const SCORE_PASS_RATE = 95;

const stationRateTables = computed(() => {
  const allPeriods = (stationPeriods.value || []).filter(p => !p.is_full_day);
  const periods = allPeriods.filter(p => {
    const tc = String(p.time_code);
    return (stationRowsFiltered.value || []).some(r => toNum(((r.metrics || {})[tc] || {}).target) > 0);
  });

  const cellOf = (m, numKey, denKey) => {
    const n = m[numKey], d = m[denKey];
    return { rate: pct(toNum(n), toNum(d)), num: n == null ? '—' : toNum(n), den: d == null ? '—' : toNum(d) };
  };
  const sumCell = (list) => {
    let n = 0, d = 0, has = false;
    for (const c of list) {
      if (!c || c.num === '—' || c.den === '—') continue;
      has = true; n += toNum(c.num); d += toNum(c.den);
    }
    return has ? { rate: pct(n, d), num: n, den: d } : { rate: null, num: '—', den: '—' };
  };
  const scoreFull = (cells) => {
    let score = 0, hit = 0, total = 0;
    for (const p of allPeriods) {
      const c = cells[String(p.time_code)];
      if (!c) continue;
      total++;
      // 无目标（分母为 0 / 缺失）视为达成；否则按有效达成率 ≥ 95% 判定
      const noTarget = toNum(c.den) <= 0;
      if (!noTarget && (c.rate == null || c.rate < SCORE_PASS_RATE)) continue;
      hit++;
      const raw = Number(p.coefficient);
      score += Number.isFinite(raw) ? Math.max(0, Math.min(10, raw)) : 1;
    }
    return { score: Math.round(score * 100) / 100, hit, total };
  };
  const build = (numKey, denKey, numLabel, denLabel, title, scoreMode = false) => {
    const dataRows = stationRowsFiltered.value.map(r => {
      const ms = r.metrics || {};
      const cells = {};
      for (const p of allPeriods) cells[String(p.time_code)] = cellOf(ms[String(p.time_code)] || {}, numKey, denKey);
      const full = scoreMode ? scoreFull(cells) : cellOf(ms['9999'] || {}, numKey, denKey);
      return { team_id: r.team_id, team_name: r.team_name, cells, full };
    });
    const totalCells = {};
    for (const p of allPeriods) totalCells[String(p.time_code)] = sumCell(dataRows.map(r => r.cells[String(p.time_code)]));
    const totalRow = {
      team_id: '合计', team_name: '', cells: totalCells,
      full: scoreMode
        ? { score: null, hit: null, total: null }
        : sumCell(dataRows.map(r => r.full)),
      _isTotal: true,
    };
    return { title, numLabel, denLabel, periods, scoreMode, rows: [totalRow, ...dataRows] };
  };
  return [
    build('achieved', 'target', '有效', '目标', '时段有效达成率（有效达成 / 目标）', true),
    build('achieved', 'scheduled', '有效', '排班', '时段排班有效出勤率（有效达成 / 排班）'),
    build('order', 'target', '有单', '目标', '时段出勤满足率（时段有单 / 目标）'),
    build('order', 'scheduled', '有单', '排班', '时段排班出勤率（时段有单 / 排班）'),
  ];
});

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
