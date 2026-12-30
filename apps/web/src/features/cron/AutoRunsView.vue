<template>
  <div class="ar">
    <!-- 控制台页头：标题 + 闸门 + 视图切换 + 刷新，单行收口 -->
    <header class="ar-head">
      <div class="ar-head-left">
        <h1 class="ar-title">自动任务</h1>
        <span class="ar-gate" :class="gateLabel ? 'is-busy' : 'is-idle'">
          <i class="ar-gate-dot" aria-hidden="true"></i>
          {{ gateLabel ? `取数中：${gateLabel}` : '上游取数闸门空闲' }}
        </span>
      </div>
      <div class="ar-head-right">
        <el-segmented v-model="view" size="small" :options="VIEW_OPTIONS" class="ar-seg" />
        <el-button :loading="loading" @click="load">
          <el-icon><Refresh /></el-icon> 刷新
        </el-button>
      </div>
    </header>

    <!-- 细条概览：由现有作业 / 运行记录派生，不额外请求接口 -->
    <section class="ar-metrics" aria-label="调度概览">
      <div class="ar-metric">
        <span class="ar-m-label">定时作业</span>
        <span class="ar-m-val">{{ syncJobs.length }}<small>项</small></span>
      </div>
      <div class="ar-metric" :class="{ 'is-accent': customizedCount > 0 }">
        <span class="ar-m-label">已自定义</span>
        <span class="ar-m-val">{{ customizedCount }}<small>项</small></span>
      </div>
      <div class="ar-metric" :class="{ 'is-bad': failedCount > 0 }">
        <span class="ar-m-label">最近运行</span>
        <span class="ar-m-val">{{ successCount }}<small>成功</small></span>
        <span class="ar-m-note">{{ failedCount }} 失败 · {{ skippedCount }} 跳过（近 {{ syncRuns.length }} 条）</span>
      </div>
      <div class="ar-metric">
        <span class="ar-m-label">最近下次执行</span>
        <span class="ar-m-val ar-m-time">{{ nearestNextText }}</span>
        <span class="ar-m-note">{{ nearestNextName || '暂无排程' }}</span>
      </div>
    </section>

    <!-- 监控主表：只读、一屏对比状态与执行时刻；配置统一收进抽屉 -->
    <section v-if="view === 'jobs'" class="ar-panel">
      <div class="ar-panel-hd">
        <span class="ar-panel-title">定时取数作业</span>
        <button
          v-if="abnormalCount" type="button" class="ar-filter"
          :class="{ 'is-on': onlyAbnormal }" @click="onlyAbnormal = !onlyAbnormal"
        >仅看异常（{{ abnormalCount }}）</button>
      </div>
      <el-table
        :data="displayJobs" stripe class="ar-table ar-table--monitor" empty-text="暂无定时取数作业"
        :row-class-name="rowClass" @row-click="openDrawer"
      >
        <el-table-column label="作业" width="240">
          <template #default="{ row }">
            <div class="ar-job-cell">
              <div class="ar-job-line">
                <span class="ar-job-name" :title="row.name">{{ row.name }}</span>
                <span v-if="isCustomized(row)" class="ar-custom-tag">已自定义</span>
              </div>
              <div v-if="row.target" class="ar-job-sub">
                <span class="ar-target" :title="`本地数据落点：${row.target}`">
                  <i class="ar-target-k">本地数据</i><span class="ar-target-v">{{ row.target }}</span>
                </span>
              </div>
            </div>
          </template>
        </el-table-column>
        <el-table-column label="状态" width="88" align="center">
          <template #default="{ row }">
            <span class="ar-status" :class="'is-' + statusKey(row.last_status)">
              <i class="ar-status-dot" aria-hidden="true"></i>
              {{ SYNC_STATUS_TXT[row.last_status] || '未运行' }}
            </span>
          </template>
        </el-table-column>
        <el-table-column label="周期" width="88" align="center">
          <template #default="{ row }">
            <span class="ar-cell-val" :class="{ 'is-custom': isCustomized(row) }">{{ fmtInterval(row.intervalSec) }}</span>
          </template>
        </el-table-column>
        <el-table-column label="开始时间" width="104" align="center">
          <template #default="{ row }">
            <span class="ar-cell-val" :class="{ 'is-custom': isCustomized(row) }">{{ row.startTime }}</span>
          </template>
        </el-table-column>
        <el-table-column label="上次执行" width="160">
          <template #default="{ row }">
            <span class="ar-cell-time">{{ row.last_run_at || '—' }}</span>
          </template>
        </el-table-column>
        <el-table-column label="下次执行" width="160">
          <template #default="{ row }">
            <div class="ar-next-cell">
              <b>{{ fmtMs(row.next_run_at_ms) }}</b>
              <span v-if="fmtRelative(row.next_run_at_ms)" class="ar-rel">{{ fmtRelative(row.next_run_at_ms) }}</span>
            </div>
          </template>
        </el-table-column>
        <el-table-column label="说明" min-width="160">
          <template #default="{ row }">
            <span class="ar-message" :title="row.last_message">{{ row.last_message || '—' }}</span>
          </template>
        </el-table-column>
        <el-table-column label="操作" width="80" align="center">
          <template #default="{ row }">
            <el-button link type="primary" size="small" @click.stop="openDrawer(row)">配置</el-button>
          </template>
        </el-table-column>
      </el-table>
    </section>

    <!-- 后台同步最近运行记录 -->
    <section v-else class="ar-panel">
      <div class="ar-panel-hd">
        <span class="ar-panel-title">同步运行记录</span>
      </div>
      <div class="ar-panel-body">
        <el-table :data="syncRuns" stripe class="ar-table" empty-text="暂无同步运行记录">
          <el-table-column label="作业" min-width="168">
            <template #default="{ row }">{{ jobName(row.job_key) }}</template>
          </el-table-column>
          <el-table-column label="触发" width="88" align="center">
            <template #default="{ row }">
              <span class="ar-trigger" :class="row.trigger === 'manual' ? 'is-manual' : 'is-schedule'">
                {{ row.trigger === 'manual' ? '手动' : '周期' }}
              </span>
            </template>
          </el-table-column>
          <el-table-column label="状态" width="96" align="center">
            <template #default="{ row }">
              <span class="ar-status" :class="'is-' + statusKey(row.status)">
                <i class="ar-status-dot" aria-hidden="true"></i>
                {{ SYNC_STATUS_TXT[row.status] || row.status }}
              </span>
            </template>
          </el-table-column>
          <el-table-column prop="started_at" label="开始时间" width="168" />
          <el-table-column label="耗时" width="96" align="right">
            <template #default="{ row }">{{ fmtDuration(row.duration_ms) }}</template>
          </el-table-column>
          <el-table-column prop="message" label="说明" min-width="240" show-overflow-tooltip />
        </el-table>
      </div>
    </section>

    <!-- 作业配置抽屉：周期 / 开始锚点 / 恢复默认 / 立即执行 / 该作业近期记录 -->
    <el-drawer v-model="drawer" :title="selectedJob ? selectedJob.name : '作业配置'" size="440px" class="ar-drawer">
      <template v-if="selectedJob">
        <div class="ar-d-hd">
          <span class="ar-status" :class="'is-' + statusKey(selectedJob.last_status)">
            <i class="ar-status-dot" aria-hidden="true"></i>
            {{ SYNC_STATUS_TXT[selectedJob.last_status] || '未运行' }}
          </span>
          <span v-if="isCustomized(selectedJob)" class="ar-custom-tag">已自定义</span>
          <span v-if="selectedJob.target" class="ar-target" :title="`本地数据落点：${selectedJob.target}`">
            <i class="ar-target-k">本地数据</i><span class="ar-target-v">{{ selectedJob.target }}</span>
          </span>
        </div>
        <p class="ar-d-desc">{{ selectedJob.description }}</p>

        <!-- 调度模型说明 + 下次执行预览 -->
        <div class="ar-d-sched">
          <div class="ar-d-sched-row">
            <span>调度规则</span>
            <b>{{ scheduleHint(selectedJob) }}</b>
          </div>
          <div class="ar-d-sched-row">
            <span>默认设置</span>
            <b>{{ fmtInterval(selectedJob.defaultIntervalSec) }} · {{ selectedJob.defaultStartTime }}</b>
          </div>
          <div class="ar-d-sched-row">
            <span>下次执行</span>
            <b class="ar-next">{{ fmtMs(selectedJob.next_run_at_ms) }}<template v-if="fmtRelative(selectedJob.next_run_at_ms)">（{{ fmtRelative(selectedJob.next_run_at_ms) }}）</template></b>
          </div>
        </div>

        <!-- 配置控件：与全局响应式配置表同源，修改后立即落库 -->
        <div class="ar-d-section">周期与开始时间</div>
        <template v-if="canSetInterval">
          <div class="ar-d-field">
            <span class="ar-d-label">周期</span>
            <div class="ar-interval">
              <el-select
                :model-value="intervalUnits[selectedJob.key]"
                size="small" style="width: 84px"
                @change="(v) => onUnitChange(selectedJob, v)"
              >
                <el-option label="分钟" value="min" />
                <el-option label="小时" value="hour" />
                <el-option label="天" value="day" />
              </el-select>
              <el-input-number
                :model-value="intervalValues[selectedJob.key]"
                size="small" :min="1" :max="unitMax(intervalUnits[selectedJob.key])"
                :step="1" controls-position="right" style="width: 92px"
                @change="(v) => onIntervalChange(selectedJob, v)"
              />
            </div>
          </div>
          <div class="ar-d-field">
            <span class="ar-d-label">开始时间</span>
            <div class="ar-interval">
              <el-time-picker
                v-model="startTimes[selectedJob.key]"
                format="HH:mm" value-format="HH:mm"
                :clearable="false" size="small" style="width: 130px"
                placeholder="HH:mm（北京时间）"
                @change="(v) => onStartTimeChange(selectedJob, v)"
              />
              <el-button
                v-if="isCustomized(selectedJob)"
                link type="primary" size="small" title="恢复默认周期与开始时间"
                @click="resetConfig(selectedJob)"
              >恢复默认</el-button>
            </div>
          </div>
        </template>
        <div v-else class="ar-d-readonly">
          周期 {{ fmtInterval(selectedJob.intervalSec) }} · 开始时间 {{ selectedJob.startTime }}
        </div>

        <!-- 该作业近期运行记录（复用已加载数据，无额外请求） -->
        <div class="ar-d-section">最近运行（{{ selectedRuns.length }}）</div>
        <div v-if="selectedRuns.length" class="ar-d-runs">
          <div v-for="(r, i) in selectedRuns" :key="i" class="ar-d-run">
            <span class="ar-trigger" :class="r.trigger === 'manual' ? 'is-manual' : 'is-schedule'">
              {{ r.trigger === 'manual' ? '手动' : '周期' }}
            </span>
            <span class="ar-status" :class="'is-' + statusKey(r.status)">
              <i class="ar-status-dot" aria-hidden="true"></i>
              {{ SYNC_STATUS_TXT[r.status] || r.status }}
            </span>
            <span class="ar-d-run-time">{{ r.started_at }}</span>
            <span class="ar-d-run-dur">{{ fmtDuration(r.duration_ms) }}</span>
            <span class="ar-d-run-msg" :title="r.message">{{ r.message || '—' }}</span>
          </div>
        </div>
        <div v-else class="ar-d-empty">暂无运行记录</div>
      </template>
      <template #footer>
        <el-button @click="drawer = false">关闭</el-button>
        <el-button
          v-if="selectedJob" v-perm="'data:refresh'" type="primary"
          :loading="runningJob === selectedJob.key" @click="runNow(selectedJob)"
        >立即执行</el-button>
      </template>
    </el-drawer>
  </div>
</template>

<script setup>
import { computed, onMounted, onUnmounted, reactive, ref } from 'vue';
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
const drawer = ref(false);
const selectedKey = ref('');
const onlyAbnormal = ref(false);
const now = ref(Date.now());
let clockTimer = null;

const syncJobs = ref([]);
const syncRuns = ref([]);
const gate = ref({ label: null, started_at: null });
const runningJob = ref('');
const intervalUnits = reactive({});
const intervalValues = reactive({});
const startTimes = reactive({});

/** 闸门 label 形如 bg-sync:orders，映射为作业名展示。 */
const gateLabel = computed(() =>
  gate.value.label ? jobName(String(gate.value.label).replace(/^bg-sync:/, '')) : '');
const selectedJob = computed(() => syncJobs.value.find((j) => j.key === selectedKey.value) || null);
const selectedRuns = computed(() =>
  syncRuns.value.filter((r) => r.job_key === selectedKey.value).slice(0, 5));
const abnormalCount = computed(() =>
  syncJobs.value.filter((j) => j.last_status === 'failed' || j.last_status === 'skipped').length);
const displayJobs = computed(() =>
  onlyAbnormal.value
    ? syncJobs.value.filter((j) => j.last_status === 'failed' || j.last_status === 'skipped')
    : syncJobs.value);

function statusKey(s) {
  return s || 'idle';
}
function fmtMs(ms) {
  if (!ms || !Number.isFinite(Number(ms))) return '—';
  return new Date(Number(ms) + 8 * 3600 * 1000).toISOString().replace('T', ' ').slice(0, 19);
}
function fmtRelative(ms) {
  if (!ms || !Number.isFinite(Number(ms))) return '';
  const diff = Number(ms) - now.value;
  if (diff <= 0) return '即将执行';
  if (diff < 60_000) return `${Math.ceil(diff / 1000)} 秒后`;
  if (diff < 3_600_000) return `${Math.ceil(diff / 60_000)} 分钟后`;
  if (diff < 86_400_000) return `${Math.ceil(diff / 3_600_000)} 小时后`;
  return `${Math.ceil(diff / 86_400_000)} 天后`;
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
function scheduleHint(row) {
  const sec = Number(row.intervalSec) || 0;
  const unit = sec >= 86400 && sec % 86400 === 0 ? '天'
    : sec >= 3600 && sec % 3600 === 0 ? '小时' : '分钟';
  const n = unit === '天' ? sec / 86400 : unit === '小时' ? sec / 3600 : Math.round(sec / 60);
  return `以北京时间 ${row.startTime} 为锚点，每隔 ${n} ${unit}触发一次`;
}
function isCustomized(row) {
  return row.intervalSec !== row.defaultIntervalSec || row.startTime !== row.defaultStartTime;
}
function rowClass({ row }) {
  if (row.last_status === 'failed') return 'ar-row-failed';
  if (row.last_status === 'skipped') return 'ar-row-skipped';
  if (isCustomized(row)) return 'ar-row-custom';
  return '';
}
function openDrawer(row) {
  selectedKey.value = row.key;
  drawer.value = true;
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

const customizedCount = computed(() => syncJobs.value.filter(isCustomized).length);
const successCount = computed(() => syncRuns.value.filter((r) => r.status === 'success').length);
const failedCount = computed(() => syncRuns.value.filter((r) => r.status === 'failed').length);
const skippedCount = computed(() => syncRuns.value.filter((r) => r.status === 'skipped').length);
const nearestNext = computed(() => {
  const list = syncJobs.value
    .map((j) => ({ name: j.name, ms: Number(j.next_run_at_ms) }))
    .filter((x) => Number.isFinite(x.ms) && x.ms > 0)
    .sort((a, b) => a.ms - b.ms);
  return list[0] || null;
});
const nearestNextText = computed(() => (nearestNext.value ? fmtMs(nearestNext.value.ms) : '—'));
const nearestNextName = computed(() => (nearestNext.value ? nearestNext.value.name : ''));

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
onMounted(() => {
  load();
  clockTimer = setInterval(() => { now.value = Date.now(); }, 10_000);
});
onUnmounted(() => { if (clockTimer) clearInterval(clockTimer); });
</script>

<style scoped>
.ar { padding: var(--sp-20); display: flex; flex-direction: column; gap: var(--sp-12); }

/* ── 控制台页头 ── */
.ar-head {
  display: flex; align-items: center; justify-content: space-between; gap: var(--sp-12);
  flex-wrap: wrap; padding: var(--sp-12) var(--sp-16);
  border: var(--bw) solid var(--el-border-color-lighter); border-radius: var(--r-modal);
  background: linear-gradient(115deg, var(--c-brand-soft), var(--el-bg-color) 65%);
}
.ar-head-left, .ar-head-right { display: flex; align-items: center; gap: var(--sp-12); flex-wrap: wrap; }
.ar-title { margin: 0; font-size: 20px; line-height: 1.3; font-weight: var(--fw-bold); color: var(--el-text-color-primary); }

/* 上游取数闸门状态胶囊 */
.ar-gate {
  display: inline-flex; align-items: center; gap: var(--sp-6);
  padding: 3px var(--sp-10); border-radius: var(--r-pill);
  font-size: var(--el-font-size-extra-small); font-weight: var(--fw-medium);
  font-variant-numeric: tabular-nums;
}
.ar-gate.is-idle { background: var(--el-color-success-light-9); color: var(--el-color-success-dark-2); }
.ar-gate.is-busy { background: var(--el-color-warning-light-9); color: var(--el-color-warning-dark-2); }
.ar-gate-dot { width: 7px; height: 7px; border-radius: 50%; background: currentColor; }
.ar-gate.is-busy .ar-gate-dot { animation: ar-pulse 1.4s ease-in-out infinite; }
@keyframes ar-pulse { 50% { opacity: .35; } }

/* ── 细条概览 ── */
.ar-metrics {
  display: flex; align-items: center; flex-wrap: wrap;
  border: var(--bw) solid var(--el-border-color-lighter); border-radius: var(--r-modal);
  background: var(--el-bg-color); box-shadow: 0 1px 2px rgba(16, 24, 40, .04);
}
.ar-metric {
  display: flex; align-items: baseline; gap: var(--sp-8); flex-wrap: wrap;
  padding: var(--sp-10) var(--sp-16); min-width: 0;
  border-right: var(--bw) solid var(--el-border-color-lighter);
}
.ar-metric:last-child { border-right: none; }
.ar-m-label { font-size: var(--el-font-size-extra-small); color: var(--el-text-color-secondary); }
.ar-m-val { font-size: 18px; font-weight: var(--fw-bold); color: var(--el-text-color-primary); font-variant-numeric: tabular-nums; }
.ar-metric.is-accent .ar-m-val { color: var(--c-brand); }
.ar-metric.is-bad .ar-m-val { color: var(--el-color-danger); }
.ar-m-val small { margin-left: var(--sp-3); font-size: var(--el-font-size-extra-small); font-weight: var(--fw-regular); color: var(--el-text-color-secondary); }
.ar-m-time { font-size: 14px; }
.ar-m-note { font-size: 11px; color: var(--el-text-color-secondary); font-variant-numeric: tabular-nums; }

/* ── 表格面板 ── */
.ar-panel {
  border: var(--bw) solid var(--el-border-color-lighter); border-radius: var(--r-modal);
  background: var(--el-bg-color); box-shadow: 0 1px 2px rgba(16, 24, 40, .04);
  overflow: hidden;
}
.ar-panel-hd {
  display: flex; align-items: baseline; gap: var(--sp-12); flex-wrap: wrap;
  padding: var(--sp-10) var(--sp-16); border-bottom: var(--bw) solid var(--el-border-color-lighter);
}
.ar-panel-title { font-size: var(--el-font-size-large); font-weight: var(--fw-bold); color: var(--el-text-color-primary); }
.ar-filter {
  margin-left: auto; border: var(--bw) solid var(--el-border-color); border-radius: var(--r-pill);
  padding: 2px var(--sp-10); background: transparent; color: var(--el-text-color-regular);
  font: inherit; font-size: 11px; cursor: pointer;
}
.ar-filter.is-on { border-color: var(--el-color-danger); background: var(--el-color-danger-light-9); color: var(--el-color-danger-dark-2); }
.ar-panel-body { padding: var(--sp-8); }
.ar-table { --el-table-border-color: var(--el-border-color-lighter); }
.ar-table :deep(.el-table__header th.el-table__cell) {
  text-align: center; background: var(--el-fill-color-lighter);
  font-size: var(--el-font-size-extra-small); font-weight: var(--fw-semibold);
}
.ar-table :deep(.el-table__cell) { padding: var(--sp-8) 0; }
.ar-table--monitor :deep(.el-table__body tr) { cursor: pointer; }
.ar-table :deep(.ar-row-custom td:first-child .cell) { box-shadow: inset 3px 0 0 var(--c-brand); padding-left: var(--sp-10); }
.ar-table :deep(.ar-row-failed td:first-child .cell) { box-shadow: inset 3px 0 0 var(--el-color-danger); padding-left: var(--sp-10); }
.ar-table :deep(.ar-row-skipped td:first-child .cell) { box-shadow: inset 3px 0 0 var(--el-color-warning); padding-left: var(--sp-10); }

/* 作业单元：名称 + 描述 / 落点 */
.ar-job-cell { display: flex; flex-direction: column; gap: 2px; min-width: 0; }
.ar-job-line { display: flex; align-items: center; gap: var(--sp-8); min-width: 0; }
.ar-job-name { font-size: var(--el-font-size-base); font-weight: var(--fw-semibold); color: var(--el-text-color-primary); overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.ar-custom-tag {
  flex: none; padding: 1px var(--sp-6); border-radius: var(--r-pill);
  background: var(--c-brand-soft); color: var(--c-brand-dark);
  font-size: 11px; font-weight: var(--fw-semibold);
}
.ar-job-sub { display: flex; align-items: center; gap: var(--sp-8); min-width: 0; }
.ar-target {
  display: inline-flex; align-items: center; gap: var(--sp-5); flex: none;
  max-width: 100%; padding: 1px var(--sp-6); border-radius: var(--el-border-radius-base);
  background: var(--el-fill-color-light); color: var(--el-text-color-secondary); font-size: 10px;
}
.ar-target-k { flex: none; font-style: normal; color: var(--el-text-color-placeholder); white-space: nowrap; }
.ar-target-v { min-width: 0; font-family: var(--font-mono); overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.ar-cell-val { font-size: var(--el-font-size-extra-small); font-weight: var(--fw-semibold); color: var(--el-text-color-primary); font-variant-numeric: tabular-nums; }
.ar-cell-val.is-custom { color: var(--c-brand-dark); }
.ar-cell-time { font-size: var(--el-font-size-extra-small); color: var(--el-text-color-regular); font-variant-numeric: tabular-nums; }
.ar-next-cell { display: flex; flex-direction: column; gap: 1px; font-variant-numeric: tabular-nums; }
.ar-next-cell b { font-size: var(--el-font-size-extra-small); font-weight: var(--fw-semibold); color: var(--c-brand-dark); }
.ar-rel { font-size: 10px; color: var(--el-text-color-secondary); }
.ar-message { display: block; font-size: var(--el-font-size-extra-small); color: var(--el-text-color-secondary); overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }

/* 状态徽标（主表、抽屉与运行记录共用） */
.ar-status {
  display: inline-flex; align-items: center; gap: var(--sp-5);
  padding: 2px var(--sp-8); border-radius: var(--r-pill);
  font-size: 11px; font-weight: var(--fw-semibold); line-height: 1.4;
}
.ar-status-dot { width: 6px; height: 6px; border-radius: 50%; background: currentColor; }
.ar-status.is-success { background: var(--el-color-success-light-9); color: var(--el-color-success-dark-2); }
.ar-status.is-failed { background: var(--el-color-danger-light-9); color: var(--el-color-danger-dark-2); }
.ar-status.is-running { background: var(--el-color-primary-light-9); color: var(--el-color-primary); }
.ar-status.is-running .ar-status-dot { animation: ar-pulse 1.2s ease-in-out infinite; }
.ar-status.is-skipped { background: var(--el-color-warning-light-9); color: var(--el-color-warning-dark-2); }
.ar-status.is-idle { background: var(--el-fill-color-light); color: var(--el-text-color-secondary); }

/* 运行记录触发标签 */
.ar-trigger {
  display: inline-block; padding: 1px var(--sp-8); border-radius: var(--r-pill);
  font-size: 11px; font-weight: var(--fw-medium);
}
.ar-trigger.is-schedule { background: var(--c-cyan-soft); color: var(--c-cyan); }
.ar-trigger.is-manual { background: var(--c-brand-soft); color: var(--c-brand-dark); }

/* ── 配置抽屉 ── */
.ar-drawer :deep(.el-drawer__header) { margin-bottom: 0; padding: var(--sp-14) var(--sp-20); border-bottom: var(--bw) solid var(--el-border-color-lighter); }
.ar-drawer :deep(.el-drawer__title) { font-size: var(--el-font-size-large); font-weight: var(--fw-bold); }
.ar-drawer :deep(.el-drawer__body) { padding: var(--sp-16) var(--sp-20); }
.ar-drawer :deep(.el-drawer__footer) { padding: var(--sp-12) var(--sp-20); border-top: var(--bw) solid var(--el-border-color-lighter); }
.ar-d-hd { display: flex; align-items: center; gap: var(--sp-8); flex-wrap: wrap; }
.ar-d-hd .ar-target { margin-left: auto; }
.ar-d-desc { margin: var(--sp-10) 0 0; font-size: var(--el-font-size-extra-small); color: var(--el-text-color-secondary); line-height: var(--lh-normal); }
.ar-d-sched {
  display: flex; flex-direction: column; gap: var(--sp-6); margin-top: var(--sp-14);
  padding: var(--sp-10) var(--sp-12); border-radius: var(--el-border-radius-base);
  background: var(--el-fill-color-lighter);
}
.ar-d-sched-row { display: flex; align-items: baseline; gap: var(--sp-10); font-size: var(--el-font-size-extra-small); font-variant-numeric: tabular-nums; }
.ar-d-sched-row > span { flex: none; color: var(--el-text-color-secondary); }
.ar-d-sched-row b { font-weight: var(--fw-medium); color: var(--el-text-color-primary); }
.ar-d-sched-row .ar-next { color: var(--c-brand-dark); }
.ar-d-section { margin: var(--sp-18) 0 var(--sp-10); font-size: var(--el-font-size-base); font-weight: var(--fw-bold); color: var(--el-text-color-primary); }
.ar-d-field { display: flex; align-items: center; gap: var(--sp-12); margin-bottom: var(--sp-10); }
.ar-d-label { width: 68px; flex: none; font-size: var(--el-font-size-extra-small); color: var(--el-text-color-secondary); }
.ar-interval { display: flex; align-items: center; gap: var(--sp-8); }
.ar-d-readonly { padding: var(--sp-10) var(--sp-12); border-radius: var(--el-border-radius-base); background: var(--el-fill-color-lighter); font-size: var(--el-font-size-extra-small); color: var(--el-text-color-regular); line-height: var(--lh-relaxed); }
.ar-d-runs { display: flex; flex-direction: column; gap: var(--sp-6); }
.ar-d-run { display: flex; align-items: center; gap: var(--sp-6); font-size: 11px; font-variant-numeric: tabular-nums; }
.ar-d-run-time { color: var(--el-text-color-regular); }
.ar-d-run-dur { color: var(--el-text-color-secondary); flex: none; }
.ar-d-run-msg { color: var(--el-text-color-secondary); overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.ar-d-empty { font-size: var(--el-font-size-extra-small); color: var(--el-text-color-placeholder); }

@media (max-width: 1080px) {
  .ar-metrics { display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); }
  .ar-metric { border-right: none; border-bottom: var(--bw) solid var(--el-border-color-lighter); }
}
</style>
