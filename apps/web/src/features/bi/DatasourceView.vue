<template>
  <div class="bi-panel">
    <div class="bi-toolbar">
      <el-button v-if="canAdmin" type="primary" @click="openCreate">新建数据源</el-button>
      <el-button :loading="loading" @click="load">刷新</el-button>
      <span class="bi-hint">Phase 1 仅支持 PostgreSQL：连接串复用后端 .env，前端不接触任何凭据。</span>
    </div>

    <el-table :data="rows" v-loading="loading" border style="width: 100%">
      <el-table-column prop="name" label="名称" min-width="160" />
      <el-table-column prop="type" label="类型" width="120" />
      <el-table-column prop="status" label="状态" width="100">
        <template #default="{ row }">
          <el-tag :type="row.status === 'active' ? 'success' : 'info'" size="small">{{ row.status }}</el-tag>
        </template>
      </el-table-column>
      <el-table-column prop="config.schema" label="Schema" width="120">
        <template #default="{ row }">{{ row.config?.schema || '默认' }}</template>
      </el-table-column>
      <el-table-column prop="owner" label="创建人" width="120" />
      <el-table-column prop="updated_at" label="更新时间" min-width="170" />
      <el-table-column label="操作" width="320" fixed="right">
        <template #default="{ row }">
          <el-button v-if="canAdmin" link type="primary" @click="testConn(row)">测试连接</el-button>
          <el-button v-if="canAdmin" link type="primary" @click="scan(row)">扫描字段</el-button>
          <el-button v-if="canAdmin" link type="primary" @click="openEdit(row)">编辑</el-button>
          <el-button v-if="canAdmin" link type="danger" @click="remove(row)">删除</el-button>
        </template>
      </el-table-column>
    </el-table>

    <el-dialog v-model="formVisible" :title="editing ? '编辑数据源' : '新建数据源'" width="480px">
      <el-form :model="form" label-width="90px">
        <el-form-item label="名称" required>
          <el-input v-model="form.name" placeholder="例如：Aeolus 主库" />
        </el-form-item>
        <el-form-item label="类型">
          <el-input :model-value="'postgresql'" disabled />
        </el-form-item>
        <el-form-item label="Schema">
          <el-input v-model="form.schema" placeholder="留空使用当前 schema（通常 public）" />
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

    <el-dialog v-model="schemaVisible" title="Schema 扫描" width="min(1000px, 94vw)" top="5vh">
      <div class="bi-schema">
        <div class="bi-schema-list">
          <div class="bi-subtitle">表 / 视图（{{ schemaTables.length }}）</div>
          <el-input v-model="tableFilter" placeholder="过滤表名，如 delivery" clearable class="bi-filter" />
          <div class="bi-table-list">
            <div
              v-for="t in filteredTables"
              :key="t.name"
              class="bi-table-item"
              :class="{ active: t.name === currentTable }"
              @click="pickTable(t.name)"
            >
              <span>{{ t.name }}</span>
              <span class="bi-table-meta">{{ t.columns.length }} 列 · {{ t.kind }}</span>
            </div>
            <el-empty v-if="!filteredTables.length" description="没有匹配的表" :image-size="60" />
          </div>
        </div>
        <div class="bi-schema-detail">
          <div class="bi-subtitle">
            字段：{{ currentTable || '未选择' }}
            <el-button v-if="currentTable" link type="primary" @click="preview">预览 10 行</el-button>
          </div>
          <el-table :data="columns" height="360" border size="small">
            <el-table-column prop="name" label="字段名" min-width="180" />
            <el-table-column prop="label" label="中文标签" min-width="160" />
            <el-table-column prop="dataType" label="类型" width="120" />
            <el-table-column label="可空" width="70">
              <template #default="{ row }">{{ row.nullable ? '是' : '否' }}</template>
            </el-table-column>
          </el-table>
          <el-table v-if="sampleRows.length" :data="sampleRows" height="180" border size="small" class="bi-sample">
            <el-table-column
              v-for="key in sampleColumns"
              :key="key"
              :prop="key"
              :label="key"
              min-width="140"
              show-overflow-tooltip
            />
          </el-table>
        </div>
      </div>
    </el-dialog>
  </div>
</template>

<script setup>
import { computed, onMounted, ref } from 'vue';
import { ElMessage, ElMessageBox } from 'element-plus';
import { biApi } from './api.js';
import { useBiPerm } from './use-bi-perm.js';

const { canAdmin } = useBiPerm();

const rows = ref([]);
const loading = ref(false);
const saving = ref(false);
const formVisible = ref(false);
const editing = ref(false);
const form = ref({ id: '', name: '', schema: '', status: 'active' });

const schemaVisible = ref(false);
const schemaTables = ref([]);
const tableFilter = ref('');
const currentTable = ref('');
const columns = ref([]);
const sampleRows = ref([]);
let schemaDsId = '';

const filteredTables = computed(() =>
  schemaTables.value.filter((t) => t.name.toLowerCase().includes(String(tableFilter.value || '').toLowerCase())),
);
const sampleColumns = computed(() => (sampleRows.value.length ? Object.keys(sampleRows.value[0]) : []));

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
}

async function save() {
  if (!form.value.name.trim()) {
    ElMessage.warning('请填写数据源名称');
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
    await ElMessageBox.confirm(`确认删除数据源「${row.name}」？`, '提示', { type: 'warning' });
    await biApi.removeDatasource(row.id);
    ElMessage.success('已删除');
    await load();
  } catch (e) {
    if (e !== 'cancel' && e?.message) ElMessage.error(e.message);
  }
}

async function testConn(row) {
  try {
    const res = await biApi.testDatasource(row.id);
    if (res.ok) ElMessage.success(`连接正常（${res.elapsedMs} ms）`);
    else ElMessage.error(res.message || '连接失败');
  } catch (e) {
    ElMessage.error(e.message || '连接测试失败');
  }
}

async function scan(row) {
  schemaDsId = row.id;
  schemaTables.value = [];
  currentTable.value = '';
  columns.value = [];
  sampleRows.value = [];
  tableFilter.value = '';
  schemaVisible.value = true;
  try {
    const res = await biApi.datasourceSchema(row.id);
    schemaTables.value = res.tables || [];
    if (!schemaTables.value.length) ElMessage.warning('未扫描到业务表');
  } catch (e) {
    ElMessage.error(e.message || '扫描失败');
  }
}

async function pickTable(name) {
  currentTable.value = name;
  sampleRows.value = [];
  try {
    const res = await biApi.datasourceSchema(schemaDsId, name);
    columns.value = res.columns || [];
  } catch (e) {
    ElMessage.error(e.message || '读取字段失败');
  }
}

async function preview() {
  try {
    sampleRows.value = await biApi.datasourceSample(schemaDsId, currentTable.value, 10);
    if (!sampleRows.value.length) ElMessage.info('该表暂无数据');
  } catch (e) {
    ElMessage.error(e.message || '预览失败');
  }
}

onMounted(load);
</script>

<style scoped>
.bi-panel {
  min-width: 0;
}

.bi-toolbar {
  display: flex;
  align-items: center;
  gap: 10px;
  margin-bottom: 14px;
}

.bi-hint {
  color: var(--el-text-color-secondary);
  font-size: 12px;
}

.bi-schema {
  display: grid;
  grid-template-columns: 280px minmax(0, 1fr);
  gap: 16px;
  min-height: 400px;
}

.bi-schema-list {
  display: flex;
  flex-direction: column;
  min-height: 0;
}

.bi-subtitle {
  margin-bottom: 8px;
  color: var(--el-text-color-regular);
  font-size: 13px;
  font-weight: 600;
}

.bi-filter {
  margin-bottom: 8px;
}

.bi-table-list {
  flex: 1;
  max-height: 420px;
  overflow: auto;
  border: 1px solid var(--el-border-color-lighter);
  border-radius: 8px;
}

.bi-table-item {
  display: flex;
  justify-content: space-between;
  gap: 8px;
  padding: 8px 10px;
  cursor: pointer;
  border-bottom: 1px solid var(--el-border-color-lighter);
  font-size: 13px;
}

.bi-table-item:hover {
  background: var(--el-fill-color-light);
}

.bi-table-item.active {
  background: var(--el-color-primary-light-9);
  color: var(--el-color-primary);
}

.bi-table-meta {
  color: var(--el-text-color-secondary);
  font-size: 11px;
}

.bi-schema-detail {
  min-width: 0;
}

.bi-sample {
  margin-top: 12px;
}
</style>
