<template>
  <div class="av">
    <div class="av-bar">
      <div>
        <p class="av-eyebrow">AEOLUS BI · PHASE 5</p>
        <h1 class="av-title">告警与调度</h1>
      </div>
      <div class="av-actions">
        <el-tag :type="worker?.alive ? 'success' : 'danger'" effect="light">
          BI Worker：{{ worker?.alive ? '运行中' : '未检测到心跳' }}
        </el-tag>
        <span class="av-meta">待处理任务 {{ worker?.pendingJobs ?? '—' }}</span>
        <el-button @click="loadWorker">刷新状态</el-button>
        <el-button @click="loadAll">刷新全部</el-button>
      </div>
    </div>

    <el-tabs v-model="tab" class="av-tabs">
      <!-- 告警规则 -->
      <el-tab-pane label="告警规则" name="rules">
        <div class="av-cols">
          <div class="av-panel">
            <div class="av-panel-head">
              <span>规则列表</span>
              <el-button v-if="canEdit" size="small" @click="newRule">新建</el-button>
            </div>
            <el-table :data="rules" border size="small" height="520" @row-click="loadRule">
              <el-table-column prop="name" label="名称" min-width="140" show-overflow-tooltip />
              <el-table-column label="类型" width="90">
                <template #default="{ row }">{{ conditionTypeLabel(row.condition?.type) }}</template>
              </el-table-column>
              <el-table-column label="状态" width="90">
                <template #default="{ row }">
                  <el-tag :type="row.state === 'firing' ? 'danger' : 'info'" size="small">{{ row.state || 'ok' }}</el-tag>
                </template>
              </el-table-column>
              <el-table-column label="启用" width="70">
                <template #default="{ row }">{{ row.enabled ? '是' : '否' }}</template>
              </el-table-column>
            </el-table>
          </div>

          <div class="av-panel">
            <div class="av-panel-head">
              <span>{{ ruleDraft.id ? '编辑规则' : '新建规则' }}</span>
              <el-button v-if="canEdit" size="small" type="primary" :loading="saving" @click="saveRule">保存</el-button>
              <el-button v-if="canEdit" size="small" :disabled="!ruleDraft.id" @click="testRule">立即检查</el-button>
              <el-button v-if="canEdit" size="small" type="danger" :disabled="!ruleDraft.id" @click="removeRule">删除</el-button>
            </div>
            <el-form :model="ruleDraft" label-width="110px" size="small">
              <el-form-item label="名称"><el-input v-model="ruleDraft.name" /></el-form-item>
              <el-form-item label="数据源查询">
                <el-select v-model="ruleDraft.queryId" filterable style="width: 100%">
                  <el-option v-for="q in queries" :key="q.id" :label="q.name || q.id" :value="q.id" />
                </el-select>
              </el-form-item>
              <el-form-item label="启用"><el-switch v-model="ruleDraft.enabled" /></el-form-item>
              <el-form-item label="条件类型">
                <el-select v-model="ruleDraft.condition.type" style="width: 180px">
                  <el-option label="阈值" value="threshold" />
                  <el-option label="环比变化" value="change" />
                  <el-option label="空结果" value="empty" />
                </el-select>
              </el-form-item>
              <template v-if="ruleDraft.condition.type !== 'empty'">
                <el-form-item label="字段"><el-input v-model="ruleDraft.condition.field" /></el-form-item>
                <el-form-item label="聚合方式">
                  <el-select v-model="ruleDraft.condition.agg" style="width: 160px">
                    <el-option v-for="a in AGGS" :key="a" :label="a" :value="a" />
                  </el-select>
                </el-form-item>
                <el-form-item label="比较符">
                  <el-select v-model="ruleDraft.condition.op" style="width: 160px">
                    <el-option v-for="o in OPS" :key="o.value" :label="o.label" :value="o.value" />
                  </el-select>
                </el-form-item>
                <el-form-item label="阈值 / 变化量">
                  <el-input-number v-model="ruleDraft.condition.value" :controls="false" />
                </el-form-item>
              </template>
              <el-form-item label="检查间隔">
                <el-input-number v-model="ruleDraft.condition.everyMinutes" :min="1" :max="1440" /> 分钟
              </el-form-item>
              <el-form-item label="静默时长">
                <el-input-number v-model="ruleDraft.condition.silenceMinutes" :min="0" :max="1440" /> 分钟
              </el-form-item>
              <el-form-item label="分组字段"><el-input v-model="ruleDraft.condition.groupBy" placeholder="可选" /></el-form-item>
              <el-form-item label="钉钉群"><el-input v-model="ruleDraft.channels.dingtalk.group" placeholder="留空则不发钉钉" /></el-form-item>
              <el-form-item label="Webhook"><el-input v-model="ruleDraft.channels.webhook.url" placeholder="留空则用全局 BI_WEBHOOK_URL" /></el-form-item>
              <el-form-item label="邮件收件人">
                <el-input v-model="emailsText" placeholder="多个地址用逗号分隔（需配置 BI_EMAIL_WEBHOOK_URL）" />
              </el-form-item>
            </el-form>
          </div>
        </div>
      </el-tab-pane>

      <!-- 告警事件 -->
      <el-tab-pane label="告警事件" name="events">
        <div class="av-panel-head">
          <span>最近 {{ events.length }} 条告警事件</span>
          <el-button size="small" @click="loadEvents">刷新</el-button>
        </div>
        <el-table :data="events" border size="small" height="620">
          <el-table-column prop="status" label="状态" width="130" />
          <el-table-column prop="rule_id" label="规则 ID" min-width="180" show-overflow-tooltip />
          <el-table-column prop="fired_at" label="时间" width="190" />
          <el-table-column label="值" min-width="260">
            <template #default="{ row }"><code>{{ JSON.stringify(row.value) }}</code></template>
          </el-table-column>
        </el-table>
      </el-tab-pane>

      <!-- 定时报表 -->
      <el-tab-pane label="定时报表" name="reports">
        <div class="av-cols">
          <div class="av-panel">
            <div class="av-panel-head">
              <span>报表列表</span>
              <el-button v-if="canEdit" size="small" @click="newReport">新建</el-button>
            </div>
            <el-table :data="reports" border size="small" height="520" @row-click="loadReport">
              <el-table-column prop="name" label="名称" min-width="140" show-overflow-tooltip />
              <el-table-column prop="cron" label="Cron" width="130" />
              <el-table-column label="下次运行" min-width="180">
                <template #default="{ row }">{{ row.nextRunAt || '—' }}</template>
              </el-table-column>
              <el-table-column label="启用" width="70">
                <template #default="{ row }">{{ row.enabled ? '是' : '否' }}</template>
              </el-table-column>
            </el-table>
          </div>

          <div class="av-panel">
            <div class="av-panel-head">
              <span>{{ reportDraft.id ? '编辑报表' : '新建报表' }}</span>
              <el-button v-if="canEdit" size="small" type="primary" :loading="saving" @click="saveReport">保存</el-button>
              <el-button v-if="canEdit" size="small" :disabled="!reportDraft.id" @click="sendReport">立即发送</el-button>
              <el-button v-if="canEdit" size="small" type="danger" :disabled="!reportDraft.id" @click="removeReport">删除</el-button>
            </div>
            <el-form :model="reportDraft" label-width="110px" size="small">
              <el-form-item label="名称"><el-input v-model="reportDraft.name" /></el-form-item>
              <el-form-item label="数据源查询">
                <el-select v-model="reportDraft.queryId" clearable filterable style="width: 100%">
                  <el-option v-for="q in queries" :key="q.id" :label="q.name || q.id" :value="q.id" />
                </el-select>
              </el-form-item>
              <el-form-item label="关联看板">
                <el-select v-model="reportDraft.dashboardId" clearable filterable style="width: 100%">
                  <el-option v-for="d in dashboards" :key="d.id" :label="d.name" :value="d.id" />
                </el-select>
              </el-form-item>
              <el-form-item label="Cron">
                <el-input v-model="reportDraft.cron" placeholder="0 8 * * *（每天 08:00）" />
              </el-form-item>
              <el-form-item label="附件格式">
                <el-select v-model="reportDraft.format" style="width: 160px">
                  <el-option label="仅摘要 text" value="text" />
                  <el-option label="CSV" value="csv" />
                  <el-option label="XLSX" value="xlsx" />
                </el-select>
              </el-form-item>
              <el-form-item label="启用"><el-switch v-model="reportDraft.enabled" /></el-form-item>
              <el-form-item label="钉钉群"><el-input v-model="reportDraft.recipients.dingtalk.group" placeholder="留空则不发钉钉" /></el-form-item>
              <el-form-item label="Webhook"><el-input v-model="reportDraft.recipients.webhook.url" placeholder="留空则用全局 BI_WEBHOOK_URL" /></el-form-item>
              <el-form-item label="邮件收件人">
                <el-input v-model="reportEmailsText" placeholder="多个地址用逗号分隔" />
              </el-form-item>
            </el-form>
          </div>
        </div>
      </el-tab-pane>

      <!-- 订阅 -->
      <el-tab-pane label="订阅" name="subs">
        <div class="av-cols">
          <div class="av-panel">
            <div class="av-panel-head"><span>订阅列表</span></div>
            <el-table :data="subs" border size="small" height="520">
              <el-table-column prop="username" label="用户" min-width="140" />
              <el-table-column prop="object_type" label="对象" width="120" />
              <el-table-column prop="object_id" label="对象 ID" min-width="180" show-overflow-tooltip />
              <el-table-column prop="channel" label="渠道" width="120" />
              <el-table-column label="操作" width="100">
                <template #default="{ row }">
                  <el-button v-if="canEdit" link type="danger" @click="removeSub(row)">删除</el-button>
                </template>
              </el-table-column>
            </el-table>
          </div>
          <div class="av-panel">
            <div class="av-panel-head"><span>新增订阅</span></div>
            <el-form :model="subDraft" label-width="100px" size="small">
              <el-form-item label="用户"><el-input v-model="subDraft.username" /></el-form-item>
              <el-form-item label="对象类型">
                <el-select v-model="subDraft.objectType" style="width: 160px">
                  <el-option label="看板 dashboard" value="dashboard" />
                  <el-option label="告警 alert" value="alert" />
                  <el-option label="报表 report" value="report" />
                </el-select>
              </el-form-item>
              <el-form-item label="对象 ID"><el-input v-model="subDraft.objectId" /></el-form-item>
              <el-form-item label="渠道">
                <el-select v-model="subDraft.channel" style="width: 160px">
                  <el-option label="钉钉" value="dingtalk" />
                  <el-option label="邮件" value="email" />
                  <el-option label="Webhook" value="webhook" />
                </el-select>
              </el-form-item>
              <el-form-item v-if="canEdit"><el-button type="primary" @click="saveSub">添加订阅</el-button></el-form-item>
            </el-form>
          </div>
        </div>
      </el-tab-pane>
    </el-tabs>
  </div>
</template>

<script setup>
import { computed, onMounted, reactive, ref } from 'vue';
import { ElMessage, ElMessageBox } from 'element-plus';
import { biApi } from './api.js';
import { useBiPerm } from './use-bi-perm.js';

const AGGS = ['last', 'max', 'min', 'avg', 'sum'];
const OPS = [
  { label: '>=', value: 'gte' }, { label: '>', value: 'gt' },
  { label: '<=', value: 'lte' }, { label: '<', value: 'lt' },
  { label: '=', value: 'eq' }, { label: '!=', value: 'ne' },
];

const { canEdit } = useBiPerm();
const tab = ref('rules');
const saving = ref(false);
const rules = ref([]);
const events = ref([]);
const reports = ref([]);
const subs = ref([]);
const queries = ref([]);
const dashboards = ref([]);
const worker = ref(null);

const emptyChannels = () => ({ dingtalk: { group: '' }, webhook: { url: '' }, email: { to: [] } });
const ruleDraft = reactive({
  id: '', name: '', queryId: '', enabled: true,
  condition: { type: 'threshold', field: '', op: 'gte', value: 0, agg: 'last', everyMinutes: 5, silenceMinutes: 30, groupBy: '' },
  channels: emptyChannels(),
});
const reportDraft = reactive({
  id: '', name: '', queryId: '', dashboardId: '', cron: '0 8 * * *', format: 'text', enabled: true,
  recipients: emptyChannels(),
});
const subDraft = reactive({ username: '', objectType: 'dashboard', objectId: '', channel: 'dingtalk' });

const emailsText = computed({
  get: () => (ruleDraft.channels.email?.to || []).join(','),
  set: (v) => { ruleDraft.channels.email = { to: String(v).split(',').map((s) => s.trim()).filter(Boolean) }; },
});
const reportEmailsText = computed({
  get: () => (reportDraft.recipients.email?.to || []).join(','),
  set: (v) => { reportDraft.recipients.email = { to: String(v).split(',').map((s) => s.trim()).filter(Boolean) }; },
});

function conditionTypeLabel(type) {
  return ({ threshold: '阈值', change: '变化', empty: '空结果' })[type] || type || '阈值';
}

async function loadAll() {
  try {
    const [rs, es, reps, ss, qs, ds] = await Promise.all([
      biApi.listAlertRules(), biApi.listAlertEvents(), biApi.listReports(),
      biApi.listSubscriptions(), biApi.listSavedQueries(), biApi.listDashboards(),
    ]);
    rules.value = rs;
    events.value = es;
    reports.value = reps;
    subs.value = ss;
    queries.value = qs;
    dashboards.value = ds;
    await loadWorker();
  } catch (e) {
    ElMessage.error(e.message || '加载告警配置失败');
  }
}

async function loadWorker() {
  try { worker.value = await biApi.workerStatus(); } catch { worker.value = { alive: false, pendingJobs: null }; }
}

async function loadEvents() {
  try { events.value = await biApi.listAlertEvents(200); } catch (e) { ElMessage.error(e.message); }
}

function newRule() {
  Object.assign(ruleDraft, {
    id: '', name: '', queryId: queries.value[0]?.id || '', enabled: true,
    condition: { type: 'threshold', field: '', op: 'gte', value: 0, agg: 'last', everyMinutes: 5, silenceMinutes: 30, groupBy: '' },
    channels: emptyChannels(),
  });
}

function loadRule(row) {
  Object.assign(ruleDraft, {
    id: row.id, name: row.name, queryId: row.queryId, enabled: row.enabled,
    condition: { ...ruleDraft.condition, ...row.condition },
    channels: { ...emptyChannels(), ...row.channels },
  });
  tab.value = 'rules';
}

async function saveRule() {
  if (!ruleDraft.name.trim() || !ruleDraft.queryId) {
    ElMessage.warning('请填写名称和数据源查询');
    return;
  }
  saving.value = true;
  try {
    const payload = {
      name: ruleDraft.name.trim(), queryId: ruleDraft.queryId, enabled: ruleDraft.enabled,
      condition: ruleDraft.condition, channels: ruleDraft.channels,
    };
    const saved = ruleDraft.id ? await biApi.updateAlertRule(ruleDraft.id, payload) : await biApi.createAlertRule(payload);
    loadRule(saved);
    rules.value = await biApi.listAlertRules();
    ElMessage.success('告警规则已保存');
  } catch (e) {
    ElMessage.error(e.message || '保存失败');
  } finally {
    saving.value = false;
  }
}

async function removeRule() {
  if (!ruleDraft.id) return;
  try {
    await ElMessageBox.confirm(`删除告警规则「${ruleDraft.name}」？`, '提示', { type: 'warning' });
    await biApi.removeAlertRule(ruleDraft.id);
    rules.value = await biApi.listAlertRules();
    newRule();
    ElMessage.success('已删除');
  } catch (e) {
    if (e !== 'cancel' && e?.message) ElMessage.error(e.message);
  }
}

async function testRule() {
  if (!ruleDraft.id) return;
  try {
    const res = await biApi.runAlertRule(ruleDraft.id);
    ElMessage.info(`检查结果：${res.hit ? '命中' : '未命中'}（值 ${res.value}）`);
    rules.value = await biApi.listAlertRules();
    await loadEvents();
  } catch (e) {
    ElMessage.error(e.message || '检查失败');
  }
}

function newReport() {
  Object.assign(reportDraft, {
    id: '', name: '', queryId: queries.value[0]?.id || '', dashboardId: '',
    cron: '0 8 * * *', format: 'text', enabled: true, recipients: emptyChannels(),
  });
}

function loadReport(row) {
  Object.assign(reportDraft, {
    id: row.id, name: row.name, queryId: row.queryId || '', dashboardId: row.dashboardId || '',
    cron: row.cron, format: row.format, enabled: row.enabled,
    recipients: { ...emptyChannels(), ...row.recipients },
  });
}

async function saveReport() {
  if (!reportDraft.name.trim() || !reportDraft.cron) {
    ElMessage.warning('请填写名称和 Cron');
    return;
  }
  saving.value = true;
  try {
    const payload = {
      name: reportDraft.name.trim(), queryId: reportDraft.queryId || '', dashboardId: reportDraft.dashboardId || '',
      cron: reportDraft.cron, format: reportDraft.format, enabled: reportDraft.enabled, recipients: reportDraft.recipients,
    };
    const saved = reportDraft.id ? await biApi.updateReport(reportDraft.id, payload) : await biApi.createReport(payload);
    loadReport(saved);
    reports.value = await biApi.listReports();
    ElMessage.success('报表已保存');
  } catch (e) {
    ElMessage.error(e.message || '保存失败');
  } finally {
    saving.value = false;
  }
}

async function sendReport() {
  if (!reportDraft.id) return;
  try {
    const res = await biApi.runReport(reportDraft.id);
    ElMessage.success(`报表已发送：${res.rowCount} 行，渠道 ${res.sent.join(',') || '无'}`);
    reports.value = await biApi.listReports();
  } catch (e) {
    ElMessage.error(e.message || '发送失败');
  }
}

async function removeReport() {
  if (!reportDraft.id) return;
  try {
    await ElMessageBox.confirm(`删除报表「${reportDraft.name}」？`, '提示', { type: 'warning' });
    await biApi.removeReport(reportDraft.id);
    reports.value = await biApi.listReports();
    newReport();
    ElMessage.success('已删除');
  } catch (e) {
    if (e !== 'cancel' && e?.message) ElMessage.error(e.message);
  }
}

async function saveSub() {
  if (!subDraft.username.trim()) {
    ElMessage.warning('请填写订阅用户');
    return;
  }
  try {
    await biApi.createSubscription({ ...subDraft });
    subs.value = await biApi.listSubscriptions();
    subDraft.username = '';
    subDraft.objectId = '';
    ElMessage.success('订阅已添加');
  } catch (e) {
    ElMessage.error(e.message || '添加失败');
  }
}

async function removeSub(row) {
  try {
    await biApi.removeSubscription(row.id);
    subs.value = await biApi.listSubscriptions();
    ElMessage.success('已删除');
  } catch (e) {
    ElMessage.error(e.message || '删除失败');
  }
}

onMounted(loadAll);
</script>

<style scoped>
.av { padding: 4px 0 24px; }
.av-bar { display: flex; align-items: flex-end; justify-content: space-between; flex-wrap: wrap; gap: 12px; }
.av-eyebrow { margin: 0 0 4px; color: var(--el-color-primary); font-size: 11px; font-weight: 700; letter-spacing: 0.14em; }
.av-title { margin: 0; font-size: 20px; font-weight: 600; }
.av-actions { display: flex; align-items: center; flex-wrap: wrap; gap: 8px; }
.av-meta { color: var(--el-text-color-secondary); font-size: 12px; }
.av-tabs { margin-top: 12px; }
.av-cols { display: grid; grid-template-columns: minmax(300px, 0.9fr) minmax(0, 1.1fr); gap: 16px; }
.av-panel { min-width: 0; padding: 14px; border: 1px solid var(--el-border-color-lighter); border-radius: 8px; background: var(--el-bg-color); }
.av-panel-head { display: flex; align-items: center; flex-wrap: wrap; gap: 8px; margin-bottom: 10px; font-size: 13px; font-weight: 600; }
code { color: var(--el-text-color-secondary); font-size: 12px; }
@media (max-width: 1100px) { .av-cols { grid-template-columns: 1fr; } }
</style>
