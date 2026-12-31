<template>
  <div class="tp">
    <header class="tp-ctx">
      <div class="tp-ctx-left">
        <h2 class="tp-title">时段达成与反馈</h2>
        <span class="tp-stat num">共 {{ tpRiderRows.length }} 条 · 未反馈 {{ unfedCount }} 条</span>
      </div>
      <button type="button" class="tp-quick" :class="{ 'is-on': onlyUnfed }" @click="onlyUnfed = !onlyUnfed">
        仅看未反馈
      </button>
    </header>

    <div class="tp-filter">
      <el-select v-model="tpFilterPeriod" multiple clearable collapse-tags collapse-tags-tooltip :max-collapse-tags="1" size="small" class="tp-sel" placeholder="全部时段">
        <template #header>
          <div class="dv-sel-all">
            <div class="el-select-dropdown__item" @click="tpFilterPeriod = toggleSelectAll(tpFilterPeriod, tpAllPeriods)">
              {{ isAllSelected(tpFilterPeriod, tpAllPeriods) ? '反选' : '全选' }}
            </div>
          </div>
        </template>
        <el-option v-for="p in tpPeriodOptions" :key="p.code" :label="p.name" :value="p.code" />
      </el-select>
      <el-select v-model="tpFilterTeam" multiple clearable collapse-tags collapse-tags-tooltip :max-collapse-tags="1" size="small" class="tp-sel" placeholder="全部站点">
        <template #header>
          <div class="dv-sel-all">
            <div class="el-select-dropdown__item" @click="tpFilterTeam = toggleSelectAll(tpFilterTeam, tpAllTeams)">
              {{ isAllSelected(tpFilterTeam, tpAllTeams) ? '反选' : '全选' }}
            </div>
          </div>
        </template>
        <el-option v-for="t in teamOptions" :key="t.id" :label="t.name" :value="String(t.id)" />
      </el-select>
      <el-select v-model="tpFilterAch" multiple clearable collapse-tags collapse-tags-tooltip size="small" class="tp-sel tp-sel-ach" placeholder="全部达标状态">
        <template #header>
          <div class="dv-sel-all">
            <div class="el-select-dropdown__item" @click="tpFilterAch = toggleSelectAll(tpFilterAch, tpAchValues)">
              {{ isAllSelected(tpFilterAch, tpAchValues) ? '反选' : '全选' }}
            </div>
          </div>
        </template>
        <el-option label="达标" value="达标" />
        <el-option label="不达标" value="不达标" />
        <el-option label="可达标" value="可达标" />
        <el-option label="不可达标" value="不可达标" />
        <el-option label="未开始" value="未开始" />
      </el-select>
      <button v-if="hasFilter" type="button" class="tp-reset" @click="resetFilters">重置筛选</button>
    </div>

    <section class="tp-panel">
      <el-table v-loading="loading" :data="pagedTpRiderRows" class="tp-table" height="100%" empty-text="暂无时段数据">
        <el-table-column prop="time_name" label="时段" min-width="82" align="center" show-overflow-tooltip />
        <el-table-column prop="rider_id" label="骑手ID" min-width="98" align="center" show-overflow-tooltip />
        <el-table-column prop="rider_name" label="骑手" min-width="78" align="center" show-overflow-tooltip />
        <el-table-column prop="team_name" label="站点" min-width="120" class-name="tp-col-nowrap" />
        <el-table-column label="达标" min-width="86" align="center">
          <template #default="{ row }">
            <span class="tp-badge" :class="row.badgeClass">{{ row.achievedText }}</span>
          </template>
        </el-table-column>
        <el-table-column label="完成单量" min-width="96" align="center">
          <template #default="{ row }">
            <span class="tp-num" :class="{ 'is-miss': row.orderOk === false }">{{ row.orders }}</span><span class="tp-target">/{{ row.orderTarget }}</span>
          </template>
        </el-table-column>
        <!-- 反馈是时段看板的主操作，排在时长前，窄屏首屏即可触达 -->
        <el-table-column label="未达标原因反馈" min-width="186" align="center">
          <template #default="{ row }">
            <div v-if="!row.canFeedback" class="tp-fb-none">无需反馈</div>
            <div v-else class="tp-fb-cell">
              <div class="tp-fb-main">
                <span class="tp-fb-text" :class="{ 'is-none': !row.hasFeedback }" :title="row.feedbackText">{{ row.feedbackText }}</span>
                <el-button
                  v-perm="'feedback:write'"
                  link type="primary" size="small" class="tp-fb-btn"
                  @click="openFeedback(row)"
                >{{ row.hasFeedback ? '编辑' : '反馈' }}</el-button>
              </div>
              <div v-if="row.feedbackMeta" class="tp-fb-by" :title="row.feedbackMeta">{{ row.feedbackMeta }}</div>
            </div>
          </template>
        </el-table-column>
        <el-table-column label="有效在线时长" min-width="154" align="center">
          <template #default="{ row }">
            <span class="tp-num" :class="{ 'is-miss': row.onlineOk === false }">{{ row.onlineDur }}</span><span class="tp-target">/{{ row.onlineTarget }}</span>
          </template>
        </el-table-column>
      </el-table>
    </section>

    <div class="tp-pager">
      <el-pagination
        v-model:current-page="tpPage" v-model:page-size="tpPageSize"
        :page-sizes="[25, 50, 100]" :total="filteredTpRiderRows.length"
        layout="total, sizes, prev, pager, next, jumper" background size="small"
        @size-change="tpPage = 1"
      />
    </div>

    <el-dialog
      v-model="feedbackDialogVisible"
      :title="feedbackForm.row?.hasFeedback ? '编辑未达标原因反馈' : '填写未达标原因反馈'"
      width="520px"
      destroy-on-close
    >
      <div v-if="feedbackForm.row" class="tp-dialog-meta num">
        <div class="tp-dialog-who">{{ feedbackForm.row.team_name }} / {{ feedbackForm.row.rider_name }}（{{ feedbackForm.row.rider_id }}）</div>
        <div>{{ feedbackForm.row.time_name }} · 达标状态：{{ feedbackForm.row.achievedText }}</div>
        <div>完成单量 {{ feedbackForm.row.orders }}/{{ feedbackForm.row.orderTarget }}，有效在线 {{ feedbackForm.row.onlineDur }}/{{ feedbackForm.row.onlineTarget }}</div>
      </div>
      <el-form label-position="top">
        <el-form-item label="反馈内容">
          <el-input
            v-model="feedbackForm.remark"
            type="textarea" :rows="4" maxlength="500" show-word-limit
            placeholder="请填写未达标原因及处理说明"
          />
        </el-form-item>
      </el-form>
      <template #footer>
        <el-button @click="feedbackDialogVisible = false">取消</el-button>
        <el-button type="primary" :loading="feedbackSaving" v-perm="'feedback:write'" @click="saveFeedback">保存</el-button>
      </template>
    </el-dialog>
  </div>
</template>

<script setup>
import { computed, ref, watch } from 'vue';
import { storeToRefs } from 'pinia';
import { ElMessage } from 'element-plus';
import { useAttendPeriodStore } from './store.js';
import { buildPeriodRiderRows } from '@shared/attend-period/derive.js';

const store = useAttendPeriodStore();
const {
  tpRows, riderRowsFiltered: riderRows, riderPeriods, teamOptions, date, loading, feedbackMap,
  tpFilterPeriod, tpFilterTeam, tpFilterAch, tpPage, tpPageSize,
} = storeToRefs(store);

const onlyUnfed = ref(false);
const feedbackDialogVisible = ref(false);
const feedbackSaving = ref(false);
const feedbackForm = ref({ row: null, remark: '' });

function openFeedback(row) {
  feedbackForm.value = { row, remark: row.feedback || '' };
  feedbackDialogVisible.value = true;
}
async function saveFeedback() {
  const row = feedbackForm.value.row;
  const remark = String(feedbackForm.value.remark || '').trim();
  if (!row || !remark) { ElMessage.warning('请填写反馈内容'); return; }
  const orderShort = row.orderOk === false;
  const onlineShort = row.onlineOk === false;
  const failType = orderShort && onlineShort ? 'BOTH_SHORT' : orderShort ? 'ORDER_SHORT' : 'ONLINE_SHORT';
  feedbackSaving.value = true;
  try {
    await store.saveFeedback({
      date: date.value,
      teamId: row.team_id,
      teamName: row.team_name,
      riderId: row.rider_id,
      riderName: row.rider_name,
      timeCode: row.time_code,
      timeName: row.time_name,
      startTime: row.start_time,
      endTime: row.end_time,
      failType,
      remark,
    });
    feedbackDialogVisible.value = false;
    ElMessage.success('反馈已保存');
  } catch (e) {
    ElMessage.error(e.message || '保存失败');
  } finally {
    feedbackSaving.value = false;
  }
}

const tpPeriodOptions = computed(() => tpRows.value.map(p => ({ code: String(p.time_code), name: p.time_name })));
const tpAllPeriods = computed(() => tpPeriodOptions.value.map(p => p.code));
const tpAllTeams = computed(() => teamOptions.value.map(t => String(t.id)));
const tpAchValues = ['达标', '不达标', '可达标', '不可达标', '未开始'];
const hasFilter = computed(() => !!(
  onlyUnfed.value || tpFilterPeriod.value.length || tpFilterTeam.value.length || tpFilterAch.value.length
));
function resetFilters() {
  onlyUnfed.value = false;
  tpFilterPeriod.value = [];
  tpFilterTeam.value = [];
  tpFilterAch.value = [];
}
function isAllSelected(arr, values) { return values.length > 0 && values.every(v => arr.includes(v)); }
function toggleSelectAll(arr, values) {
  return isAllSelected(arr, values) ? values.filter(v => !arr.includes(v)) : [...values];
}

/* 骑手 × 时段逐行展开（仅列出该时段实际排班的骑手，随站点筛选） */
const tpRiderRows = computed(() => buildPeriodRiderRows({
  tpRows: tpRows.value,
  riderRows: riderRows.value.filter((r) => !tpFilterTeam.value.length || tpFilterTeam.value.includes(String(r.team_id))),
  riderPeriods: riderPeriods.value,
  feedbackMap: feedbackMap.value,
  date: date.value,
  filters: { teamIds: [], periodCodes: tpFilterPeriod.value, achValues: tpFilterAch.value },
}));
const unfedCount = computed(() => tpRiderRows.value.filter((r) => r.canFeedback && !r.hasFeedback).length);
const filteredTpRiderRows = computed(() => onlyUnfed.value
  ? tpRiderRows.value.filter((r) => r.canFeedback && !r.hasFeedback)
  : tpRiderRows.value);
const pagedTpRiderRows = computed(() => {
  const start = (tpPage.value - 1) * tpPageSize.value;
  return filteredTpRiderRows.value.slice(start, start + tpPageSize.value);
});
watch([date, tpFilterPeriod, tpFilterTeam, tpFilterAch, onlyUnfed, tpRiderRows], () => { tpPage.value = 1; });
</script>

<style src="./attend-period.css" scoped></style>
<style scoped>
.tp { height: 100%; min-height: 0; display: flex; flex-direction: column; gap: var(--sp-10); }
.tp-ctx { flex: none; display: flex; align-items: center; justify-content: space-between; gap: var(--sp-12); flex-wrap: wrap; padding: var(--sp-10) var(--sp-16); border: var(--bw) solid var(--el-border-color-lighter); border-radius: 12px; background: var(--el-bg-color); box-shadow: 0 1px 2px rgba(16, 24, 40, .04); }
.tp-ctx-left { display: flex; align-items: center; gap: var(--sp-12); flex-wrap: wrap; min-width: 0; }
.tp-title { margin: 0; font-size: var(--el-font-size-medium); font-weight: var(--fw-semibold); color: var(--el-text-color-primary); }
.tp-stat { font-size: var(--el-font-size-extra-small); color: var(--el-text-color-secondary); font-variant-numeric: tabular-nums; }
.tp-quick { flex: none; padding: 3px var(--sp-12); border: var(--bw) solid var(--el-border-color); border-radius: var(--r-pill); background: var(--el-bg-color); color: var(--el-text-color-regular); font-size: 11px; font-weight: var(--fw-medium); cursor: pointer; transition: all var(--dur-fast); }
.tp-quick:hover { border-color: var(--c-brand-soft); color: var(--c-brand-dark); }
.tp-quick.is-on { border-color: var(--c-brand); background: var(--c-brand-soft); color: var(--c-brand-dark); }
.tp-filter { flex: none; display: flex; align-items: center; gap: var(--sp-8); flex-wrap: wrap; }
.tp-sel { width: 160px; }
.tp-sel-ach { width: 172px; }
.tp-reset { flex: none; padding: 0 var(--sp-4); border: none; background: none; color: var(--el-color-primary); font-size: var(--el-font-size-extra-small); cursor: pointer; }
.tp-reset:hover { opacity: .8; }
.tp-panel { flex: 1; min-height: 0; border: var(--bw) solid var(--el-border-color-lighter); border-radius: var(--r-modal); background: var(--el-bg-color); box-shadow: 0 1px 2px rgba(16, 24, 40, .04); overflow: hidden; }
.tp-pager { flex: none; display: flex; justify-content: flex-end; padding: var(--sp-8) var(--sp-12); border: var(--bw) solid var(--el-border-color-lighter); border-radius: 12px; background: var(--el-bg-color); }
.tp-table {
  --el-table-header-bg-color: var(--el-fill-color-blank);
  --el-table-header-text-color: var(--el-text-color-regular);
  --el-table-row-hover-bg-color: var(--el-fill-color-light);
  --el-table-border-color: var(--el-border-color-lighter);
  font-size: var(--el-font-size-extra-small);
}
.tp-table :deep(.el-table__cell) { padding: 4px 0; }
.tp-table :deep(.cell) { padding-left: var(--sp-8); padding-right: var(--sp-8); }
.tp-table :deep(.el-table__header th.el-table__cell) { font-weight: var(--fw-semibold); }
.tp-table :deep(.tp-col-nowrap .cell) { white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
.tp-badge { display: inline-block; padding: 2px var(--sp-8); border-radius: var(--r-pill); font-size: 11px; font-weight: var(--fw-semibold); white-space: nowrap; }
.tp-badge.is-ok { color: #2e7d32; background: #e8f5e9; }
.tp-badge.is-bad { color: #d32f2f; background: #fdecea; }
.tp-badge.is-warn { color: #ed6c02; background: #fff3e0; }
.tp-badge.is-none { color: var(--el-text-color-secondary); background: var(--el-fill-color-light); }
.tp-num { font-weight: var(--fw-semibold); color: var(--el-text-color-primary); font-variant-numeric: tabular-nums; }
.tp-num.is-miss, .tp-table :deep(.dv-miss) { color: var(--el-color-danger); }
.tp-target { color: var(--el-text-color-placeholder); font-variant-numeric: tabular-nums; }
.tp-table :deep(.dv-target) { color: var(--el-text-color-placeholder); }
.tp-fb-none { font-size: 11px; color: var(--el-text-color-placeholder); }
.tp-fb-cell { display: flex; flex-direction: column; align-items: stretch; gap: 2px; min-width: 0; max-width: 100%; }
.tp-fb-main { display: flex; align-items: center; justify-content: space-between; gap: var(--sp-4); min-width: 0; }
.tp-fb-text { flex: 1; min-width: 0; font-size: 11px; color: var(--el-text-color-primary); white-space: nowrap; overflow: hidden; text-overflow: ellipsis; text-align: left; }
.tp-fb-text.is-none { color: var(--el-text-color-placeholder); }
.tp-fb-btn { flex: none; padding: 0; }
.tp-fb-by { font-size: 11px; line-height: 1.2; color: var(--el-text-color-secondary); text-align: right; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.tp-dialog-meta { display: flex; flex-direction: column; gap: var(--sp-4); margin-bottom: var(--sp-16); padding: var(--sp-12); border-radius: 10px; background: var(--el-fill-color-lighter); font-size: var(--el-font-size-extra-small); color: var(--el-text-color-regular); }
.tp-dialog-who { font-weight: var(--fw-semibold); color: var(--el-text-color-primary); }
@media (max-width: 680px) {
  .tp-ctx { padding: var(--sp-10) var(--sp-12); }
  .tp-sel, .tp-sel-ach { flex: 1 1 calc(50% - var(--sp-8)); width: auto; min-width: 0; }
  .tp-pager { justify-content: center; }
}
</style>
