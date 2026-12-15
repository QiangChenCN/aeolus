<template>
  <div class="dv-rider-wrap">
    <div class="dv-filter">
      <el-input v-model="rbKeyword" clearable placeholder="搜索骑手姓名 / ID" class="rb-search" />
      <el-select v-model="rbFilterTeam" multiple clearable collapse-tags collapse-tags-tooltip :max-collapse-tags="1" class="dv-filter-sel" placeholder="站点">
        <template #header>
          <div class="dv-sel-all">
            <div class="el-select-dropdown__item" @click="rbFilterTeam = toggleSelectAll(rbFilterTeam, rbAllTeams)">
              {{ isAllSelected(rbFilterTeam, rbAllTeams) ? '反选' : '全选' }}
            </div>
          </div>
        </template>
        <el-option v-for="t in teamOptions" :key="t.id" :label="t.name" :value="String(t.id)" />
      </el-select>
    </div>
    <div class="dv-matrix-wrap">
        <el-table v-loading="loading" :data="riderRowsSorted" stripe border class="dv-table" height="100%" empty-text="暂无骑手数据">
          <el-table-column prop="rider_id" label="骑手ID" min-width="90" align="center" fixed show-overflow-tooltip />
          <el-table-column prop="rider_name" label="骑手" min-width="90" fixed>
            <template #header>
              <span class="sort-h" @click="toggleSort('rider_name')">
                骑手<i v-if="sortField === 'rider_name'" class="sort-ic">{{ sortOrder === 'asc' ? '▲' : '▼' }}</i>
              </span>
            </template>
          </el-table-column>
          <el-table-column prop="team_name" label="站点" min-width="150" fixed class-name="dv-col-nowrap">
            <template #header>
              <span class="sort-h" @click="toggleSort('team_name')">
                站点<i v-if="sortField === 'team_name'" class="sort-ic">{{ sortOrder === 'asc' ? '▲' : '▼' }}</i>
              </span>
            </template>
          </el-table-column>
          <el-table-column label="全天" min-width="110" align="center">
            <template #header>
              <span class="sort-h" @click="toggleSort('full')">
                全天<i v-if="sortField === 'full'" class="sort-ic">{{ sortOrder === 'asc' ? '▲' : '▼' }}</i>
              </span>
            </template>
            <template #default="{ row }">
              <div class="dv-cell">
                <span class="dv-cell-badge" :class="achClass(row.full_day_achieved)">
                  {{ row.full_day_achieved == null ? '—' : (row.full_day_achieved ? '达标' : '未达标') }}
                </span>
                <span class="dv-cell-sub">单{{ row.full_day_orders ?? '—' }} · 时{{ row.full_day_online_h ?? '—' }}h</span>
              </div>
            </template>
          </el-table-column>
          <el-table-column v-for="p in riderPeriods" :key="p.time_code" :label="p.time_name" min-width="90" align="center">
            <template #header>
              <span class="sort-h" @click="toggleSort(String(p.time_code))">
                {{ p.time_name }}<i v-if="sortField === String(p.time_code)" class="sort-ic">{{ sortOrder === 'asc' ? '▲' : '▼' }}</i>
              </span>
            </template>
            <template #default="{ row }">
              <div class="dv-cell">
                <span class="dv-cell-badge" :class="achClass(riderCell(row, p.time_code).achieved)">
                  {{ riderCellBadge(row, p.time_code) }}
                </span>
                <span class="dv-cell-sub" v-if="riderCell(row, p.time_code).scheduled">
                  单{{ riderCell(row, p.time_code).orders ?? 0 }} · 时{{ fmtH(riderCell(row, p.time_code).online_sec) }}h
                </span>
                <span class="dv-cell-sub" v-else>未排班</span>
              </div>
            </template>
          </el-table-column>
        </el-table>
    </div>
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
function fmtH(sec) {
  if (sec == null) return '—';
  return Math.round((sec / 3600) * 10) / 10;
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
</script>

<style src="./attend-period.css" scoped></style>
