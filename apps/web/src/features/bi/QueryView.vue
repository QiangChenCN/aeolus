<template>
  <div class="qv">
    <el-tabs v-model="tab">
      <!-- 构建器 -->
      <el-tab-pane label="查询构建器" name="builder">
        <QueryBuilder :datasets="datasets" :initial-ast="initialAst" :loading="running" @run="onRun" />
        <div class="qv-actions">
          <el-button :loading="running" @click="rerun">重新运行</el-button>
          <el-button v-if="canEdit" :disabled="!result" @click="saveCurrent">保存为查询</el-button>
          <el-button :disabled="!lastQueryId" @click="toCharts">生成图表</el-button>
          <el-button :disabled="!result" @click="doExport('csv')">导出 CSV</el-button>
          <el-button :disabled="!result" @click="doExport('xlsx')">导出 XLSX</el-button>
        </div>
        <DataTable v-bind="resultProps" :loading="running" />
      </el-tab-pane>

      <!-- 只读 SQL -->
      <el-tab-pane v-if="canAdmin" label="SQL 编辑器" name="sql">
        <el-alert type="info" :closable="false" show-icon class="qv-alert">
          原生 SQL 只允许 SELECT / WITH，强制只读账号、5 秒超时与 10000 行封顶，所有语句写入审计。
        </el-alert>
        <CodeEditor v-model="sql" />
        <div class="qv-actions">
          <el-button type="primary" :loading="running" @click="runSql">执行 SQL</el-button>
        </div>
        <DataTable v-bind="resultProps" :loading="running" />
      </el-tab-pane>

      <!-- 保存的查询 -->
      <el-tab-pane label="保存的查询" name="saved">
        <div class="qv-actions">
          <el-button @click="loadSaved">刷新</el-button>
        </div>
        <el-table :data="savedQueries" border size="small">
          <el-table-column prop="name" label="名称" min-width="180" />
          <el-table-column prop="owner" label="创建人" width="120" />
          <el-table-column prop="updated_at" label="更新时间" min-width="170" />
          <el-table-column label="操作" width="340" fixed="right">
            <template #default="{ row }">
              <el-button link type="primary" @click="openSaved(row)">打开</el-button>
              <el-button link type="primary" @click="runSaved(row)">运行</el-button>
              <el-button v-if="canEdit" link type="primary" @click="shareSaved(row)">分享</el-button>
              <el-button v-if="canEdit" link type="danger" @click="removeSaved(row)">删除</el-button>
            </template>
          </el-table-column>
        </el-table>
        <el-alert v-if="shareToken" type="success" :closable="false" class="qv-alert">
          分享链接：{{ shareUrl }}
          <el-button link type="primary" @click="copyShare">复制</el-button>
        </el-alert>
      </el-tab-pane>

      <!-- SQL 片段 -->
      <el-tab-pane v-if="canEdit" label="SQL 片段" name="snippets">
        <div class="qv-actions">
          <el-button type="primary" @click="openSnippet()">新建片段</el-button>
        </div>
        <el-table :data="snippets" border size="small">
          <el-table-column prop="name" label="名称" min-width="180" />
          <el-table-column prop="folder" label="目录" width="140" />
          <el-table-column prop="owner" label="创建人" width="120" />
          <el-table-column label="操作" width="180" fixed="right">
            <template #default="{ row }">
              <el-button link type="primary" @click="openSnippet(row)">编辑</el-button>
              <el-button link type="danger" @click="removeSnippetRow(row)">删除</el-button>
            </template>
          </el-table-column>
        </el-table>
      </el-tab-pane>

      <!-- 历史 -->
      <el-tab-pane label="查询历史" name="history">
        <div class="qv-actions">
          <el-button @click="loadHistory">刷新</el-button>
        </div>
        <el-table :data="history" border size="small">
          <el-table-column prop="created_at" label="时间" min-width="180" />
          <el-table-column prop="username" label="用户" width="120" />
          <el-table-column label="数据集" min-width="180">
            <template #default="{ row }">{{ row.ast?.datasetId || '—' }}</template>
          </el-table-column>
          <el-table-column prop="row_count" label="行数" width="90" />
          <el-table-column prop="elapsed_ms" label="耗时(ms)" width="100" />
        </el-table>
      </el-tab-pane>

      <!-- 表计算 -->
      <el-tab-pane label="表计算" name="calc">
        <el-alert type="info" :closable="false" show-icon class="qv-alert">
          对当前查询结果做窗口 / 透视 / 聚合，计算在 Python 8900 执行；数据权限在 Nest 与 Python 双重裁决。
        </el-alert>
        <el-form :model="calc" inline size="small">
          <el-form-item label="类型">
            <el-select v-model="calc.type" style="width: 130px">
              <el-option label="聚合" value="aggregate" />
              <el-option label="透视" value="pivot" />
              <el-option label="窗口" value="window" />
            </el-select>
          </el-form-item>
          <el-form-item v-if="calc.type === 'aggregate'" label="分组字段">
            <el-select v-model="calc.groupBy" multiple filterable style="width: 240px">
              <el-option v-for="c in resultColumns" :key="c.name" :label="c.label" :value="c.name" />
            </el-select>
          </el-form-item>
          <el-form-item v-if="calc.type === 'aggregate'" label="聚合">
            <el-select v-model="calc.metric.agg" style="width: 120px">
              <el-option v-for="a in AGGS" :key="a" :label="a" :value="a" />
            </el-select>
            <el-select v-model="calc.metric.field" filterable style="width: 180px">
              <el-option v-for="c in resultColumns" :key="c.name" :label="c.label" :value="c.name" />
            </el-select>
          </el-form-item>
          <template v-if="calc.type === 'pivot'">
            <el-form-item label="行字段">
              <el-select v-model="calc.rowFields" multiple filterable style="width: 220px">
                <el-option v-for="c in resultColumns" :key="c.name" :label="c.label" :value="c.name" />
              </el-select>
            </el-form-item>
            <el-form-item label="列字段">
              <el-select v-model="calc.colField" filterable style="width: 160px">
                <el-option v-for="c in resultColumns" :key="c.name" :label="c.label" :value="c.name" />
              </el-select>
            </el-form-item>
            <el-form-item label="值字段">
              <el-select v-model="calc.valueField" filterable style="width: 160px">
                <el-option v-for="c in resultColumns" :key="c.name" :label="c.label" :value="c.name" />
              </el-select>
            </el-form-item>
          </template>
          <template v-if="calc.type === 'window'">
            <el-form-item label="分区">
              <el-select v-model="calc.partitionBy" multiple filterable style="width: 220px">
                <el-option v-for="c in resultColumns" :key="c.name" :label="c.label" :value="c.name" />
              </el-select>
            </el-form-item>
            <el-form-item label="排序">
              <el-select v-model="calc.orderBy" multiple filterable style="width: 220px">
                <el-option v-for="c in resultColumns" :key="c.name" :label="c.label" :value="c.name" />
              </el-select>
            </el-form-item>
            <el-form-item label="函数">
              <el-select v-model="calc.fn" style="width: 140px">
                <el-option label="row_number" value="row_number" />
                <el-option label="rank" value="rank" />
                <el-option label="cum_sum" value="cum_sum" />
                <el-option label="moving_avg" value="moving_avg" />
              </el-select>
            </el-form-item>
          </template>
          <el-form-item>
            <el-button type="primary" :loading="calculating" :disabled="!result?.rows?.length" @click="runCalc">计算</el-button>
          </el-form-item>
        </el-form>
        <DataTable
          v-if="calcResult"
          :columns="calcResult.columns.map((n) => ({ name: n, label: n }))"
          :rows="calcResult.rows"
          :total="calcResult.rows.length"
        />
      </el-tab-pane>

      <!-- 行级安全 -->
      <el-tab-pane v-if="canAdmin" label="行级安全" name="rls">
        <div class="qv-actions">
          <el-button @click="loadRls">刷新</el-button>
        </div>
        <el-form :model="rlsForm" inline size="small">
          <el-form-item label="数据集">
            <el-select v-model="rlsForm.datasetId" filterable style="width: 240px">
              <el-option v-for="d in datasets" :key="d.id" :label="d.name" :value="d.id" />
            </el-select>
          </el-form-item>
          <el-form-item label="字段"><el-input v-model="rlsForm.field" style="width: 150px" /></el-form-item>
          <el-form-item label="操作">
            <el-select v-model="rlsForm.op" style="width: 120px">
              <el-option v-for="op in OPS" :key="op" :label="op" :value="op" />
            </el-select>
          </el-form-item>
          <el-form-item label="值表达式"><el-input v-model="rlsForm.valueExpr" style="width: 220px" placeholder="@user / a,b / *" /></el-form-item>
          <el-form-item><el-button type="primary" @click="createRls">添加规则</el-button></el-form-item>
        </el-form>
        <el-table :data="rlsRules" border size="small">
          <el-table-column prop="dataset_id" label="数据集 ID" min-width="220" />
          <el-table-column prop="field" label="字段" width="140" />
          <el-table-column prop="op" label="操作" width="110" />
          <el-table-column prop="value_expr" label="表达式" min-width="180" />
          <el-table-column label="操作" width="90">
            <template #default="{ row }">
              <el-button link type="danger" @click="removeRlsRow(row)">删除</el-button>
            </template>
          </el-table-column>
        </el-table>
      </el-tab-pane>
    </el-tabs>

    <el-dialog v-model="snippetVisible" title="SQL 片段" width="640px">
      <el-form :model="snippetForm" label-width="80px" size="small">
        <el-form-item label="名称"><el-input v-model="snippetForm.name" /></el-form-item>
        <el-form-item label="目录"><el-input v-model="snippetForm.folder" placeholder="/" /></el-form-item>
        <el-form-item label="内容">
          <CodeEditor v-model="snippetForm.content" placeholder="SELECT ..." />
        </el-form-item>
      </el-form>
      <template #footer>
        <el-button @click="snippetVisible = false">取消</el-button>
        <el-button type="primary" @click="saveSnippetRow">保存</el-button>
      </template>
    </el-dialog>
  </div>
</template>

<script setup>
import { computed, onMounted, reactive, ref } from 'vue';
import { useRoute, useRouter } from 'vue-router';
import { ElMessage, ElMessageBox } from 'element-plus';
import { biApi } from './api.js';
import { useBiPerm } from './use-bi-perm.js';
import QueryBuilder from './QueryBuilder.vue';
import DataTable from './DataTable.vue';
import CodeEditor from './CodeEditor.vue';

const AGGS = ['sum', 'avg', 'count', 'count_distinct', 'min', 'max', 'median'];
const OPS = ['eq', 'ne', 'gt', 'gte', 'lt', 'lte', 'in', 'not_in', 'like', 'is_null', 'not_null', 'between'];

const router = useRouter();
const route = useRoute();
const { canEdit, canAdmin } = useBiPerm();
const tab = ref('builder');
const datasets = ref([]);
const result = ref(null);
const lastAst = ref(null);
const lastQueryId = ref(null);
const initialAst = ref(null);
const running = ref(false);
const sql = ref('');
const savedQueries = ref([]);
const snippets = ref([]);
const history = ref([]);
const shareToken = ref('');
const calculating = ref(false);
const calcResult = ref(null);
const rlsRules = ref([]);

const calc = reactive({
  type: 'aggregate', groupBy: [], metric: { field: '', agg: 'count' },
  rowFields: [], colField: '', valueField: '',
  partitionBy: [], orderBy: [], fn: 'row_number', field: '', alias: 'calc_value', size: 3,
});
const rlsForm = reactive({ datasetId: '', field: '', op: 'eq', valueExpr: '' });
const snippetVisible = ref(false);
const snippetForm = reactive({ id: '', name: '', folder: '/', content: '' });

const resultProps = computed(() => ({
  columns: result.value?.columns || [],
  rows: result.value?.rows || [],
  total: result.value?.total || 0,
  elapsedMs: result.value?.elapsedMs ?? null,
  truncated: !!result.value?.truncated,
}));
const resultColumns = computed(() => result.value?.columns || []);
const shareUrl = computed(() =>
  shareToken.value ? `${window.location.origin}/bi?share=${shareToken.value}` : '',
);

async function loadBase() {
  try {
    datasets.value = await biApi.listDatasets();
    if (!rlsForm.datasetId && datasets.value.length) rlsForm.datasetId = datasets.value[0].id;
  } catch (e) {
    ElMessage.error(e.message || '加载数据集失败');
  }
}

async function onRun(payload) {
  running.value = true;
  try {
    result.value = await biApi.runQuery(payload);
    lastAst.value = payload.ast;
    lastQueryId.value = payload.queryId || null;
    calcResult.value = null;
  } catch (e) {
    ElMessage.error(e.message || '查询失败');
  } finally {
    running.value = false;
  }
}

function rerun() {
  if (lastAst.value) onRun({ ast: lastAst.value, queryId: lastQueryId.value });
  else ElMessage.warning('请先运行一次查询');
}

function toCharts() {
  if (lastQueryId.value) router.push({ path: '/bi/charts', query: { queryId: lastQueryId.value } });
}

async function runSql() {
  if (!sql.value.trim()) return;
  running.value = true;
  try {
    result.value = await biApi.runSql(sql.value.trim());
    calcResult.value = null;
  } catch (e) {
    ElMessage.error(e.message || 'SQL 执行失败');
  } finally {
    running.value = false;
  }
}

async function doExport(format) {
  if (!lastAst.value) {
    ElMessage.warning('请先运行一次构建器查询');
    return;
  }
  try {
    await biApi.exportQuery(
      { ast: lastAst.value, queryId: lastQueryId.value, format },
      `bi_query_${Date.now()}.${format}`,
    );
  } catch (e) {
    ElMessage.error(e.message || '导出失败');
  }
}

async function saveCurrent() {
  if (!lastAst.value) return;
  try {
    const { value } = await ElMessageBox.prompt('查询名称', '保存查询', { inputValue: '未命名查询' });
    await biApi.saveQuery({ name: value, ast: lastAst.value });
    ElMessage.success('已保存');
    await loadSaved();
  } catch (e) {
    if (e !== 'cancel' && e?.message) ElMessage.error(e.message);
  }
}

async function loadSaved() {
  try { savedQueries.value = await biApi.listSavedQueries(); } catch (e) { ElMessage.error(e.message); }
}

function applyDrilldown() {
  const queryId = String(route.query.queryId || '');
  if (!queryId) return;
  const q = savedQueries.value.find((item) => item.id === queryId);
  if (!q) return;
  const ast = JSON.parse(JSON.stringify(q.ast || {}));
  const field = String(route.query.filterField || '');
  const raw = route.query.filterValue;
  if (field && raw !== undefined) {
    const text = String(raw);
    const value = /^-?\d+(\.\d+)?$/.test(text) ? Number(text) : text;
    ast.filters = [...(ast.filters || []), { field, op: 'eq', value }];
  }
  initialAst.value = ast;
  tab.value = 'builder';
  if (field) ElMessage.info(`已从看板下钻：${field} = ${raw}`);
}

function openSaved(row) {
  initialAst.value = JSON.parse(JSON.stringify(row.ast));
  tab.value = 'builder';
}

async function runSaved(row) {
  try {
    result.value = row.share_token
      ? await biApi.runSharedQuery(row.share_token)
      : await biApi.runQuery({ ast: row.ast, queryId: row.id });
    lastAst.value = row.ast;
    lastQueryId.value = row.id;
    tab.value = 'builder';
  } catch (e) {
    ElMessage.error(e.message || '运行失败');
  }
}

async function shareSaved(row) {
  try {
    const res = await biApi.shareQuery(row.id);
    shareToken.value = res.token;
    await loadSaved();
    ElMessage.success('分享链接已生成');
  } catch (e) {
    ElMessage.error(e.message || '分享失败');
  }
}

async function copyShare() {
  try {
    await navigator.clipboard.writeText(shareUrl.value);
    ElMessage.success('已复制');
  } catch {
    ElMessage.warning('复制失败，请手动选择');
  }
}

async function removeSaved(row) {
  try {
    await ElMessageBox.confirm(`删除查询「${row.name}」？`, '提示', { type: 'warning' });
    await biApi.removeSavedQuery(row.id);
    await loadSaved();
  } catch (e) {
    if (e !== 'cancel' && e?.message) ElMessage.error(e.message);
  }
}

async function loadSnippets() {
  try { snippets.value = await biApi.listSnippets(); } catch (e) { ElMessage.error(e.message); }
}

function openSnippet(row) {
  Object.assign(snippetForm, row ? { id: row.id, name: row.name, folder: row.folder, content: row.content } : { id: '', name: '', folder: '/', content: '' });
  snippetVisible.value = true;
}

async function saveSnippetRow() {
  try {
    await biApi.saveSnippet(snippetForm);
    snippetVisible.value = false;
    await loadSnippets();
    ElMessage.success('已保存');
  } catch (e) {
    ElMessage.error(e.message || '保存失败');
  }
}

async function removeSnippetRow(row) {
  try {
    await ElMessageBox.confirm(`删除片段「${row.name}」？`, '提示', { type: 'warning' });
    await biApi.removeSnippet(row.id);
    await loadSnippets();
  } catch (e) {
    if (e !== 'cancel' && e?.message) ElMessage.error(e.message);
  }
}

async function loadHistory() {
  try { history.value = await biApi.queryHistory(100); } catch (e) { ElMessage.error(e.message); }
}

async function runCalc() {
  calculating.value = true;
  try {
    const config = { type: calc.type };
    if (calc.type === 'aggregate') {
      config.groupBy = calc.groupBy;
      config.metrics = [{ ...calc.metric }];
    } else if (calc.type === 'pivot') {
      config.rowFields = calc.rowFields;
      config.colField = calc.colField;
      config.valueField = calc.valueField;
      config.agg = calc.metric.agg;
    } else {
      config.partitionBy = calc.partitionBy;
      config.orderBy = calc.orderBy;
      config.fn = calc.fn;
      config.field = calc.field;
      config.alias = calc.alias;
      config.size = calc.size;
    }
    calcResult.value = await biApi.tableCalc({ rows: result.value.rows, config });
  } catch (e) {
    ElMessage.error(e.message || '表计算失败');
  } finally {
    calculating.value = false;
  }
}

async function loadRls() {
  try { rlsRules.value = await biApi.listRls(); } catch (e) { ElMessage.error(e.message); }
}

async function createRls() {
  try {
    await biApi.createRls({ ...rlsForm });
    ElMessage.success('已添加');
    await loadRls();
  } catch (e) {
    ElMessage.error(e.message || '添加失败');
  }
}

async function removeRlsRow(row) {
  try {
    await biApi.removeRls(row.id);
    await loadRls();
  } catch (e) {
    ElMessage.error(e.message || '删除失败');
  }
}

onMounted(() => {
  loadBase();
  loadSaved().then(applyDrilldown);
  if (canEdit.value) loadSnippets();
  loadHistory();
  if (canAdmin.value) loadRls();
  const token = new URLSearchParams(window.location.search).get('share');
  if (token) {
    biApi.getSharedQuery(token).then((q) => { initialAst.value = q.ast; tab.value = 'builder'; }).catch((e) => ElMessage.error(e.message));
  }
});
</script>

<style scoped>
.qv-actions {
  display: flex;
  gap: 8px;
  margin: 10px 0;
}

.qv-alert {
  margin-bottom: 12px;
}
</style>
