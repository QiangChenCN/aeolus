<template>
  <div class="dv-period-wrap">
    <div class="dv-filter">
      <el-select v-model="tpFilterPeriod" multiple clearable collapse-tags collapse-tags-tooltip :max-collapse-tags="1" class="dv-filter-sel" placeholder="全部时段">
        <template #header>
          <div class="dv-sel-all">
            <div class="el-select-dropdown__item" @click="tpFilterPeriod = toggleSelectAll(tpFilterPeriod, tpAllPeriods)">
              {{ isAllSelected(tpFilterPeriod, tpAllPeriods) ? '反选' : '全选' }}
            </div>
          </div>
        </template>
        <el-option v-for="p in tpPeriodOptions" :key="p.code" :label="p.name" :value="p.code" />
      </el-select>
      <el-select v-model="tpFilterTeam" multiple clearable collapse-tags collapse-tags-tooltip :max-collapse-tags="1" class="dv-filter-sel" placeholder="全部站点">
        <template #header>
          <div class="dv-sel-all">
            <div class="el-select-dropdown__item" @click="tpFilterTeam = toggleSelectAll(tpFilterTeam, tpAllTeams)">
              {{ isAllSelected(tpFilterTeam, tpAllTeams) ? '反选' : '全选' }}
            </div>
          </div>
        </template>
        <el-option v-for="t in teamOptions" :key="t.id" :label="t.name" :value="String(t.id)" />
      </el-select>
      <el-select v-model="tpFilterAch" multiple clearable collapse-tags collapse-tags-tooltip class="dv-filter-sel" placeholder="全部达标状态">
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
    </div>
    <div class="dv-table-fill">
        <el-table v-loading="loading" :data="pagedTpRiderRows" stripe border class="dv-table" height="100%" empty-text="暂无时段数据">
          <el-table-column prop="time_name" label="时段" min-width="130" fixed align="center" show-overflow-tooltip />
          <el-table-column prop="rider_id" label="骑手ID" min-width="120" align="center" show-overflow-tooltip />
          <el-table-column prop="rider_name" label="骑手" min-width="120" align="center" show-overflow-tooltip />
          <el-table-column prop="team_name" label="站点" min-width="140" show-overflow-tooltip />
          <el-table-column label="达标" min-width="100" align="center">
            <template #default="{ row }">
              <span class="dv-cell-badge" :class="row.badgeClass">{{ row.achievedText }}</span>
            </template>
          </el-table-column>
          <el-table-column label="完成单量" min-width="130" align="center">
            <template #default="{ row }">
              <span :class="{ 'dv-miss': row.orderOk === false }">{{ row.orders }}</span><span class="dv-target">/{{ row.orderTarget }}</span>
            </template>
          </el-table-column>
          <el-table-column label="有效在线时长" min-width="200" align="center">
            <template #default="{ row }">
              <span :class="{ 'dv-miss': row.onlineOk === false }">{{ row.onlineDur }}</span><span class="dv-target">/{{ row.onlineTarget }}</span>
            </template>
          </el-table-column>
          <el-table-column label="未达标原因反馈" min-width="230" align="center">
            <template #default="{ row }">
              <div v-if="!row.canFeedback" class="dv-feedback-none">无需反馈</div>
              <div v-else class="dv-feedback-cell">
                <div class="dv-feedback-main">
                  <span class="dv-feedback-text" :class="{ 'dv-feedback-none': !row.hasFeedback }" :title="row.feedbackText">{{ row.feedbackText }}</span>
                  <el-button
                    v-perm="'feedback:write'"
                    link type="primary" size="small" class="dv-feedback-btn"
                    @click="openFeedback(row)"
                  >{{ row.hasFeedback ? '编辑' : '反馈' }}</el-button>
                </div>
                <div v-if="row.feedbackMeta" class="dv-feedback-by" :title="row.feedbackMeta">{{ row.feedbackMeta }}</div>
              </div>
            </template>
          </el-table-column>
        </el-table>
      </div>
      <div class="dv-pager">
        <el-pagination
          v-model:current-page="tpPage" v-model:page-size="tpPageSize"
          :page-sizes="[25, 50, 100]" :total="tpRiderRows.length"
          layout="total, sizes, prev, pager, next, jumper" background
          @size-change="tpPage = 1"
        />
      </div>

    <el-dialog
      v-model="feedbackDialogVisible"
      :title="feedbackForm.row?.hasFeedback ? '编辑未达标原因反馈' : '填写未达标原因反馈'"
      width="520px"
      destroy-on-close
    >
      <div v-if="feedbackForm.row" class="dv-feedback-meta">
        <div>{{ feedbackForm.row.team_name }} / {{ feedbackForm.row.rider_name }}（{{ feedbackForm.row.rider_id }}）</div>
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
const pagedTpRiderRows = computed(() => {
  const start = (tpPage.value - 1) * tpPageSize.value;
  return tpRiderRows.value.slice(start, start + tpPageSize.value);
});
watch([date, tpFilterPeriod, tpFilterTeam, tpFilterAch, tpRiderRows], () => { tpPage.value = 1; });
</script>

<style src="./attend-period.css" scoped></style>
