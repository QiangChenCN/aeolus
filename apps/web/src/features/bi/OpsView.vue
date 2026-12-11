<template>
  <div class="ov">
    <div class="ov-bar">
      <div>
        <p class="ov-eyebrow">AEOLUS BI · PHASE 9</p>
        <h1 class="ov-title">运维与性能</h1>
      </div>
      <el-tag :type="status?.ok ? 'success' : 'info'" effect="light">
        {{ status?.env || 'unknown' }} · phase {{ status?.phase || 9 }}
      </el-tag>
    </div>

    <el-tabs v-model="tab" class="ov-tabs">
      <el-tab-pane label="运行状态" name="status">
        <div class="ov-cols">
          <div class="ov-panel">
            <div class="ov-panel-head">概览</div>
            <div v-if="status" class="ov-metrics">
              <div class="ov-metric"><span>运行时长</span><b>{{ status.uptimeSeconds }}s</b></div>
              <div class="ov-metric"><span>缓存有效</span><b>{{ status.cache?.valid || 0 }}</b></div>
              <div class="ov-metric"><span>待执行任务</span><b>{{ status.queue?.pendingJobs || 0 }}</b></div>
              <div class="ov-metric"><span>预聚合规则</span><b>{{ status.preaggRules?.enabled || 0 }}</b></div>
              <div class="ov-metric"><span>24h 慢查询</span><b>{{ status.last24h?.slowQueries || 0 }}</b></div>
              <div class="ov-metric"><span>24h 查询错误</span><b>{{ status.last24h?.queryErrors || 0 }}</b></div>
            </div>
            <CodeEditor :model-value="statusJson" readonly placeholder="运行状态" />
            <div class="ov-stack">
              <el-button @click="loadStatus">刷新</el-button>
              <el-button @click="loadSlow">加载慢查询</el-button>
            </div>
          </div>
          <div class="ov-panel">
            <div class="ov-panel-head">慢查询（> 1s）</div>
            <el-table :data="slow" border size="small" height="520">
              <el-table-column prop="username" label="用户" width="120" />
              <el-table-column prop="elapsed_ms" label="耗时(ms)" width="110" align="right" />
              <el-table-column prop="row_count" label="行数" width="90" align="right" />
              <el-table-column label="时间" min-width="180">
                <template #default="{ row }">{{ formatBiTime(row.created_at) }}</template>
              </el-table-column>
            </el-table>
          </div>
        </div>
      </el-tab-pane>

      <el-tab-pane label="查询缓存" name="cache">
        <div class="ov-cols">
          <div class="ov-panel">
            <div class="ov-panel-head">缓存状态</div>
            <CodeEditor :model-value="cacheJson" readonly placeholder="缓存统计" />
            <div class="ov-stack">
              <el-button @click="loadCache">刷新</el-button>
              <el-button v-if="canAdmin" type="danger" @click="clearCache">清空缓存</el-button>
            </div>
            <el-alert type="info" :closable="false" class="ov-gap">
              缓存键包含 AST、用户、角色、数据范围与 RLS 规则；数据集/RLS 变更后自动失效。结果文件在
              <code>apps/api/runtime/bi-results</code>，库里只存引用。
            </el-alert>
          </div>
          <div v-if="canAdmin" class="ov-panel">
            <div class="ov-panel-head">按数据集失效</div>
            <el-select v-model="invalidateDatasetId" filterable style="width: 100%">
              <el-option v-for="d in datasets" :key="d.id" :label="d.name || d.id" :value="d.id" />
            </el-select>
            <div class="ov-stack"><el-button type="primary" @click="invalidateCache">失效</el-button></div>
          </div>
        </div>
      </el-tab-pane>

      <el-tab-pane label="索引建议" name="explain">
        <div class="ov-cols">
          <div class="ov-panel">
            <div class="ov-panel-head">EXPLAIN（仅 SELECT）</div>
            <CodeEditor v-model="sqlText" placeholder="SELECT * FROM delivery_history WHERE ..." />
            <div class="ov-stack"><el-button type="primary" :loading="explaining" @click="runExplain">分析</el-button></div>
            <el-alert type="warning" :closable="false" class="ov-gap">
              只生成建议，不自动创建索引；请结合实际数据量与写入成本人工决策。
            </el-alert>
          </div>
          <div class="ov-panel">
            <div class="ov-panel-head">建议</div>
            <div v-for="(line, i) in explainResult?.suggestions || []" :key="i" class="ov-line">· {{ line }}</div>
            <p v-if="!explainResult?.suggestions?.length" class="ov-dim">暂无建议。</p>
            <div class="ov-panel-head ov-gap">执行计划</div>
            <CodeEditor :model-value="planJson" readonly placeholder="EXPLAIN 结果" />
          </div>
        </div>
      </el-tab-pane>

      <el-tab-pane label="预聚合" name="preagg">
        <div class="ov-cols">
          <div class="ov-panel">
            <div class="ov-panel-head">规则</div>
            <el-table :data="rules" border size="small" height="420" highlight-current-row @row-click="editRule">
              <el-table-column prop="name" label="名称" min-width="140" />
              <el-table-column prop="datasetId" label="数据集" min-width="140" show-overflow-tooltip />
              <el-table-column prop="cron" label="Cron" width="110" />
              <el-table-column label="启用" width="80">
                <template #default="{ row }">
                  <el-switch :model-value="!!row.enabled" :disabled="!canAdmin" @change="(v) => toggleRule(row, v)" />
                </template>
              </el-table-column>
              <el-table-column label="最近运行" min-width="170">
                <template #default="{ row }">{{ formatBiTime(row.lastRunAt) }}</template>
              </el-table-column>
              <el-table-column v-if="canAdmin" label="操作" width="190" fixed="right">
                <template #default="{ row }">
                  <el-button link type="primary" @click.stop="refreshRule(row)">立即运行</el-button>
                  <el-button link type="danger" @click.stop="removeRule(row)">删除</el-button>
                </template>
              </el-table-column>
            </el-table>
            <div class="ov-panel-head ov-gap">聚合结果</div>
            <el-table :data="ruleResults" border size="small" height="220">
              <el-table-column prop="bucket" label="Bucket" min-width="180" />
              <el-table-column label="值" min-width="260">
                <template #default="{ row }">{{ row.value }}</template>
              </el-table-column>
            </el-table>
          </div>
          <div v-if="canAdmin" class="ov-panel">
            <div class="ov-panel-head">{{ ruleDraft.id ? '编辑规则' : '新建规则' }}</div>
            <el-form :model="ruleDraft" label-width="90px" size="small">
              <el-form-item label="ID"><el-input v-model="ruleDraft.id" :disabled="!!ruleDraft.id" placeholder="留空自动生成" /></el-form-item>
              <el-form-item label="名称"><el-input v-model="ruleDraft.name" /></el-form-item>
              <el-form-item label="数据集">
                <el-select v-model="ruleDraft.datasetId" filterable style="width: 100%" @change="buildAst">
                  <el-option v-for="d in datasets" :key="d.id" :label="d.name || d.id" :value="d.id" />
                </el-select>
              </el-form-item>
              <el-form-item label=" Cron"><el-input v-model="ruleDraft.cron" placeholder="0 * * * *" /></el-form-item>
            </el-form>
            <div class="ov-panel-head">语义层 AST</div>
            <CodeEditor v-model="ruleAstText" placeholder="选择数据集后自动生成，可手工调整" />
            <div class="ov-stack">
              <el-button type="primary" @click="saveRule">保存</el-button>
              <el-button @click="resetRule">清空</el-button>
            </div>
          </div>
        </div>
      </el-tab-pane>

      <el-tab-pane label="显示偏好" name="prefs">
        <div class="ov-panel">
          <div class="ov-panel-head">本地偏好（存浏览器 localStorage）</div>
          <el-form :model="prefs" label-width="110px" size="small">
            <el-form-item label="语言">
              <el-select v-model="prefs.lang" @change="setBiPref('lang', $event)">
                <el-option label="中文" value="zh-CN" />
                <el-option label="English" value="en-US" />
              </el-select>
            </el-form-item>
            <el-form-item label="时区">
              <el-select v-model="prefs.timezone" @change="setBiPref('timezone', $event)">
                <el-option label="北京时间" value="Asia/Shanghai" />
                <el-option label="UTC" value="UTC" />
                <el-option label="东京" value="Asia/Tokyo" />
              </el-select>
            </el-form-item>
            <el-form-item label="主题">
              <el-select v-model="prefs.theme" @change="setBiPref('theme', $event)">
                <el-option label="浅色" value="light" />
                <el-option label="深色" value="dark" />
              </el-select>
            </el-form-item>
          </el-form>
          <p class="ov-dim">当前时间显示：{{ formatBiTime(new Date()) }}</p>
          <el-button @click="resetBiPrefs">恢复默认</el-button>
        </div>
      </el-tab-pane>
    </el-tabs>
  </div>
</template>

<script setup>
import { computed, onMounted, reactive, ref, watch } from 'vue';
import { ElMessage, ElMessageBox } from 'element-plus';
import { biApi } from './api.js';
import { useBiPerm } from './use-bi-perm.js';
import { biPrefs, setBiPref, resetBiPrefs, formatBiTime } from './use-bi-prefs.js';
import CodeEditor from './CodeEditor.vue';

const { canAdmin } = useBiPerm();
const tab = ref('status');
const prefs = biPrefs;
const status = ref(null);
const slow = ref([]);
const cache = ref(null);
const datasets = ref([]);
const rules = ref([]);
const ruleResults = ref([]);
const sqlText = ref('SELECT * FROM delivery_history LIMIT 10');
const explainResult = ref(null);
const explaining = ref(false);
const invalidateDatasetId = ref('');

const ruleDraft = reactive({ id: '', name: '', datasetId: '', cron: '0 * * * *' });
const ruleAstText = ref('');

const statusJson = computed(() => (status.value ? JSON.stringify(status.value, null, 2) : ''));
const cacheJson = computed(() => (cache.value ? JSON.stringify(cache.value, null, 2) : ''));
const planJson = computed(() => (explainResult.value ? JSON.stringify(explainResult.value.plan, null, 2) : ''));

async function loadStatus() {
  try { status.value = await biApi.opsStatus(); } catch (e) { ElMessage.error(e.message || '加载状态失败'); }
}

async function loadSlow() {
  try { slow.value = await biApi.slowQueries(); } catch (e) { ElMessage.error(e.message || '加载慢查询失败'); }
}

async function loadCache() {
  try { cache.value = await biApi.cacheStats(); } catch (e) { ElMessage.error(e.message || '加载缓存状态失败'); }
}

async function clearCache() {
  try {
    const res = await biApi.clearCache();
    await loadCache();
    ElMessage.success(`已清理 ${res.removed} 条`);
  } catch (e) { ElMessage.error(e.message || '清理失败'); }
}

async function invalidateCache() {
  if (!invalidateDatasetId.value) { ElMessage.warning('请选择数据集'); return; }
  try {
    const res = await biApi.invalidateCache(invalidateDatasetId.value);
    ElMessage.success(`已失效 ${res.removed} 条缓存`);
    await loadCache();
  } catch (e) { ElMessage.error(e.message || '操作失败'); }
}

async function runExplain() {
  explaining.value = true;
  try { explainResult.value = await biApi.explainSql(sqlText.value); }
  catch (e) { ElMessage.error(e.message || '分析失败'); }
  finally { explaining.value = false; }
}

async function loadRules() {
  try { rules.value = await biApi.listPreaggRules(); } catch (e) { ElMessage.error(e.message || '加载规则失败'); }
}

function buildAst() {
  const ds = datasets.value.find((d) => d.id === ruleDraft.datasetId);
  const fields = ds?.fields || [];
  const dim = fields.find((f) => f.kind === 'dimension' && !/raw|json|payload/i.test(f.name));
  const metric = fields.find((f) => f.kind === 'metric' && /int|num|float|decimal/i.test(f.dataType || '')) || fields.find((f) => f.kind === 'metric');
  const ast = {
    datasetId: ruleDraft.datasetId,
    dimensions: dim ? [dim.name] : [],
    metrics: metric ? [{ field: metric.name, agg: metric.agg || 'sum', alias: 'metric_value' }] : [],
    filters: [],
    sort: [],
    limit: 1000,
    offset: 0,
  };
  ruleAstText.value = JSON.stringify(ast, null, 2);
}

function editRule(row) {
  ruleDraft.id = row.id;
  ruleDraft.name = row.name;
  ruleDraft.datasetId = row.datasetId;
  ruleDraft.cron = row.cron;
  ruleAstText.value = JSON.stringify(row.ast, null, 2);
  void loadRuleResults(row.id);
}

function resetRule() {
  ruleDraft.id = '';
  ruleDraft.name = '';
  ruleDraft.datasetId = '';
  ruleDraft.cron = '0 * * * *';
  ruleAstText.value = '';
  ruleResults.value = [];
}

async function loadRuleResults(id) {
  try { ruleResults.value = await biApi.preaggResults(id); } catch (e) { ElMessage.error(e.message || '加载结果失败'); }
}

async function saveRule() {
  let ast;
  try { ast = JSON.parse(ruleAstText.value); }
  catch (e) { ElMessage.error(`AST 不是合法 JSON：${e.message}`); return; }
  try {
    const body = { ...ruleDraft, ast };
    if (ruleDraft.id) await biApi.updatePreaggRule(ruleDraft.id, body);
    else await biApi.createPreaggRule(body);
    await loadRules();
    resetRule();
    ElMessage.success('规则已保存');
  } catch (e) { ElMessage.error(e.message || '保存失败'); }
}

async function toggleRule(row, enabled) {
  try {
    await biApi.togglePreaggRule(row.id, enabled);
    await loadRules();
  } catch (e) { ElMessage.error(e.message || '操作失败'); }
}

async function refreshRule(row) {
  try {
    const res = await biApi.refreshPreaggRule(row.id);
    await loadRules();
    await loadRuleResults(row.id);
    ElMessage.success(`刷新完成：${res.buckets} 个 bucket，${res.elapsedMs}ms`);
  } catch (e) { ElMessage.error(e.message || '刷新失败'); }
}

async function removeRule(row) {
  try {
    await ElMessageBox.confirm(`删除规则「${row.name}」？`, '提示', { type: 'warning' });
    await biApi.removePreaggRule(row.id);
    await loadRules();
    if (ruleDraft.id === row.id) resetRule();
  } catch (e) { if (e !== 'cancel' && e?.message) ElMessage.error(e.message); }
}

function loadCurrent() {
  const map = { status: () => { void loadStatus(); void loadSlow(); }, cache: loadCache, preagg: loadRules };
  (map[tab.value] || (() => Promise.resolve()))();
}

watch(tab, () => loadCurrent());
onMounted(async () => {
  loadCurrent();
  try {
    datasets.value = await biApi.listDatasets();
    invalidateDatasetId.value = datasets.value[0]?.id || '';
  } catch { /* 数据集加载失败不阻塞运维页 */ }
});
</script>

<style scoped>
.ov { padding: 4px 0 24px; }
.ov-bar { display: flex; align-items: flex-end; justify-content: space-between; gap: 12px; }
.ov-eyebrow { margin: 0 0 4px; color: var(--el-color-primary); font-size: 11px; font-weight: 700; letter-spacing: 0.14em; }
.ov-title { margin: 0; font-size: 20px; font-weight: 600; }
.ov-tabs { margin-top: 12px; }
.ov-cols { display: grid; grid-template-columns: minmax(0, 1fr) minmax(0, 1fr); gap: 16px; }
.ov-panel { min-width: 0; padding: 14px; border: 1px solid var(--el-border-color-lighter); border-radius: 8px; background: var(--el-bg-color); }
.ov-panel + .ov-panel { margin-top: 14px; }
.ov-cols > .ov-panel + .ov-panel { margin-top: 0; }
.ov-panel-head { margin-bottom: 10px; font-size: 13px; font-weight: 600; }
.ov-gap { margin-top: 12px; }
.ov-metrics { display: grid; grid-template-columns: repeat(3, 1fr); gap: 8px; margin-bottom: 12px; }
.ov-metric { padding: 10px; border-radius: 6px; background: var(--el-fill-color-light); }
.ov-metric span { display: block; color: var(--el-text-color-secondary); font-size: 11px; }
.ov-metric b { font-size: 16px; }
.ov-line { margin: 4px 0; font-size: 12px; }
.ov-dim { color: var(--el-text-color-secondary); font-size: 12px; line-height: 1.6; }
.ov-stack { display: flex; flex-wrap: wrap; gap: 8px; margin-top: 10px; }
code { color: var(--el-color-primary); }
@media (max-width: 1200px) { .ov-cols { grid-template-columns: 1fr; } }
</style>
