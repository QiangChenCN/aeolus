<template>
  <div class="qb">
    <el-form :model="form" label-width="96px" size="small">
      <el-form-item label="数据集">
        <el-select v-model="form.datasetId" placeholder="选择数据集" style="width: 320px" @change="resetSelection">
          <el-option v-for="d in datasets" :key="d.id" :label="d.name" :value="d.id" />
        </el-select>
        <span class="qb-hint">来源：{{ activeDataset?.sourceRef || '—' }} · {{ activeDataset?.fields?.length || 0 }} 字段</span>
      </el-form-item>

      <el-form-item label="维度">
        <el-select v-model="form.dimensions" multiple clearable collapse-tags :max-collapse-tags="4"
                   placeholder="选择维度" style="width: 100%">
          <el-option v-for="f in dimensionFields" :key="f.name" :label="f.label || f.name" :value="f.name" />
        </el-select>
      </el-form-item>

      <el-form-item label="指标">
        <div class="qb-rows">
          <div v-for="(m, i) in form.metrics" :key="i" class="qb-row">
            <el-select v-model="m.field" placeholder="字段" filterable style="width: 220px">
              <el-option v-for="f in metricFields" :key="f.name" :label="f.label || f.name" :value="f.name" />
            </el-select>
            <el-select v-model="m.agg" style="width: 150px">
              <el-option v-for="a in AGGS" :key="a" :label="a" :value="a" />
            </el-select>
            <el-input v-model="m.alias" placeholder="别名（可选）" style="width: 180px" />
            <el-button link type="danger" @click="form.metrics.splice(i, 1)">删除</el-button>
          </div>
          <el-button size="small" @click="addMetric">+ 添加指标</el-button>
        </div>
      </el-form-item>

      <el-form-item label="过滤">
        <div class="qb-rows">
          <div v-for="(f, i) in form.filters" :key="i" class="qb-row">
            <el-select v-model="f.field" placeholder="字段" filterable style="width: 190px">
              <el-option v-for="field in allFields" :key="field.name" :label="field.label || field.name" :value="field.name" />
            </el-select>
            <el-select v-model="f.op" style="width: 125px">
              <el-option v-for="op in OPS" :key="op" :label="op" :value="op" />
            </el-select>
            <el-input v-model="f.value" placeholder="值（in 用逗号分隔）" style="width: 200px" />
            <el-input v-if="f.op === 'between'" v-model="f.value2" placeholder="上界" style="width: 140px" />
            <el-button link type="danger" @click="form.filters.splice(i, 1)">删除</el-button>
          </div>
          <el-button size="small" @click="addFilter">+ 添加过滤</el-button>
        </div>
      </el-form-item>

      <el-form-item label="时间窗">
        <el-select v-model="form.time.field" clearable placeholder="时间字段" style="width: 200px">
          <el-option v-for="f in timeFields" :key="f.name" :label="f.label || f.name" :value="f.name" />
        </el-select>
        <el-select v-model="form.time.granularity" style="width: 120px">
          <el-option v-for="g in GRANS" :key="g" :label="g" :value="g" />
        </el-select>
        <el-date-picker v-model="form.time.from" type="datetime" placeholder="开始" value-format="YYYY-MM-DD HH:mm:ss" />
        <el-date-picker v-model="form.time.to" type="datetime" placeholder="结束" value-format="YYYY-MM-DD HH:mm:ss" />
      </el-form-item>

      <el-form-item label="排序">
        <div class="qb-rows">
          <div v-for="(s, i) in form.sort" :key="i" class="qb-row">
            <el-input v-model="s.field" placeholder="结果列名" style="width: 220px" />
            <el-select v-model="s.direction" style="width: 110px">
              <el-option label="asc" value="asc" />
              <el-option label="desc" value="desc" />
            </el-select>
            <el-button link type="danger" @click="form.sort.splice(i, 1)">删除</el-button>
          </div>
          <el-button size="small" @click="form.sort.push({ field: '', direction: 'desc' })">+ 添加排序</el-button>
        </div>
      </el-form-item>

      <el-form-item label="行数">
        <el-input-number v-model="form.limit" :min="1" :max="10000" controls-position="right" />
        <el-input-number v-model="form.offset" :min="0" controls-position="right" placeholder="offset" />
        <el-checkbox v-model="form.distinct">DISTINCT</el-checkbox>
        <el-button type="primary" :loading="loading" @click="submit">运行查询</el-button>
      </el-form-item>
    </el-form>
  </div>
</template>

<script setup>
import { computed, reactive, watch } from 'vue';

const AGGS = ['sum', 'avg', 'count', 'count_distinct', 'min', 'max', 'median'];
const OPS = ['eq', 'ne', 'gt', 'gte', 'lt', 'lte', 'in', 'not_in', 'like', 'is_null', 'not_null', 'between'];
const GRANS = ['minute', 'hour', 'day', 'week', 'month', 'quarter', 'year'];

const props = defineProps({
  datasets: { type: Array, default: () => [] },
  initialAst: { type: Object, default: null },
  loading: { type: Boolean, default: false },
});
const emit = defineEmits(['run']);

const form = reactive({
  datasetId: '',
  dimensions: [],
  metrics: [],
  filters: [],
  time: { field: '', granularity: 'day', from: '', to: '' },
  sort: [],
  limit: 1000,
  offset: 0,
  distinct: false,
});

const activeDataset = computed(() => props.datasets.find((d) => d.id === form.datasetId));
const allFields = computed(() => activeDataset.value?.fields || []);
const dimensionFields = computed(() => allFields.value.filter((f) => f.kind !== 'metric'));
const metricFields = computed(() => allFields.value);
const timeFields = computed(() => allFields.value.filter((f) => f.kind === 'time'));

function resetSelection() {
  form.dimensions = [];
  form.metrics = [];
  form.filters = [];
  form.sort = [];
  form.time = { field: '', granularity: 'day', from: '', to: '' };
}

function addMetric() {
  form.metrics.push({ field: '', agg: 'count', alias: '' });
}

function addFilter() {
  form.filters.push({ field: '', op: 'eq', value: '', value2: '' });
}

function buildAst() {
  const parseValue = (v) => {
    if (typeof v !== 'string') return v;
    const s = v.trim();
    if (/^-?\d+(\.\d+)?$/.test(s)) return Number(s);
    if (s === 'true') return true;
    if (s === 'false') return false;
    return s;
  };
  const time = form.time.field
    ? { field: form.time.field, granularity: form.time.granularity, ...(form.time.from ? { from: form.time.from } : {}), ...(form.time.to ? { to: form.time.to } : {}) }
    : undefined;
  return {
    datasetId: form.datasetId,
    dimensions: [...form.dimensions],
    metrics: form.metrics.filter((m) => m.field).map((m) => ({ field: m.field, agg: m.agg, ...(m.alias ? { alias: m.alias } : {}) })),
    filters: form.filters.filter((f) => f.field).map((f) => ({
      field: f.field,
      op: f.op,
      ...(f.op === 'is_null' || f.op === 'not_null' ? {} : { value: ['in', 'not_in'].includes(f.op) ? String(f.value || '').split(',').map((x) => x.trim()).filter(Boolean) : parseValue(f.value) }),
      ...(f.op === 'between' ? { value2: parseValue(f.value2) } : {}),
    })),
    ...(time ? { time } : {}),
    sort: form.sort.filter((s) => s.field),
    limit: Number(form.limit) || 1000,
    offset: Number(form.offset) || 0,
    distinct: form.distinct,
  };
}

function submit() {
  if (!form.datasetId) return;
  emit('run', { ast: buildAst() });
}

watch(
  () => props.initialAst,
  (ast) => {
    if (!ast) return;
    form.datasetId = ast.datasetId || '';
    form.dimensions = [...(ast.dimensions || [])];
    form.metrics = (ast.metrics || []).map((m) => ({ alias: '', ...m }));
    form.filters = (ast.filters || []).map((f) => ({
      op: 'eq', value2: '', ...f,
      value: Array.isArray(f.value) ? f.value.join(',') : f.value ?? '',
    }));
    form.time = {
      field: ast.time?.field || '',
      granularity: ast.time?.granularity || 'day',
      from: ast.time?.from || '',
      to: ast.time?.to || '',
    };
    form.sort = (ast.sort || []).map((s) => ({ ...s }));
    form.limit = ast.limit ?? 1000;
    form.offset = ast.offset ?? 0;
    form.distinct = !!ast.distinct;
  },
  { immediate: true },
);

defineExpose({ buildAst });
</script>

<style scoped>
.qb-hint {
  margin-left: 12px;
  color: var(--el-text-color-secondary);
  font-size: 12px;
}

.qb-rows {
  display: flex;
  flex-direction: column;
  gap: 6px;
  width: 100%;
}

.qb-row {
  display: flex;
  align-items: center;
  gap: 8px;
}
</style>
