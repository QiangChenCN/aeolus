<template>
  <div class="rb">
    <header class="rb-ctx">
      <div class="rb-ctx-left">
        <h2 class="rb-title">骑手出勤矩阵</h2>
        <span class="rb-stat num">共 {{ riderRowsSorted.length }} 人 · 全天达标 {{ fullAchievedCount }} 人</span>
      </div>
      <div class="rb-tools">
        <el-input v-model="rbKeyword" clearable placeholder="搜索骑手姓名 / ID" size="small" class="rb-search">
          <template #prefix><el-icon><Search /></el-icon></template>
        </el-input>
        <el-select v-model="rbFilterTeam" multiple clearable collapse-tags collapse-tags-tooltip :max-collapse-tags="1" size="small" class="rb-sel" placeholder="站点">
          <template #header>
            <div class="dv-sel-all">
              <div class="el-select-dropdown__item" @click="rbFilterTeam = toggleSelectAll(rbFilterTeam, rbAllTeams)">
                {{ isAllSelected(rbFilterTeam, rbAllTeams) ? '反选' : '全选' }}
              </div>
            </div>
          </template>
          <el-option v-for="t in teamOptions" :key="t.id" :label="t.name" :value="String(t.id)" />
        </el-select>
        <button v-if="hasFilter" type="button" class="rb-reset" @click="resetFilters">重置</button>
      </div>
    </header>

    <section class="rb-panel">
      <el-table v-loading="loading" :data="riderRowsSorted" stripe class="rb-table" height="100%" empty-text="暂无骑手数据">
        <el-table-column prop="rider_id" label="骑手ID" min-width="96" align="center" fixed show-overflow-tooltip />
        <el-table-column prop="rider_name" label="骑手" min-width="100" fixed>
          <template #header>
            <span class="rb-sort-h" :class="{ 'is-active': sortField === 'rider_name' }" @click="toggleSort('rider_name')">
              骑手<i v-if="sortField === 'rider_name'" class="rb-sort-ic">{{ sortOrder === 'asc' ? '▲' : '▼' }}</i>
            </span>
          </template>
        </el-table-column>
        <el-table-column prop="team_name" label="站点" min-width="150" fixed class-name="dv-col-nowrap">
          <template #header>
            <span class="rb-sort-h" :class="{ 'is-active': sortField === 'team_name' }" @click="toggleSort('team_name')">
              站点<i v-if="sortField === 'team_name'" class="rb-sort-ic">{{ sortOrder === 'asc' ? '▲' : '▼' }}</i>
            </span>
          </template>
        </el-table-column>
        <el-table-column label="全天" min-width="116" align="center">
          <template #header>
            <span class="rb-sort-h" :class="{ 'is-active': sortField === 'full' }" @click="toggleSort('full')">
              全天<i v-if="sortField === 'full'" class="rb-sort-ic">{{ sortOrder === 'asc' ? '▲' : '▼' }}</i>
            </span>
          </template>
          <template #default="{ row }">
            <div class="rb-cell">
              <span class="dv-cell-badge num" :class="achClass(row.full_day_achieved)">
                {{ row.full_day_achieved == null ? '—' : (row.full_day_achieved ? '达标' : '未达标') }}
              </span>
              <span class="rb-cell-sub num" :title="`单 ${row.full_day_orders ?? '—'} · 时 ${row.full_day_online_h ?? '—'}h`">
                单{{ row.full_day_orders ?? '—' }} · 时{{ fmtHours(row.full_day_online_h) }}h
              </span>
            </div>
          </template>
        </el-table-column>
        <el-table-column v-for="p in riderPeriods" :key="p.time_code" :label="p.time_name" min-width="96" align="center">
          <template #header>
            <span class="rb-sort-h" :class="{ 'is-active': sortField === String(p.time_code) }" @click="toggleSort(String(p.time_code))">
              {{ p.time_name }}<i v-if="sortField === String(p.time_code)" class="rb-sort-ic">{{ sortOrder === 'asc' ? '▲' : '▼' }}</i>
            </span>
          </template>
          <template #default="{ row }">
            <div class="rb-cell">
              <span class="dv-cell-badge num" :class="achClass(riderCell(row, p.time_code).achieved)">
                {{ riderCellBadge(row, p.time_code) }}
              </span>
              <span v-if="riderCell(row, p.time_code).scheduled" class="rb-cell-sub num"
                    :title="`单 ${riderCell(row, p.time_code).orders ?? 0} · 时 ${fmtH(riderCell(row, p.time_code).online_sec)}h`">
                单{{ riderCell(row, p.time_code).orders ?? 0 }} · 时{{ fmtH(riderCell(row, p.time_code).online_sec) }}h
              </span>
              <span v-else class="rb-cell-sub is-mute">未排班</span>
            </div>
          </template>
        </el-table-column>
      </el-table>
    </section>
  </div>
</template>

<script setup>
import { computed } from 'vue';
import { storeToRefs } from 'pinia';
import { useAttendPeriodStore } from './store.js';
import { achClass } from './helpers.js';
import { sortRiderRows } from '@shared/attend-period/derive.js';

const store = useAttendPeriodStore();
const { riderRowsFiltered, riderPeriods, teamOptions, rbFilterTeam, rbKeyword, sortField, sortOrder, loading } = storeToRefs(store);

const rbAllTeams = computed(() => teamOptions.value.map(t => String(t.id)));
const hasFilter = computed(() => !!(rbKeyword.value || rbFilterTeam.value.length));
function resetFilters() { rbKeyword.value = ''; rbFilterTeam.value = []; }
function isAllSelected(arr, values) { return values.length > 0 && values.every(v => arr.includes(v)); }
function toggleSelectAll(arr, values) {
  return isAllSelected(arr, values) ? values.filter(v => !arr.includes(v)) : [...values];
}

function riderCell(row, tc) { return (row.cells && row.cells[String(tc)]) || {}; }
function riderCellBadge(row, tc) {
  const c = riderCell(row, tc);
  if (!c.scheduled) return '—';
  if (c.configured === false) return '未配置';
  if (c.achieved === true) return '达标';
  if (c.achieved === false) return '未达标';
  return '—';
}
function fmtHours(h) {
  if (h == null) return '—';
  return Math.round((Number(h) || 0) * 10) / 10;
}
function fmtH(sec) {
  if (sec == null) return '—';
  return fmtHours(sec / 3600);
}

function toggleSort(field) {
  if (sortField.value === field) sortOrder.value = sortOrder.value === 'asc' ? 'desc' : 'asc';
  else { sortField.value = field; sortOrder.value = 'asc'; }
}
const riderRowsSorted = computed(() => {
  const kw = rbKeyword.value.trim().toLowerCase();
  const rows = riderRowsFiltered.value.filter((r) => {
    if (rbFilterTeam.value.length && !rbFilterTeam.value.includes(String(r.team_id))) return false;
    if (!kw) return true;
    return [r.rider_name, r.rider_id].some(v => String(v || '').toLowerCase().includes(kw));
  });
  return sortRiderRows(rows, sortField.value, sortOrder.value);
});
const fullAchievedCount = computed(() => riderRowsSorted.value.filter((r) => r.full_day_achieved === true).length);
</script>

<style src="./attend-period.css" scoped></style>
<style scoped>
.rb { height: 100%; min-height: 0; display: flex; flex-direction: column; gap: var(--sp-12); }
.rb-ctx { flex: none; display: flex; align-items: center; justify-content: space-between; gap: var(--sp-12); flex-wrap: wrap; padding: var(--sp-10) var(--sp-16); border: var(--bw) solid var(--el-border-color-lighter); border-radius: 12px; background: var(--el-bg-color); box-shadow: 0 1px 2px rgba(16, 24, 40, .04); }
.rb-ctx-left { display: flex; align-items: center; gap: var(--sp-12); flex-wrap: wrap; min-width: 0; }
.rb-title { margin: 0; font-size: var(--el-font-size-medium); font-weight: var(--fw-semibold); color: var(--el-text-color-primary); }
.rb-stat { font-size: var(--el-font-size-extra-small); color: var(--el-text-color-secondary); font-variant-numeric: tabular-nums; }
.rb-tools { display: flex; align-items: center; gap: var(--sp-8); flex-wrap: wrap; justify-content: flex-end; }
.rb-search { width: 180px; }
.rb-sel { width: 160px; }
.rb-reset { flex: none; padding: 0 var(--sp-4); border: none; background: none; color: var(--el-color-primary); font-size: var(--el-font-size-extra-small); cursor: pointer; }
.rb-reset:hover { opacity: .8; }
.rb-panel { flex: 1; min-height: 0; border: var(--bw) solid var(--el-border-color-lighter); border-radius: var(--r-modal); background: var(--el-bg-color); box-shadow: 0 1px 2px rgba(16, 24, 40, .04); overflow: hidden; }
.rb-table {
  --el-table-header-bg-color: var(--el-fill-color-blank);
  --el-table-header-text-color: var(--el-text-color-regular);
  --el-table-row-hover-bg-color: var(--el-fill-color-light);
  --el-table-border-color: var(--el-border-color-lighter);
  font-size: var(--el-font-size-extra-small);
}
.rb-table :deep(.el-table__cell) { padding: 4px 0; }
.rb-table :deep(.cell) { padding-left: var(--sp-10); padding-right: var(--sp-10); }
.rb-table :deep(.el-table__header th.el-table__cell) { font-weight: var(--fw-semibold); }
.rb-sort-h { cursor: pointer; user-select: none; display: inline-flex; align-items: center; gap: var(--sp-2); white-space: nowrap; color: var(--el-text-color-regular); }
.rb-sort-h:hover, .rb-sort-h.is-active { color: var(--c-brand); }
.rb-sort-ic { font-style: normal; font-size: 10px; line-height: 1; }
.rb-cell { display: flex; flex-direction: column; align-items: center; gap: 2px; line-height: 1.25; }
.rb-cell .dv-cell-badge { display: inline-block; padding: 1px var(--sp-6); border-radius: var(--r-pill); font-size: 11px; font-weight: var(--fw-semibold); }
.rb-cell .dv-cell-badge.is-ok { color: #2e7d32; background: #e8f5e9; }
.rb-cell .dv-cell-badge.is-bad { color: #d32f2f; background: #fdecea; }
.rb-cell .dv-cell-badge.is-none { color: var(--el-text-color-placeholder); }
.rb-cell-sub { font-size: 11px; color: var(--el-text-color-secondary); white-space: nowrap; font-variant-numeric: tabular-nums; }
.rb-cell-sub.is-mute { color: var(--el-text-color-placeholder); }
@media (max-width: 680px) {
  .rb-ctx { padding: var(--sp-10) var(--sp-12); }
  .rb-tools { width: 100%; justify-content: flex-start; }
  .rb-search, .rb-sel { flex: 1 1 calc(50% - var(--sp-8)); width: auto; min-width: 0; }
}
</style>
