<template>
  <div class="dv-pre-wrap">
    <div class="dv-pre-bar">
      <div class="range-picker">
        <el-date-picker
          v-model="preDates" type="daterange" value-format="YYYY-MM-DD"
          start-placeholder="开始日期" end-placeholder="结束日期" :clearable="false"
        />
      </div>
      <span class="sp" />
      <el-button :disabled="preLoading" @click="store.loadPre(true)">
        <el-icon v-if="preLoading" class="is-loading"><Loading /></el-icon>
        <el-icon v-else><Refresh /></el-icon> {{ preLoaded ? '重新加载' : '加载预排班' }}
      </el-button>
    </div>
    <el-alert v-if="preError" type="error" :closable="false" show-icon class="dv-hint">{{ preError }}</el-alert>
    <div v-loading="preLoading" class="dv-pre-days">
      <div v-for="day in preDayTables" :key="day.date" class="dv-pre-day">
        <div class="dv-pre-day-title">{{ day.date }}</div>
        <el-table :data="day.rows" stripe border class="dv-table dv-pre-table" :row-class-name="stationRowClass">
          <el-table-column prop="team_name" label="站点" min-width="140" fixed show-overflow-tooltip />
          <el-table-column label="全天" min-width="108" align="center">
            <template #default="{ row }">
              <div class="dv-cell">
                <span class="dv-cell-rate" :class="rateClass(preCell(row, '全天').rate)">
                  {{ preCell(row, '全天').rate == null ? '—' : (preCell(row, '全天').rate + '%') }}
                </span>
                <span class="dv-cell-sub">排{{ preCell(row, '全天').scheduled }} / 应{{ preCell(row, '全天').required }}</span>
              </div>
            </template>
          </el-table-column>
          <el-table-column v-for="p in prePeriods" :key="p" :label="p" min-width="108" align="center">
            <template #default="{ row }">
              <div class="dv-cell">
                <span class="dv-cell-rate" :class="rateClass(preCell(row, p).rate)">
                  {{ preCell(row, p).rate == null ? '—' : (preCell(row, p).rate + '%') }}
                </span>
                <span class="dv-cell-sub">排{{ preCell(row, p).scheduled }} / 应{{ preCell(row, p).required }}</span>
              </div>
            </template>
          </el-table-column>
        </el-table>
      </div>
      <el-empty v-if="!preDayTables.length && !preLoading" description="暂无预排班数据，点「加载预排班」拉取" />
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
const { preDates, preRaw, preLoading, preLoaded, preError, teamSel } = storeToRefs(store);

const prePeriods = computed(() => (preRaw.value?.periods || []).filter((p) => p !== '全天' && p !== '休息'));
const preDayTables = computed(() => buildPreDayTables(preRaw.value, store.filterTeamIds));
function preCell(row, period) { return row.cells?.[period] || { rate: null, scheduled: '—', required: '—' }; }
function stationRowClass({ row }) { return row._isTotal ? 'dv-total-row' : ''; }

/* 进入预排班且尚未加载时自动拉取；日期范围/站点/考勤数据变化后失效并重新拉取 */
onMounted(() => { store.loadPre(); });
watch(preDates, () => { store.invalidatePre(); store.loadPre(true); }, { deep: true });
watch(teamSel, () => { store.invalidatePre(); if (preLoaded.value) store.loadPre(true); });
watch(() => store.resp, () => { store.invalidatePre(); store.loadPre(true); });
</script>

<style src="./attend-period.css" scoped></style>
