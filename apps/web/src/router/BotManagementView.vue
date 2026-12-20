<template>
  <div class="dash">
    <div class="dash-head">
      <span class="crumb">首页 / 仪表盘</span>
      <h1 class="v-title">仪表盘</h1>
    </div>

    <!-- 筛选栏：时间范围驱动指标聚合，机器人/处理器/状态过滤下方事件流 -->
    <el-card shadow="never" class="dash-card">
      <div class="filters">
        <el-select v-model="filters.bot" clearable placeholder="全部机器人" size="small" style="width: 180px">
          <el-option v-for="b in status.bots" :key="b.botId" :label="b.displayName || b.botId" :value="b.botId" />
        </el-select>
        <el-select v-model="filters.processor" clearable placeholder="全部处理器" size="small" style="width: 180px">
          <el-option label="规则处理器" value="rule" />
          <el-option label="模型回落" value="llm" />
        </el-select>
        <el-select v-model="filters.state" clearable placeholder="全部状态" size="small" style="width: 160px">
          <el-option label="成功" value="ok" />
          <el-option label="失败" value="error" />
        </el-select>
        <el-select v-model="filters.range" size="small" style="width: 170px" @change="loadMetrics">
          <el-option :value="60" label="最近1小时" />
          <el-option :value="360" label="最近6小时" />
          <el-option :value="1440" label="最近24小时" />
        </el-select>
        <el-button size="small" @click="resetFilters">重置筛选</el-button>
        <el-button size="small" @click="exportEvents">导出数据</el-button>
        <el-button size="small" :loading="loading" @click="refreshAll">刷新数据</el-button>
        <span class="muted dash-updated">{{ lastUpdated ? '更新于 ' + lastUpdated : '' }}</span>
      </div>
    </el-card>

    <!-- 指标卡：口径对齐原版 LangBot 仪表盘 -->
    <div class="cards">
      <el-card shadow="never" class="card">
        <div class="card-h">执行总数 <el-tooltip content="进程内累计收到的消息数"><el-icon><QuestionFilled /></el-icon></el-tooltip></div>
        <div class="card-v">{{ m.total }}</div>
        <div class="card-sub">Agent {{ m.agent }} · 流水线 {{ m.pipeline }}</div>
      </el-card>
      <el-card shadow="never" class="card">
        <div class="card-h">执行成功率</div>
        <div class="card-v">{{ m.successRate }}<small>%</small></div>
        <div class="card-sub">{{ m.total }} 次已结束，{{ m.failed }} 次失败</div>
      </el-card>
      <el-card shadow="never" class="card">
        <div class="card-h">运行中</div>
        <div class="card-v">{{ m.running }} <span class="card-mid">0&nbsp;&nbsp;0</span></div>
        <div class="card-sub">运行中 / 排队中 / 等待输入</div>
      </el-card>
      <el-card shadow="never" class="card">
        <div class="card-h">失败 <el-tag size="small" type="danger">已忽略 {{ m.ignored }}</el-tag></div>
        <div class="card-v card-fail">{{ m.failed }}</div>
        <div class="card-sub">异常 + 模型调用失败</div>
      </el-card>
      <el-card shadow="never" class="card">
        <div class="card-h">执行耗时</div>
        <div class="card-v">{{ fmtSec(m.p50Ms) }} <span class="card-mid">{{ fmtSec(m.p95Ms) }}</span></div>
        <div class="card-sub">P50 / P95（模型调用耗时）</div>
      </el-card>
      <el-card shadow="never" class="card">
        <div class="card-h">Token</div>
        <div class="card-v">{{ m.tokens }}</div>
        <div class="card-sub">当前未采集 token 用量</div>
      </el-card>
      <el-card shadow="never" class="card">
        <div class="card-h">活跃会话</div>
        <div class="card-v">{{ sessionStats.sessions }}</div>
        <div class="card-sub">累计 {{ sessionStats.turns }} 轮 · 上下文 {{ sessionStats.contextTurns }} 条</div>
      </el-card>
      <el-card shadow="never" class="card">
        <div class="card-h">系统状态</div>
        <div class="card-status">
          <span><i class="dot ok" />消息管线：{{ status.gatewayConnected ? '运行中' : '未连接' }}</span>
          <span><i class="dot" :class="m.agent ? 'ok' : 'idle'" />LLM 回落：{{ m.agent ? '已启用' : '待命' }}</span>
        </div>
      </el-card>
    </div>

    <!-- 流量概览 -->
    <el-card shadow="never" class="dash-card">
      <div class="card-h chart-h">流量概览 <el-tag size="small" effect="plain">消息数 / LLM 调用</el-tag></div>
      <div ref="chartEl" class="chart"></div>
      <p class="muted">显示最近 {{ filters.range }} 分钟内的 {{ timeseries.length }} 个分钟桶。</p>
    </el-card>

    <!-- 自检 + 事件流 -->
    <el-card shadow="never" class="dash-card">
      <div class="card-h">运行诊断 · 实例自检 <el-button size="small" :loading="loading" @click="refreshAll">刷新</el-button></div>
      <el-table :data="diagnostics.checks" stripe border size="small">
        <el-table-column prop="botId" label="botId" min-width="170" />
        <el-table-column prop="displayName" label="名称" min-width="160" />
        <el-table-column label="自检" width="100">
          <template #default="{ row }"><el-tag size="small" :type="row.ok ? 'success' : 'danger'">{{ row.ok ? '正常' : '异常' }}</el-tag></template>
        </el-table-column>
        <el-table-column prop="detail" label="说明" min-width="300" />
      </el-table>
    </el-card>

    <el-card shadow="never" class="dash-card">
      <el-collapse>
        <el-collapse-item :title="`最近事件（${filteredEvents.length} / ${diagnostics.events.length}）`" name="events">
          <el-table :data="filteredEvents" stripe border size="small" max-height="420">
            <el-table-column prop="ts" label="时间" width="190" />
            <el-table-column prop="kind" label="类型" width="110" />
            <el-table-column prop="botId" label="处理器" width="140" />
            <el-table-column prop="message" label="事件" min-width="260" />
            <el-table-column label="详情" min-width="220">
              <template #default="{ row }"><span class="muted">{{ formatDetail(row.detail) }}</span></template>
            </el-table-column>
          </el-table>
        </el-collapse-item>
      </el-collapse>
    </el-card>

    <!-- 管理操作区：保留原有总览/实例管理/凭据管理三页签（启停、绑定、凭据 CRUD 的唯一入口） -->
    <el-tabs v-model="tab" class="dash-tabs">
      <el-tab-pane label="总览" name="overview" lazy>
        <BotAssemblyView embedded />
      </el-tab-pane>
      <el-tab-pane label="实例管理" name="instances" lazy>
        <BotInstancesView embedded />
      </el-tab-pane>
      <el-tab-pane label="凭据管理" name="credentials" lazy>
        <BotRobotView embedded />
      </el-tab-pane>
    </el-tabs>

    <!-- 消息策略入口（原版无独立菜单，保留在仪表盘底部） -->
    <el-card shadow="never" class="dash-card">
      <el-collapse>
        <el-collapse-item title="消息策略（准入 / 安全 / 出口）" name="policy">
          <el-form label-width="140px" class="policy-form">
            <el-form-item label="启用策略"><el-switch v-model="policy.enabled" /></el-form-item>
            <el-form-item label="系统命令"><el-switch v-model="policy.commandsEnabled" /></el-form-item>
            <el-form-item label="仅响应 @"><el-switch v-model="policy.requireAt" /></el-form-item>
            <el-form-item label="黑名单"><el-input v-model="policy.denyList" placeholder="发送者 ID，逗号分隔" /></el-form-item>
            <el-form-item label="限速(条/分)"><el-input-number v-model="policy.rateLimit" :min="0" :max="600" /></el-form-item>
            <el-form-item label="出口延迟(ms)"><el-input-number v-model="policy.delayMs" :min="0" :max="5000" :step="100" /></el-form-item>
            <el-form-item><el-button type="primary" :loading="savingPolicy" @click="savePolicy">保存策略</el-button></el-form-item>
          </el-form>
        </el-collapse-item>
      </el-collapse>
    </el-card>
  </div>
</template>

<script setup>
import { computed, onMounted, onUnmounted, reactive, ref, watch } from 'vue';
import * as echarts from 'echarts';
import { ElMessage } from 'element-plus';
import { QuestionFilled } from '@element-plus/icons-vue';
import { useBotConfig } from '@shared/composables/useBotConfig.js';
import {
  fetchBotConsoleMetrics, fetchBotPolicy, saveBotPolicy,
} from '@shared/api/dashboards.js';
// 本文件位于架构检查豁免的装配点（src/router/），负责把各 feature 页组装成三页签。
import BotAssemblyView from '../features/bot-assembly/BotAssemblyView.vue';
import BotInstancesView from '../features/bot-instances/BotInstancesView.vue';
import BotRobotView from '../features/bot-robot/BotRobotView.vue';

const { status, lastUpdated, diagnostics, loadAll, loadDiagnostics, activate, deactivate } = useBotConfig();
const tab = ref('overview');
const loading = ref(false);
const filters = reactive({ bot: '', processor: '', state: '', range: 1440 });
const metrics = ref({ total: 0, agent: 0, pipeline: 0, successRate: 0, running: 0, failed: 0, ignored: 0, p50Ms: null, p95Ms: null, tokens: 0 });
const timeseries = ref([]);
const sessionStats = reactive({ sessions: 0, turns: 0, contextTurns: 0 });
const policy = reactive({ enabled: false, commandsEnabled: true, requireAt: false, denyList: '', rateLimit: 0, delayMs: 0 });
const savingPolicy = ref(false);
const chartEl = ref(null);
let chart = null;

const m = computed(() => metrics.value);
const fmtSec = (ms) => (ms == null ? '—' : (ms / 1000).toFixed(2) + 's');
const filteredEvents = computed(() => diagnostics.events.filter((e) => {
  if (filters.bot && e.botId !== filters.bot) return false;
  if (filters.processor === 'llm' && e.kind !== 'llm' && e.kind !== 'llm-error') return false;
  if (filters.processor === 'rule' && (e.kind === 'llm' || e.kind === 'llm-error')) return false;
  if (filters.state === 'error' && e.kind !== 'error' && e.kind !== 'llm-error') return false;
  if (filters.state === 'ok' && (e.kind === 'error' || e.kind === 'llm-error')) return false;
  return true;
}));

function renderChart() {
  if (!chartEl.value) return;
  if (!chart) chart = echarts.init(chartEl.value);
  chart.setOption({
    tooltip: { trigger: 'axis' },
    legend: { data: ['消息数', 'LLM 调用'], right: 10 },
    grid: { left: 45, right: 20, top: 30, bottom: 30 },
    xAxis: { type: 'category', data: timeseries.value.map((b) => b.ts.slice(11, 16)) },
    yAxis: { type: 'value' },
    series: [
      { name: '消息数', type: 'line', smooth: true, areaStyle: {}, data: timeseries.value.map((b) => b.messages) },
      { name: 'LLM 调用', type: 'line', smooth: true, areaStyle: {}, data: timeseries.value.map((b) => b.llmCalls) },
    ],
  });
}
watch(timeseries, renderChart, { deep: true });

async function loadMetrics() {
  try {
    const r = await fetchBotConsoleMetrics(filters.range);
    metrics.value = r?.metrics || metrics.value;
    timeseries.value = Array.isArray(r?.timeseries) ? r.timeseries : [];
    Object.assign(sessionStats, r?.sessions || {});
    renderChart();
  } catch (e) { ElMessage.error(e.message || '加载指标失败'); }
}

async function refreshAll() {
  loading.value = true;
  try { await Promise.all([loadAll(), loadDiagnostics(), loadMetrics()]); }
  finally { loading.value = false; }
}

function resetFilters() {
  Object.assign(filters, { bot: '', processor: '', state: '', range: 1440 });
  void loadMetrics();
}

function exportEvents() {
  const blob = new Blob([JSON.stringify(filteredEvents.value, null, 2)], { type: 'application/json' });
  const a = document.createElement('a');
  a.href = URL.createObjectURL(blob);
  a.download = 'bot-events.json';
  a.click();
  URL.revokeObjectURL(a.href);
}

function formatDetail(detail) {
  if (!detail) return '';
  const s = JSON.stringify(detail);
  return s.length > 200 ? s.slice(0, 200) + '…' : s;
}

function toText(v) { return Array.isArray(v) ? v.join(', ') : (v || ''); }
function toList(s) { return String(s || '').split(/[,，\n]/).map((x) => x.trim()).filter(Boolean); }
async function loadPolicy() {
  try {
    const p = (await fetchBotPolicy())?.policy || {};
    for (const k of Object.keys(policy)) policy[k] = k === 'denyList' ? toText(p[k]) : (k in p ? p[k] : policy[k]);
  } catch (e) { ElMessage.error(e.message || '加载消息策略失败'); }
}
async function savePolicy() {
  savingPolicy.value = true;
  try {
    await saveBotPolicy({ ...policy, denyList: toList(policy.denyList) });
    ElMessage.success('消息策略已保存');
  } catch (e) { ElMessage.error(e.message || '保存失败'); }
  finally { savingPolicy.value = false; }
}

let timer = null;
onMounted(async () => {
  activate();
  await refreshAll();
  await loadPolicy();
  timer = setInterval(() => { void loadMetrics(); void loadDiagnostics(); }, 15000);
});
onUnmounted(() => {
  deactivate();
  if (timer) clearInterval(timer);
  if (chart) chart.dispose();
});
</script>

<style scoped>
.dash { padding: var(--sp-20); }
.v-title { margin: 0 0 var(--sp-12); font-size: var(--el-font-size-extra-large); }
.crumb { color: var(--el-text-color-secondary); font-size: 12px; }
.dash-head { margin-bottom: var(--sp-16); }
.dash-card { margin-bottom: var(--sp-16); }
.dash-tabs { margin-bottom: var(--sp-16); }
.dash-tabs :deep(.el-tabs__content) { padding-top: var(--sp-12); }
.filters { display: flex; gap: var(--sp-8); flex-wrap: wrap; align-items: center; }
.dash-updated { margin-left: auto; font-size: 12px; }
.cards { display: grid; grid-template-columns: repeat(4, minmax(0, 1fr)); gap: var(--sp-12); margin-bottom: var(--sp-16); }
.card { padding: 4px 8px; }
.card-h { display: flex; align-items: center; justify-content: space-between; gap: 6px; color: var(--el-text-color-secondary); font-size: 12px; }
.card-v { margin-top: 8px; font-size: 26px; font-weight: var(--fw-semibold); line-height: 1.2; }
.card-v small { font-size: 14px; margin-left: 2px; }
.card-mid { font-size: 16px; color: var(--el-text-color-regular); margin-left: 8px; }
.card-fail { color: var(--el-color-danger); }
.card-sub { margin-top: 6px; font-size: 11px; color: var(--el-text-color-secondary); }
.card-status { display: flex; flex-direction: column; gap: 8px; margin-top: 12px; font-size: 12px; }
.dot { display: inline-block; width: 8px; height: 8px; border-radius: 50%; background: var(--el-text-color-placeholder); margin-right: 6px; }
.dot.ok { background: var(--el-color-success); }
.chart-h { justify-content: flex-start; gap: var(--sp-8); }
.chart { height: 280px; width: 100%; }
.policy-form { max-width: 620px; }
.muted { color: var(--el-text-color-secondary); font-size: 12px; }
</style>
