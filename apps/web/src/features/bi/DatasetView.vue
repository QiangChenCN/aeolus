<template>
  <div class="bi-panel">
    <div class="bi-toolbar">
      <el-button v-if="canEdit" type="primary" @click="openCreate">新建数据集</el-button>
      <el-button v-if="canEdit" @click="openYamlImport">YAML 导入</el-button>
      <el-button :loading="loading" @click="load">刷新</el-button>
      <span class="bi-hint">语义层字段标签优先取全项目公共字段字典；可扫描物理表后直接生成字段定义。</span>
    </div>

    <el-table :data="rows" v-loading="loading" border style="width: 100%">
      <el-table-column prop="name" label="数据集名称" min-width="180" />
      <el-table-column prop="sourceRef" label="来源表" min-width="160" />
      <el-table-column label="数据源" min-width="160">
        <template #default="{ row }">{{ datasourceName(row.datasourceId) }}</template>
      </el-table-column>
      <el-table-column label="字段数" width="90">
        <template #default="{ row }">{{ row.fields?.length || 0 }}</template>
      </el-table-column>
      <el-table-column prop="owner" label="创建人" width="120" />
      <el-table-column label="操作" width="260" fixed="right">
        <template #default="{ row }">
          <el-button v-if="canEdit" link type="primary" @click="openEdit(row)">编辑</el-button>
          <el-button link type="primary" @click="exportYaml(row)">导出 YAML</el-button>
          <el-button v-if="canEdit" link type="danger" @click="remove(row)">删除</el-button>
        </template>
      </el-table-column>
    </el-table>

    <el-dialog v-model="formVisible" :title="editing ? '编辑数据集' : '新建数据集'" width="min(1100px, 96vw)" top="4vh">
      <el-form :model="form" label-width="110px">
        <el-form-item label="数据集名称" required>
          <el-input v-model="form.name" placeholder="例如：配送超时率" />
        </el-form-item>
        <el-form-item label="数据源" required>
          <el-select v-model="form.datasourceId" placeholder="选择数据源" style="width: 320px" @change="onDsChange">
            <el-option v-for="ds in datasources" :key="ds.id" :label="ds.name" :value="ds.id" />
          </el-select>
        </el-form-item>
        <el-form-item label="来源表/视图" required>
          <el-input v-model="form.sourceRef" placeholder="例如：delivery_realtime" list="bi-source-tables" style="width: 320px" />
          <datalist id="bi-source-tables">
            <option v-for="t in sourceOptions" :key="t" :value="t" />
          </datalist>
          <el-button v-if="canEdit" class="bi-inline-btn" :loading="scanning" :disabled="!form.datasourceId || !form.sourceRef" @click="scanFields">
            从表扫描字段
          </el-button>
        </el-form-item>
      </el-form>

      <div class="bi-subtitle">字段 / 指标定义（{{ form.fields.length }}）</div>
      <el-table :data="form.fields" border size="small" height="320">
        <el-table-column label="字段名" min-width="170">
          <template #default="{ row }"><el-input v-model="row.name" size="small" /></template>
        </el-table-column>
        <el-table-column label="中文标签" min-width="160">
          <template #default="{ row }"><el-input v-model="row.label" size="small" /></template>
        </el-table-column>
        <el-table-column label="类型" width="120">
          <template #default="{ row }">
            <el-select v-model="row.kind" size="small" style="width: 100%">
              <el-option label="维度" value="dimension" />
              <el-option label="指标" value="metric" />
              <el-option label="时间" value="time" />
            </el-select>
          </template>
        </el-table-column>
        <el-table-column label="数据类型" width="120">
          <template #default="{ row }"><el-input v-model="row.dataType" size="small" /></template>
        </el-table-column>
        <el-table-column label="聚合" width="140">
          <template #default="{ row }">
            <el-select v-model="row.agg" size="small" clearable placeholder="无" style="width: 100%">
              <el-option v-for="a in AGGS" :key="a" :label="a" :value="a" />
            </el-select>
          </template>
        </el-table-column>
        <el-table-column label="表达式" min-width="180">
          <template #default="{ row }"><el-input v-model="row.expr" size="small" placeholder="可选，如 CASE WHEN …" /></template>
        </el-table-column>
        <el-table-column label="敏感" width="70" align="center">
          <template #default="{ row }"><el-checkbox v-model="row.sensitive" /></template>
        </el-table-column>
        <el-table-column label="操作" width="70" align="center">
          <template #default="{ $index }">
            <el-button v-if="canEdit" link type="danger" size="small" @click="form.fields.splice($index, 1)">删</el-button>
          </template>
        </el-table-column>
      </el-table>
      <el-button v-if="canEdit" class="bi-add" size="small" @click="addField">+ 添加字段</el-button>

      <div class="bi-subtitle">关联关系（{{ form.relations.length }}）</div>
      <el-table :data="form.relations" border size="small">
        <el-table-column label="本数据集字段" min-width="160">
          <template #default="{ row }"><el-input v-model="row.field" size="small" /></template>
        </el-table-column>
        <el-table-column label="目标数据集" min-width="180">
          <template #default="{ row }"><el-input v-model="row.toDataset" size="small" /></template>
        </el-table-column>
        <el-table-column label="目标字段" min-width="160">
          <template #default="{ row }"><el-input v-model="row.toField" size="small" /></template>
        </el-table-column>
        <el-table-column label="关系" width="110">
          <template #default="{ row }">
            <el-select v-model="row.type" size="small" style="width: 100%">
              <el-option v-for="t in REL_TYPES" :key="t" :label="t" :value="t" />
            </el-select>
          </template>
        </el-table-column>
        <el-table-column label="操作" width="70" align="center">
          <template #default="{ $index }">
            <el-button v-if="canEdit" link type="danger" size="small" @click="form.relations.splice($index, 1)">删</el-button>
          </template>
        </el-table-column>
      </el-table>
      <el-button v-if="canEdit" class="bi-add" size="small" @click="addRelation">+ 添加关系</el-button>

      <template #footer>
        <el-button @click="formVisible = false">取消</el-button>
        <el-button v-if="canEdit" type="primary" :loading="saving" @click="save">保存</el-button>
      </template>
    </el-dialog>

    <el-dialog v-model="yamlVisible" :title="yamlMode === 'import' ? 'YAML 导入语义层' : 'YAML 导出预览'" width="min(800px, 94vw)">
      <el-input
        v-model="yamlText"
        type="textarea"
        :rows="18"
        :readonly="yamlMode === 'export'"
        placeholder="粘贴语义层 YAML，包含 datasourceId / name / sourceRef / fields"
      />
      <template #footer>
        <el-button @click="yamlVisible = false">关闭</el-button>
        <el-button v-if="yamlMode === 'export'" @click="copyYaml">复制</el-button>
        <el-button v-else-if="canEdit" type="primary" :loading="saving" @click="doImport">导入并保存</el-button>
      </template>
    </el-dialog>
  </div>
</template>

<script setup>
import { onMounted, reactive, ref } from 'vue';
import { ElMessage, ElMessageBox } from 'element-plus';
import { biApi } from './api.js';
import { useBiPerm } from './use-bi-perm.js';

const { canEdit } = useBiPerm();

const AGGS = ['sum', 'avg', 'count', 'count_distinct', 'min', 'max', 'median'];
const REL_TYPES = ['1:1', '1:N', 'N:N'];

const rows = ref([]);
const datasources = ref([]);
const loading = ref(false);
const saving = ref(false);
const scanning = ref(false);
const sourceOptions = ref([]);

const formVisible = ref(false);
const editing = ref(false);
const form = reactive({ id: '', name: '', datasourceId: '', sourceRef: '', fields: [], relations: [] });

const yamlVisible = ref(false);
const yamlMode = ref('import');
const yamlText = ref('');

function datasourceName(id) {
  return datasources.value.find((d) => d.id === id)?.name || id;
}

async function load() {
  loading.value = true;
  try {
    const [dsList, setList] = await Promise.all([biApi.listDatasources(), biApi.listDatasets()]);
    datasources.value = dsList;
    rows.value = setList;
  } catch (e) {
    ElMessage.error(e.message || '加载数据集失败');
  } finally {
    loading.value = false;
  }
}

function resetForm() {
  form.id = '';
  form.name = '';
  form.datasourceId = '';
  form.sourceRef = '';
  form.fields = [];
  form.relations = [];
  sourceOptions.value = [];
}

async function openCreate() {
  editing.value = false;
  resetForm();
  formVisible.value = true;
}

async function openEdit(row) {
  editing.value = true;
  resetForm();
  try {
    const full = await biApi.getDataset(row.id);
    form.id = full.id;
    form.name = full.name;
    form.datasourceId = full.datasourceId;
    form.sourceRef = full.sourceRef;
    form.fields = (full.fields || []).map((f) => ({ agg: '', expr: '', format: '', sensitive: false, ...f }));
    form.relations = (full.relations || []).map((r) => ({ type: '1:N', ...r }));
    await onDsChange(full.datasourceId);
  } catch (e) {
    ElMessage.error(e.message || '读取数据集失败');
    return;
  }
  formVisible.value = true;
}

async function onDsChange(dsId) {
  sourceOptions.value = [];
  if (!dsId) return;
  try {
    const res = await biApi.datasourceSchema(dsId);
    sourceOptions.value = (res.tables || []).map((t) => t.name);
  } catch (e) {
    ElMessage.error(e.message || '扫描数据源失败');
  }
}

async function scanFields() {
  scanning.value = true;
  try {
    const res = await biApi.datasourceSchema(form.datasourceId, form.sourceRef);
    const cols = res.columns || [];
    if (!cols.length) {
      ElMessage.warning('未扫描到字段，请检查来源表名');
      return;
    }
    form.fields = cols.map((c) => ({
      name: c.name,
      label: c.label,
      kind: c.suggestedKind || 'dimension',
      dataType: c.dataType,
      agg: c.suggestedAgg || '',
      expr: '',
      format: '',
      sensitive: false,
      nullable: c.nullable,
      defaultValue: c.defaultValue,
    }));
    ElMessage.success(`已扫描 ${cols.length} 个字段`);
  } catch (e) {
    ElMessage.error(e.message || '扫描字段失败');
  } finally {
    scanning.value = false;
  }
}

function addField() {
  form.fields.push({ name: '', label: '', kind: 'dimension', dataType: 'text', agg: '', expr: '', format: '', sensitive: false });
}

function addRelation() {
  form.relations.push({ field: '', toDataset: '', toField: '', type: '1:N' });
}

async function save() {
  if (!form.name.trim() || !form.datasourceId || !form.sourceRef.trim()) {
    ElMessage.warning('请填写名称、数据源与来源表');
    return;
  }
  saving.value = true;
  try {
    const body = {
      name: form.name.trim(),
      datasourceId: form.datasourceId,
      sourceRef: form.sourceRef.trim(),
      fields: form.fields.filter((f) => f.name?.trim()),
      relations: form.relations.filter((r) => r.field && r.toDataset && r.toField),
    };
    if (editing.value) await biApi.updateDataset(form.id, body);
    else await biApi.createDataset(body);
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
    await ElMessageBox.confirm(`确认删除数据集「${row.name}」？`, '提示', { type: 'warning' });
    await biApi.removeDataset(row.id);
    ElMessage.success('已删除');
    await load();
  } catch (e) {
    if (e !== 'cancel' && e?.message) ElMessage.error(e.message);
  }
}

function openYamlImport() {
  yamlMode.value = 'import';
  yamlText.value = '';
  yamlVisible.value = true;
}

async function doImport() {
  saving.value = true;
  try {
    const created = await biApi.importYaml(yamlText.value);
    yamlVisible.value = false;
    ElMessage.success(`已导入数据集「${created.name}」`);
    await load();
  } catch (e) {
    ElMessage.error(e.message || '导入失败');
  } finally {
    saving.value = false;
  }
}

async function exportYaml(row) {
  try {
    const res = await biApi.exportYaml(row.id);
    yamlMode.value = 'export';
    yamlText.value = res.yaml;
    yamlVisible.value = true;
  } catch (e) {
    ElMessage.error(e.message || '导出失败');
  }
}

async function copyYaml() {
  try {
    await navigator.clipboard.writeText(yamlText.value);
    ElMessage.success('已复制到剪贴板');
  } catch {
    ElMessage.warning('复制失败，请手动选择文本');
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

.bi-subtitle {
  margin: 16px 0 8px;
  color: var(--el-text-color-regular);
  font-size: 13px;
  font-weight: 600;
}

.bi-inline-btn {
  margin-left: 10px;
}

.bi-add {
  margin-top: 8px;
}
</style>
