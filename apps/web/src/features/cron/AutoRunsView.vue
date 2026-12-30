<template>
  <div class="autorun">
    <div class="ar-bar">
      <h1 class="v-title">自动任务</h1>
      <el-segmented v-model="view" size="small" :options="VIEW_OPTIONS" class="ar-seg" />
      <span class="sp" />
      <el-tag size="small" :type="gate.label ? 'warning' : 'success'">
        {{ gate.label ? `取数中：${gate.label}` : '上游取数闸门空闲' }}
      </el-tag>
      <el-button size="small" :loading="loading" @click="load">
        <el-icon><Refresh /></el-icon> 刷新
      </el-button>
    </div>

    <!-- 全部定时取数作业：数据源同步与历史日补同一套周期设置 -->
    <section v-if="view === 'jobs'" class="ar-section">
      <div class="ar-sec-head">
        <span class="ar-sec-title">定时取数作业</span>
      </div>
      <el-table :data="syncJobs" stripe class="ar-table" empty-text="暂无定时取数作业">
        <el-table-column prop="name" label="作业" min-width="180" show-overflow-tooltip />
        <el-table-column label="周期 / 开始时间" width="460">
          <template #default="{ row }">
            <div class="ar-interval">
              <template v-if="canSetInterval">
                <el-select
                  :model-value="intervalUnits[row.key]"
                  size="small" style="width: 72px"
                  @change="(v) => onUnitChange(row, v)"
                >
                  <el-option label="分钟" value="min" />
                  <el-option label="小时" value="hour" />
                  <el-option label="天" value="day" />
                </el-select>
                <el-input-number
                  :model-value="intervalValues[row.key]"
                  size="small" :min="1" :max="unitMax(intervalUnits[row.key])"
                  :step="1" controls-position="right" style="width: 78px"
                  @change="(v) => onIntervalChange(row, v)"
                />
                <el-time-picker
                  :model-value="startTimes[row.key]"
                  format="HH:mm" value-format="HH:mm"
                  :clearable="false" size="small"
                  placeholder="开始时间"
                  @change="(v) => onStartTimeChange(row, v)"
                />
                <el-button
                  v-if="row.intervalSec !== row.defaultIntervalSec || row.startTime !== row.defaultStartTime"
                  link type="primary" size="small" @click="resetConfig(row)"
                >默认</el-button>
              </template>
              <span v-else>{{ fmtInterval(row.intervalSec) }} · {{ row.startTime }}</span>
            </div>
          </template>
        </el-table-column>
        <el-table-column prop="target" label="本地数据" min-width="180" show-overflow-tooltip />
        <el-table-column label="上次执行" width="175">
          <template #default="{ row }">{{ row.last_run_at || '—' }}</template>
        </el-table-column>
        <el-table-column label="状态" width="90">
          <template #default="{ row }">
            <el-tag size="small" :type="statusTag(row.last_status)">{{ SYNC_STATUS_TXT[row.last_status] || '未运行' }}</el-tag>
          </template>
        </el-table-column>
        <el-table-column label="下次执行" width="175">
          <template #default="{ row }">{{ fmtMs(row.next_run_at_ms) }}</template>
        </el-table-column>
        <el-table-column prop="last_message" label="说明" min-width="220" show-overflow-tooltip />
        <el-table-column label="操作" width="95" fixed="right">
          <template #default="{ row }">
            <el-button
              v-perm="'data:refresh'"
              link type="primary" size="small" :loading="runningJob === row.key"
              @click="runNow(row)"
            >立即执行</el-button>
          </template>
        </el-table-column>
      </el-table>
    </section>

    <!-- 后台同步最近运行记录 -->
    <section v-else class="ar-section">
      <div class="ar-sec-head">
        <span class="ar-sec-title">同步运行记录</span>
        <span class="ar-sec-sub">最近 {{ syncRuns.length }} 条（含周期触发、手动执行与闸门跳过）</span>
      </div>
      <el-table :data="syncRuns" stripe class="ar-table" empty-text="暂无同步运行记录">
        <el-table-column label="作业" min-width="160">
          <template #default="{ row }">{{ jobName(row.job_key) }}</template>
        </el-table-column>
        <el-table-column label="触发" width="90">
          <template #default="{ row }">{{ row.trigger === 'manual' ? '手动' : '周期' }}</template>
        </el-table-column>
        <el-table-column label="状态" width="90">
          <template #default="{ row }">
            <el-tag size="small" :type="statusTag(row.status)">{{ SYNC_STATUS_TXT[row.status] || row.status }}</el-tag>
          </template>
        </el-table-column>
        <el-table-column prop="started_at" label="开始时间" width="175" />
        <el-table-column label="耗时" width="100">
          <template #default="{ row }">{{ fmtDuration(row.duration_ms) }}</template>
        </el-table-column>
        <el-table-column prop="message" label="说明" min-width="240" show-overflow-tooltip />
      </el-table>
    </section>
  </div>
</template>

<script setup>
import { computed, onMounted, reactive, ref } from 'vue';
import { ElMessage } from 'element-plus';
import { Refresh } from '@element-plus/icons-vue';
import {
  fetchBackgroundSync, runBackgroundSync,
  saveBackgroundSyncInterval, saveBackgroundSyncStartTime,
} from '@shared/api/dashboards.js';
import { useAuthStore } from '@shared/stores/auth.js';

const SYNC_STATUS_TXT = {
  success: '成功', failed: '失败', running: '执行中', skipped: '已跳过',
};
/** 周期单位 → 秒系数与上限（后端允许 60s ~ 86400s）。 */
const UNIT_SEC = { min: 60, hour: 3600, day: 86400 };
const UNIT_MAX = { min: 1440, hour: 24, day: 1 };
const VIEW_OPTIONS = [
  { label: '定时取数作业', value: 'jobs' },
  { label: '同步运行记录', value: 'syncRuns' },
];

const auth = useAuthStore();
const canSetInterval = computed(() => auth.hasPerm('data:auto-refresh'));

const loading = ref(false);
const view = ref('jobs');

const syncJobs = ref([]);
const syncRuns = ref([]);
const gate = ref({ label: null, started_at: null });
const runningJob = ref('');
const intervalUnits = reactive({});
const intervalValues = reactive({});
const startTimes = reactive({});

function statusTag(s) {
  return s === 'success' ? 'success' : s === 'failed' ? 'danger'
    : s === 'running' ? 'warning' : 'info';
}
function fmtMs(ms) {
  if (!ms || !Number.isFinite(Number(ms))) return '—';
  return new Date(Number(ms) + 8 * 3600 * 1000).toISOString().replace('T', ' ').slice(0, 19);
}
function fmtDuration(ms) {
  if (ms == null) return '—';
  return ms >= 1000 ? `${(ms / 1000).toFixed(1)}s` : `${ms}ms`;
}
function fmtInterval(sec) {
  if (!sec) return '—';
  if (sec >= 86400 && sec % 86400 === 0) return `${sec / 86400} 天`;
  return sec >= 3600 ? `${sec / 3600} 小时` : `${sec / 60} 分钟`;
}
function unitMax(unit) { return UNIT_MAX[unit] || UNIT_MAX.min; }
function applyIntervalModel(key, sec) {
  if (!sec) return;
  if (sec >= 86400 && sec % 86400 === 0) {
    intervalUnits[key] = 'day';
    intervalValues[key] = sec / 86400;
  } else if (sec >= 3600 && sec % 3600 === 0) {
    intervalUnits[key] = 'hour';
    intervalValues[key] = sec / 3600;
  } else {
    intervalUnits[key] = 'min';
    intervalValues[key] = Math.round(sec / 60);
  }
}
function onUnitChange(row, unit) {
  const prevSec = intervalValues[row.key] * UNIT_SEC[intervalUnits[row.key]];
  const value = Math.min(unitMax(unit), Math.max(1, Math.round(prevSec / UNIT_SEC[unit])));
  intervalUnits[row.key] = unit;
  intervalValues[row.key] = value;
  return saveInterval(row, value * UNIT_SEC[unit]);
}
function onIntervalChange(row, value) {
  if (value == null || !Number.isFinite(Number(value))) return;
  const sec = Number(value) * UNIT_SEC[intervalUnits[row.key]];
  return saveInterval(row, sec);
}
async function onStartTimeChange(row, value) {
  if (!value) return;
  startTimes[row.key] = value;
  try {
    const res = await saveBackgroundSyncStartTime(row.key, value);
    if (!res || !res.ok) {
      ElMessage.error((res && res.error) || '设置失败');
      await loadSync();
      return;
    }
    ElMessage.success(`${row.name}开始时间已设为 ${res.startTime}`);
    await loadSync();
  } catch (e) {
    ElMessage.error(e.message || '设置失败');
    await loadSync();
  }
}
async function resetConfig(row) {
  applyIntervalModel(row.key, row.defaultIntervalSec);
  startTimes[row.key] = row.defaultStartTime;
  await saveInterval(row, null);
  await saveBackgroundSyncStartTime(row.key, null);
  await loadSync();
}
/** 与后端周期对齐；若当前单位换算值一致则保留用户选择的单位（如 1 天 = 24 小时）。 */
function syncIntervalModel(key, sec) {
  const curSec = UNIT_SEC[intervalUnits[key]] ? intervalValues[key] * UNIT_SEC[intervalUnits[key]] : null;
  if (curSec !== sec) applyIntervalModel(key, sec);
}
function jobName(key) {
  return syncJobs.value.find((j) => j.key === key)?.name || key;
}

async function loadSync() {
  const res = await fetchBackgroundSync();
  if (!res || !res.ok) return;
  syncJobs.value = res.jobs || [];
  syncRuns.value = res.runs || [];
  gate.value = res.gate || { label: null, started_at: null };
  for (const job of syncJobs.value) {
    syncIntervalModel(job.key, job.intervalSec);
    startTimes[job.key] = job.startTime || '00:00';
  }
}

async function load() {
  loading.value = true;
  try {
    await loadSync();
  } catch (e) {
    ElMessage.error(e.message || '加载失败');
  } finally {
    loading.value = false;
  }
}

async function saveInterval(row, sec) {
  try {
    const res = await saveBackgroundSyncInterval(row.key, sec);
    if (!res || !res.ok) {
      ElMessage.error((res && res.error) || '设置失败');
      await loadSync();
      return;
    }
    syncIntervalModel(row.key, res.intervalSec);
    ElMessage.success(`${row.name}间隔已设为 ${fmtInterval(res.intervalSec)}`);
    await loadSync();
  } catch (e) {
    ElMessage.error(e.message || '设置失败');
    await loadSync();
  }
}

async function runNow(row) {
  runningJob.value = row.key;
  try {
    const res = await runBackgroundSync(row.key);
    if (res && res.ok) ElMessage.success(`${row.name} 同步完成`);
    else ElMessage.error((res && res.error) || '同步失败');
    await loadSync();
  } catch (e) {
    ElMessage.error(e.message || '同步失败');
  } finally {
    runningJob.value = '';
  }
}
onMounted(load);
</script>

<style scoped>
.autorun { padding: var(--sp-20); }
.ar-bar { display: flex; align-items: baseline; gap: var(--sp-12); margin-bottom: var(--sp-16); flex-wrap: wrap; }
.v-title { margin: 0; font-size: var(--el-font-size-extra-large); }
.ar-bar .sp { flex: 1; }
.ar-section { margin-bottom: var(--sp-20); }
.ar-sec-head { display: flex; align-items: center; gap: var(--sp-12); margin-bottom: var(--sp-12); flex-wrap: wrap; }
.ar-sec-title { font-size: var(--el-font-size-large); font-weight: 600; }
.ar-sec-sub { color: var(--el-text-color-secondary); font-size: var(--el-font-size-small); }
.ar-table { border-radius: var(--el-border-radius-base); overflow: hidden; }
</style>
