<template>
  <div class="ds-page">
    <header class="ds-head">
      <div class="ds-head-main">
        <h1 class="ds-title">数据源</h1>
        <p class="ds-desc">管理 BI 使用的数据库连接。连接凭据由后端环境变量提供，前端不接触数据库密码。</p>
      </div>
      <div class="ds-actions">
        <el-button :loading="loading" @click="load">
          <el-icon><Refresh /></el-icon>
          <span>刷新</span>
        </el-button>
        <el-button v-if="canAdmin" type="primary" @click="openCreate">
          <el-icon><Plus /></el-icon>
          <span>新建数据源</span>
        </el-button>
      </div>
    </header>

    <section class="ds-overview" aria-label="数据源概览">
      <div class="ds-metric">
        <span class="ds-metric-label">数据源总数</span>
        <strong class="ds-metric-value">{{ rows.length }}</strong>
      </div>
      <div class="ds-metric">
        <span class="ds-metric-label">启用中</span>
        <strong class="ds-metric-value ds-metric-value--ok">{{ activeCount }}</strong>
      </div>
      <div class="ds-metric">
        <span class="ds-metric-label">已停用</span>
        <strong class="ds-metric-value ds-metric-value--muted">{{ disabledCount }}</strong>
      </div>
    </section>

    <div class="ds-filters">
      <el-input v-model="keyword" placeholder="搜索名称 / Schema / 创建人" clearable class="ds-search">
        <template #prefix><el-icon><Search /></el-icon></template>
      </el-input>
      <el-select v-model="statusFilter" class="ds-status-filter">
        <el-option label="全部状态" value="" />
        <el-option label="启用" value="active" />
        <el-option label="停用" value="disabled" />
      </el-select>
      <span class="ds-result-count">共 {{ filteredRows.length }} / {{ rows.length }} 条</span>
    </div>

    <el-table
      :data="filteredRows"
      v-loading="loading"
      class="ds-table"
      row-key="id"
      empty-text="暂无匹配的数据源"
    >
      <el-table-column label="名称" min-width="240">
        <template #default="{ row }">
          <div class="ds-name-cell">
            <span class="ds-name">{{ row.name }}</span>
            <span class="ds-name-meta">Schema {{ row.config?.schema || '默认' }} · {{ row.owner || '—' }}</span>
          </div>
        </template>
      </el-table-column>
      <el-table-column label="类型" width="140">
        <template #default="{ row }">
          <span class="ds-type"><el-icon><Coin /></el-icon>{{ typeLabel(row.type) }}</span>
        </template>
      </el-table-column>
      <el-table-column label="状态" width="110">
        <template #default="{ row }">
          <span class="ds-status" :class="{ 'is-active': row.status === 'active' }">{{ statusLabel(row.status) }}</span>
        </template>
      </el-table-column>
      <el-table-column label="最近更新" min-width="180">
        <template #default="{ row }"><span class="ds-time">{{ formatBiTime(row.updated_at) }}</span></template>
      </el-table-column>
      <el-table-column label="操作" width="300" fixed="right">
        <template #default="{ row }">
          <div class="ds-actions-row">
            <el-button v-if="canAdmin" link type="primary" size="small" :loading="testingId === row.id" @click="testConn(row)">
              <el-icon v-if="testingId !== row.id"><Connection /></el-icon><span>测试</span>
            </el-button>
            <el-button v-if="canAdmin" link type="primary" size="small" :loading="scanningId === row.id" @click="scan(row)">
              <el-icon v-if="scanningId !== row.id"><Search /></el-icon><span>扫描</span>
            </el-button>
            <el-button v-if="canAdmin" link type="primary" size="small" @click="openEdit(row)">
              <el-icon><Edit /></el-icon><span>编辑</span>
            </el-button>
            <el-button v-if="canAdmin" link type="danger" size="small" @click="remove(row)">
              <el-icon><Delete /></el-icon><span>删除</span>
            </el-button>
          </div>
        </template>
      </el-table-column>
    </el-table>

    <el-dialog
      v-model="formVisible"
      :title="editing ? '编辑数据源' : '新建数据源'"
      width="min(560px, 94vw)"
      align-center
      destroy-on-close
    >
      <el-form ref="formRef" :model="form" :rules="formRules" label-width="96px">
        <el-form-item label="名称" prop="name">
          <el-input v-model="form.name" placeholder="例如：Aeolus 主库" maxlength="40" show-word-limit />
        </el-form-item>
        <el-form-item label="类型">
          <div class="ds-form-readonly">
            PostgreSQL
            <span class="ds-form-hint">当前仅支持 PostgreSQL</span>
          </div>
        </el-form-item>
        <el-form-item label="Schema">
          <el-input v-model="form.schema" placeholder="留空使用默认 schema（通常 public）" />
          <div class="ds-form-help">仅限定元数据扫描范围，不会暴露或修改数据库凭据。</div>
        </el-form-item>
        <el-form-item label="状态">
          <el-select v-model="form.status" style="width: 100%">
            <el-option label="启用" value="active" />
            <el-option label="停用" value="disabled" />
          </el-select>
        </el-form-item>
      </el-form>
      <template #footer>
        <el-button @click="formVisible = false">取消</el-button>
        <el-button v-if="canAdmin" type="primary" :loading="saving" @click="save">保存</el-button>
      </template>
    </el-dialog>

    <el-dialog
      v-model="schemaVisible"
      :title="`Schema 扫描 · ${schemaDsName || '数据源'}`"
      width="min(1080px, 96vw)"
      top="5vh"
      destroy-on-close
    >
      <div v-loading="schemaLoading" class="ds-schema">
        <div class="ds-schema-list">
          <div class="ds-panel-head">
            <span>表 / 视图</span>
            <span class="ds-count">{{ schemaTables.length }}</span>
          </div>
          <el-input v-model="tableFilter" placeholder="过滤表名 / 中文名" clearable class="ds-filter" />
          <div class="ds-table-list">
            <div
              v-for="t in filteredTables"
              :key="t.name"
              class="ds-table-item"
              :class="{ active: t.name === currentTable }"
              @click="pickTable(t.name)"
            >
              <span class="ds-table-name">{{ t.label || t.name }}</span>
              <span v-if="t.label && t.label !== t.name" class="ds-table-meta">{{ t.name }}</span>
            </div>
            <el-empty v-if="!filteredTables.length" description="没有匹配的表" :image-size="60" />
          </div>
        </div>
        <div v-loading="columnsLoading" class="ds-schema-detail">
          <template v-if="currentTable">
            <div class="ds-detail-head">
              <div>
                <div class="ds-detail-title">{{ currentTableLabel }}</div>
                <div class="ds-detail-meta">{{ currentTable }} · {{ currentKindLabel }} · {{ columns.length }} 个字段</div>
              </div>
              <el-button size="small" :loading="previewing" @click="preview">
                <el-icon><View /></el-icon><span>预览 10 行</span>
              </el-button>
            </div>
            <el-table :data="columns" height="320" size="small" class="ds-field-table">
              <el-table-column prop="name" label="字段名" min-width="180" show-overflow-tooltip />
              <el-table-column prop="label" label="中文标签" min-width="160" show-overflow-tooltip />
              <el-table-column prop="dataType" label="类型" width="130" show-overflow-tooltip />
              <el-table-column label="推荐类型" width="100">
                <template #default="{ row }">{{ row.suggestedKind || '—' }}</template>
              </el-table-column>
              <el-table-column label="可空" width="70">
                <template #default="{ row }">{{ row.nullable ? '是' : '否' }}</template>
              </el-table-column>
            </el-table>
            <template v-if="sampleRows.length">
              <div class="ds-subhead">样本数据（最多 10 行）</div>
              <el-table :data="sampleRows" height="180" size="small" class="ds-sample">
                <el-table-column
                  v-for="key in sampleColumns"
                  :key="key"
                  :prop="key"
                  :label="key"
                  min-width="140"
                  show-overflow-tooltip
                />
              </el-table>
            </template>
            <el-empty v-else-if="previewed" description="该表暂无数据" :image-size="60" />
          </template>
          <el-empty v-else description="从左侧选择一张表查看字段" :image-size="80" />
        </div>
      </div>
    </el-dialog>
  </div>
</template>

<script setup>
import { computed, nextTick, onMounted, ref } from 'vue';
import { ElMessage, ElMessageBox } from 'element-plus';
import { biApi } from './api.js';
import { useBiPerm } from './use-bi-perm.js';
import { formatBiTime } from './use-bi-prefs.js';

const { canAdmin } = useBiPerm();

const rows = ref([]);
const loading = ref(false);
const saving = ref(false);
const keyword = ref('');
const statusFilter = ref('');
const testingId = ref('');
const scanningId = ref('');

const formVisible = ref(false);
const editing = ref(false);
const formRef = ref(null);
const form = ref({ id: '', name: '', schema: '', status: 'active' });
const formRules = {
  name: [{ required: true, message: '请填写数据源名称', trigger: 'blur' }],
};

const schemaVisible = ref(false);
const schemaLoading = ref(false);
const columnsLoading = ref(false);
const previewing = ref(false);
const previewed = ref(false);
const schemaTables = ref([]);
const tableFilter = ref('');
const currentTable = ref('');
const columns = ref([]);
const sampleRows = ref([]);
const schemaDsName = ref('');
let schemaDsId = '';

function typeLabel(type) {
  return type === 'postgresql' ? 'PostgreSQL' : type || '—';
}

function statusLabel(status) {
  return status === 'active' ? '启用' : '停用';
}

const filteredRows = computed(() => {
  const q = String(keyword.value || '').trim().toLowerCase();
  return rows.value.filter((row) => {
    if (statusFilter.value && row.status !== statusFilter.value) return false;
    if (!q) return true;
    return [row.name, row.config?.schema, row.owner, typeLabel(row.type)]
      .some((v) => String(v || '').toLowerCase().includes(q));
  });
});
const activeCount = computed(() => rows.value.filter((r) => r.status === 'active').length);
const disabledCount = computed(() => rows.value.length - activeCount.value);
const filteredTables = computed(() => {
  const kw = String(tableFilter.value || '').toLowerCase();
  return schemaTables.value.filter((t) => t.name.toLowerCase().includes(kw) || (t.label || '').toLowerCase().includes(kw));
});
const currentTableLabel = computed(
  () => schemaTables.value.find((t) => t.name === currentTable.value)?.label || currentTable.value,
);
const sampleColumns = computed(() => (sampleRows.value.length ? Object.keys(sampleRows.value[0]) : []));
const currentKindLabel = computed(() =>
  schemaTables.value.find((t) => t.name === currentTable.value)?.kind === 'view' ? '视图' : '表',
);

async function load() {
  loading.value = true;
  try {
    rows.value = await biApi.listDatasources();
  } catch (e) {
    ElMessage.error(e.message || '加载数据源失败');
  } finally {
    loading.value = false;
  }
}

function openCreate() {
  editing.value = false;
  form.value = { id: '', name: '', schema: '', status: 'active' };
  formVisible.value = true;
  nextTick(() => formRef.value?.clearValidate());
}

function openEdit(row) {
  editing.value = true;
  form.value = {
    id: row.id,
    name: row.name,
    schema: row.config?.schema || '',
    status: row.status,
  };
  formVisible.value = true;
  nextTick(() => formRef.value?.clearValidate());
}

async function save() {
  try {
    await formRef.value?.validate();
  } catch {
    return;
  }
  saving.value = true;
  try {
    const body = {
      name: form.value.name.trim(),
      type: 'postgresql',
      status: form.value.status,
      config: { mode: 'env', ...(form.value.schema.trim() ? { schema: form.value.schema.trim() } : {}) },
    };
    if (editing.value) await biApi.updateDatasource(form.value.id, body);
    else await biApi.createDatasource(body);
    formVisible.value = false;
    ElMessage.success('已保存');
    await load();
  } catch (e) {
    ElMessage.error(e.message || '保存失败');
  } finally {
    saving.value = false;
  }
}

async function remove(row) {
  try {
    await ElMessageBox.confirm(
      `确认删除数据源「${row.name}」？删除后不可恢复，依赖该数据源的数据集可能无法使用。`,
      '删除数据源',
      { type: 'warning', confirmButtonText: '确认删除', cancelButtonText: '取消' },
    );
    await biApi.removeDatasource(row.id);
    ElMessage.success('已删除');
    await load();
  } catch (e) {
    if (e !== 'cancel' && e !== 'close' && e?.message) ElMessage.error(e.message);
  }
}

async function testConn(row) {
  testingId.value = row.id;
  try {
    const res = await biApi.testDatasource(row.id);
    if (res.ok) ElMessage.success(`连接正常（${res.elapsedMs} ms）`);
    else ElMessage.error(res.message || '连接失败');
  } catch (e) {
    ElMessage.error(e.message || '连接测试失败');
  } finally {
    testingId.value = '';
  }
}

async function scan(row) {
  schemaDsId = row.id;
  schemaDsName.value = row.name;
  schemaTables.value = [];
  currentTable.value = '';
  columns.value = [];
  sampleRows.value = [];
  tableFilter.value = '';
  previewed.value = false;
  schemaVisible.value = true;
  scanningId.value = row.id;
  schemaLoading.value = true;
  try {
    const res = await biApi.datasourceSchema(row.id);
    schemaTables.value = res.tables || [];
    if (!schemaTables.value.length) ElMessage.warning('未扫描到业务表');
  } catch (e) {
    ElMessage.error(e.message || '扫描失败');
  } finally {
    schemaLoading.value = false;
    scanningId.value = '';
  }
}

async function pickTable(name) {
  currentTable.value = name;
  columns.value = [];
  sampleRows.value = [];
  previewed.value = false;
  columnsLoading.value = true;
  try {
    const res = await biApi.datasourceSchema(schemaDsId, name);
    columns.value = res.columns || [];
  } catch (e) {
    ElMessage.error(e.message || '读取字段失败');
  } finally {
    columnsLoading.value = false;
  }
}

async function preview() {
  previewing.value = true;
  try {
    sampleRows.value = await biApi.datasourceSample(schemaDsId, currentTable.value, 10);
    previewed.value = true;
    if (!sampleRows.value.length) ElMessage.info('该表暂无数据');
  } catch (e) {
    ElMessage.error(e.message || '预览失败');
  } finally {
    previewing.value = false;
  }
}

onMounted(load);
</script>

<style scoped>
.ds-page {
  padding: 4px 0 24px;
}

.ds-head {
  display: flex;
  align-items: flex-end;
  justify-content: space-between;
  gap: 16px;
}

.ds-head-main {
  min-width: 0;
}

.ds-title {
  margin: 0;
  font-size: 20px;
  font-weight: 600;
}

.ds-desc {
  margin: 6px 0 0;
  color: var(--el-text-color-secondary);
  font-size: 12px;
  line-height: 1.5;
}

.ds-actions,
.ds-actions-row {
  display: flex;
  align-items: center;
  gap: 8px;
}

.ds-actions .el-button + .el-button,
.ds-actions-row .el-button + .el-button {
  margin-left: 0;
}

.ds-overview {
  display: grid;
  grid-template-columns: repeat(3, minmax(0, 1fr));
  gap: 10px;
  margin: 14px 0;
}

.ds-metric {
  min-width: 0;
  padding: 12px 14px;
  border: 1px solid var(--el-border-color-lighter);
  border-radius: 8px;
  background: var(--el-bg-color);
}

.ds-metric-label {
  display: block;
  color: var(--el-text-color-secondary);
  font-size: 12px;
}

.ds-metric-value {
  display: block;
  margin-top: 4px;
  font-size: 20px;
  font-weight: 600;
  line-height: 1.2;
}

.ds-metric-value--ok { color: var(--el-color-success); }
.ds-metric-value--muted { color: var(--el-text-color-regular); }

.ds-filters {
  display: flex;
  align-items: center;
  gap: 8px;
  margin-bottom: 10px;
}

.ds-search { width: min(320px, 42vw); }
.ds-status-filter { width: 140px; }

.ds-result-count {
  margin-left: auto;
  color: var(--el-text-color-secondary);
  font-size: 12px;
}

.ds-table :deep(th.el-table__cell) {
  background: var(--el-fill-color-light);
  font-weight: 600;
}

.ds-name-cell {
  display: flex;
  flex-direction: column;
  gap: 2px;
  min-width: 0;
}

.ds-name {
  font-weight: 600;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.ds-name-meta {
  color: var(--el-text-color-secondary);
  font-size: 11px;
}

.ds-type {
  display: inline-flex;
  align-items: center;
  gap: 6px;
}

.ds-status {
  display: inline-flex;
  align-items: center;
  gap: 7px;
}

.ds-status::before {
  content: '';
  width: 7px;
  height: 7px;
  border-radius: 50%;
  background: var(--el-color-info);
  box-shadow: 0 0 0 3px var(--el-fill-color-light);
}

.ds-status.is-active::before {
  background: var(--el-color-success);
  box-shadow: 0 0 0 3px var(--el-color-success-light-9);
}

.ds-time {
  color: var(--el-text-color-regular);
  font-size: 12px;
}

.ds-actions-row .el-button {
  padding: 4px 6px;
}

.ds-form-readonly {
  display: flex;
  align-items: center;
  gap: 10px;
  width: 100%;
  min-height: 32px;
  padding: 0 11px;
  border: 1px solid var(--el-border-color-lighter);
  border-radius: var(--el-border-radius-base);
  background: var(--el-fill-color-light);
}

.ds-form-hint,
.ds-form-help {
  color: var(--el-text-color-secondary);
  font-size: 12px;
}

.ds-form-help {
  margin-top: 4px;
  line-height: 1.5;
}

.ds-schema {
  display: grid;
  grid-template-columns: 320px minmax(0, 1fr);
  gap: 14px;
  min-height: 420px;
}

.ds-schema-list,
.ds-schema-detail {
  min-width: 0;
  padding: 10px;
  border: 1px solid var(--el-border-color-lighter);
  border-radius: 8px;
  background: var(--el-bg-color);
}

.ds-schema-list {
  display: flex;
  flex-direction: column;
  min-height: 0;
}

.ds-panel-head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  margin-bottom: 8px;
  font-size: 13px;
  font-weight: 600;
}

.ds-count {
  padding: 1px 8px;
  border-radius: var(--r-pill, 999px);
  background: var(--el-fill-color-light);
  color: var(--el-text-color-secondary);
  font-size: 11px;
  font-weight: 400;
}

.ds-filter {
  margin-bottom: 8px;
}

.ds-table-list {
  flex: 1;
  max-height: 420px;
  overflow: auto;
  border: 1px solid var(--el-border-color-lighter);
  border-radius: 8px;
}

.ds-table-item {
  display: flex;
  flex-direction: column;
  align-items: flex-start;
  gap: 2px;
  padding: 8px 10px;
  cursor: pointer;
  border-bottom: 1px solid var(--el-border-color-lighter);
  font-size: 13px;
}

.ds-table-item:hover {
  background: var(--el-fill-color-light);
}

.ds-table-item.active {
  background: var(--el-color-primary-light-9);
  color: var(--el-color-primary);
}

.ds-table-name {
  max-width: 100%;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.ds-table-meta {
  max-width: 100%;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
  color: var(--el-text-color-secondary);
  font-size: 11px;
}

.ds-detail-head {
  display: flex;
  align-items: flex-start;
  justify-content: space-between;
  gap: 12px;
  margin-bottom: 10px;
}

.ds-detail-title {
  font-size: 14px;
  font-weight: 600;
}

.ds-detail-meta {
  margin-top: 2px;
  color: var(--el-text-color-secondary);
  font-size: 12px;
}

.ds-field-table {
  width: 100%;
}

.ds-subhead {
  margin: 12px 0 6px;
  font-size: 13px;
  font-weight: 600;
}

@media (max-width: 1100px) {
  .ds-head {
    align-items: flex-start;
    flex-direction: column;
  }

  .ds-schema {
    grid-template-columns: 1fr;
  }
}

@media (max-width: 760px) {
  .ds-overview {
    grid-template-columns: 1fr;
  }

  .ds-filters {
    flex-wrap: wrap;
  }

  .ds-search {
    width: 100%;
  }

  .ds-result-count {
    margin-left: 0;
  }
}
</style>
