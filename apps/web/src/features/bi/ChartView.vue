<template>
  <div class="cv">
    <div class="cv-bar">
      <div>
        <p class="cv-eyebrow">AEOLUS BI · PHASE 3</p>
        <h1 class="cv-title">图表工作台</h1>
      </div>
      <div class="cv-actions">
        <el-button v-if="canEdit" @click="newChart">新建</el-button>
        <el-button v-if="canEdit" type="primary" :disabled="!canSave" :loading="saving" @click="save">保存</el-button>
        <el-button v-if="canEdit" :disabled="!draft.id" @click="remove">删除</el-button>
        <el-button v-if="canEdit" :disabled="!draft.id" @click="share">分享</el-button>
        <el-button :disabled="!shareToken" @click="copyEmbed">复制嵌入链接</el-button>
        <el-button :disabled="!result?.rows?.length" @click="rendererRef?.exportPng()">导出 PNG</el-button>
      </div>
    </div>

    <el-alert v-if="shareUrl" type="success" :closable="false" class="cv-alert">
      分享链接：{{ shareUrl }}
      <el-button link type="primary" @click="copyShare">复制</el-button>
    </el-alert>

    <div class="cv-grid">
      <aside class="cv-side">
        <div class="cv-side-title">已保存图表</div>
        <el-table :data="charts" border size="small" height="260" @row-click="loadChart">
          <el-table-column prop="name" label="名称" min-width="140" show-overflow-tooltip />
          <el-table-column label="类型" width="100">
            <template #default="{ row }">{{ chartMeta(row.config?.type).label }}</template>
          </el-table-column>
        </el-table>
        <div class="cv-side-title">数据源查询</div>
        <el-select v-model="queryId" filterable placeholder="选择保存的查询" style="width: 100%" @change="onQueryChange">
          <el-option v-for="q in queries" :key="q.id" :label="q.name || q.id" :value="q.id" />
        </el-select>
        <el-button class="cv-run" :loading="running" :disabled="!queryId" @click="runQuery">运行查询</el-button>
        <div class="cv-side-hint">
          查询结果作为图表数据源；字段来自查询返回的列。切换查询会重置字段映射。
        </div>
      </aside>

      <main class="cv-main">
        <el-form v-if="canEdit" :model="draft" label-width="96px" size="small" class="cv-form">
          <el-form-item label="图表名称">
            <el-input v-model="draft.name" placeholder="未命名图表" />
          </el-form-item>

          <el-form-item label="图表类型">
            <div v-for="group in CHART_GROUPS" :key="group" class="cv-type-group">
              <span class="cv-type-label">{{ group }}</span>
              <el-button
                v-for="t in typesInGroup(group)"
                :key="t.type"
                size="small"
                :type="draft.config.type === t.type ? 'primary' : 'default'"
                @click="pickType(t.type)"
              >{{ t.label }}</el-button>
            </div>
          </el-form-item>
          <el-alert v-if="meta.hint" type="info" :closable="false" class="cv-alert">{{ meta.hint }}</el-alert>

          <template v-if="meta.category === 'pivot'">
            <el-form-item label="行维度">
              <el-select v-model="pivot.rowFields" multiple filterable collapse-tags style="width: 100%">
                <el-option v-for="c in columns" :key="c.name" :label="c.label || c.name" :value="c.name" />
              </el-select>
            </el-form-item>
            <el-form-item label="列维度">
              <el-select v-model="pivot.colField" clearable filterable style="width: 260px">
                <el-option v-for="c in columns" :key="c.name" :label="c.label || c.name" :value="c.name" />
              </el-select>
            </el-form-item>
            <el-form-item label="值字段">
              <el-select v-model="pivot.valueField" filterable style="width: 260px">
                <el-option v-for="c in columns" :key="c.name" :label="c.label || c.name" :value="c.name" />
              </el-select>
              <el-select v-model="pivot.agg" style="width: 150px; margin-left: 8px">
                <el-option v-for="a in AGGS" :key="a" :label="a" :value="a" />
              </el-select>
            </el-form-item>
          </template>

          <template v-else-if="meta.category !== 'number'">
            <el-form-item label="X / 类目">
              <el-select v-model="draft.config.xField" clearable filterable style="width: 320px">
                <el-option v-for="c in columns" :key="c.name" :label="c.label || c.name" :value="c.name" />
              </el-select>
            </el-form-item>
            <el-form-item label="Y / 指标">
              <el-select v-model="draft.config.yFields" multiple filterable collapse-tags style="width: 100%">
                <el-option v-for="c in columns" :key="c.name" :label="c.label || c.name" :value="c.name" />
              </el-select>
            </el-form-item>
            <el-form-item v-if="['heatmap', 'sankey'].includes(draft.config.type)" label="系列字段">
              <el-select v-model="draft.config.seriesField" clearable filterable style="width: 260px">
                <el-option v-for="c in columns" :key="c.name" :label="c.label || c.name" :value="c.name" />
              </el-select>
            </el-form-item>
          </template>

          <template v-if="draft.config.type === 'number'">
            <el-form-item label="指标字段">
              <el-select v-model="draft.config.yFields" multiple filterable style="width: 100%">
                <el-option v-for="c in columns" :key="c.name" :label="c.label || c.name" :value="c.name" />
              </el-select>
            </el-form-item>
          </template>

          <template v-if="draft.config.type === 'combo'">
            <el-form-item label="组合系列">
              <div v-for="(s, i) in comboSeries" :key="i" class="cv-row">
                <el-select v-model="s.field" filterable style="width: 200px">
                  <el-option v-for="c in columns" :key="c.name" :label="c.label || c.name" :value="c.name" />
                </el-select>
                <el-select v-model="s.type" style="width: 100px">
                  <el-option label="柱" value="bar" />
                  <el-option label="线" value="line" />
                </el-select>
                <el-select v-model="s.yAxisIndex" style="width: 130px">
                  <el-option label="左 Y 轴" :value="0" />
                  <el-option label="右 Y 轴" :value="1" />
                </el-select>
                <el-button link type="danger" @click="comboSeries.splice(i, 1)">删除</el-button>
              </div>
              <el-button @click="comboSeries.push({ field: columns[0]?.name || '', type: 'bar', yAxisIndex: 0 })">+ 添加系列</el-button>
            </el-form-item>
          </template>

          <el-form-item label="标题"><el-input v-model="draft.config.title" placeholder="可选" /></el-form-item>

          <el-form-item label="外观">
            <el-switch v-model="draft.config.legend" active-text="图例" />
            <el-switch v-model="draft.config.tooltip" active-text="提示" />
            <el-switch v-model="draft.config.axis.stack" active-text="堆叠" />
            <el-switch v-model="draft.config.axis.smooth" active-text="平滑" />
            <el-switch v-model="draft.config.axis.dataZoom" active-text="缩放" />
            <el-color-picker v-for="(_, i) in 3" :key="i" v-model="draft.config.color[i]" />
          </el-form-item>

          <el-form-item label="阈值">
            <div v-for="(t, i) in thresholds" :key="i" class="cv-row">
              <el-select v-model="t.field" clearable filterable style="width: 180px">
                <el-option v-for="c in columns" :key="c.name" :label="c.label || c.name" :value="c.name" />
              </el-select>
              <el-input-number v-model="t.value" :controls="false" style="width: 120px" />
              <el-color-picker v-model="t.color" />
              <el-button link type="danger" @click="thresholds.splice(i, 1)">删除</el-button>
            </div>
            <el-button @click="thresholds.push({ field: columns[0]?.name || '', value: 0, color: '#f56c6c' })">+ 添加阈值</el-button>
          </el-form-item>

          <el-form-item v-if="draft.config.yFields.length" label="数值格式">
            <div v-for="f in draft.config.yFields" :key="f" class="cv-row">
              <span class="cv-field-name">{{ f }}</span>
              <el-select v-model="draft.config.format[f]" style="width: 160px">
                <el-option v-for="fmt in FORMATS" :key="fmt" :label="fmt" :value="fmt" />
              </el-select>
            </div>
          </el-form-item>

          <el-form-item label="配置 JSON">
            <el-input v-model="configText" type="textarea" :rows="7" class="cv-json" />
            <el-button class="cv-apply" @click="applyJson">应用 JSON</el-button>
          </el-form-item>
        </el-form>

        <div class="cv-preview">
          <div class="cv-preview-head">
            <span>预览 · {{ meta.label }}</span>
            <span class="cv-preview-meta">{{ result?.rows?.length || 0 }} 行 · {{ result?.elapsedMs || 0 }} ms</span>
          </div>
          <ChartRenderer
            ref="rendererRef"
            :config="draft.config"
            :columns="result?.columns || []"
            :rows="result?.rows || []"
            :height="420"
            :loading="running"
          />
        </div>
      </main>
    </div>
  </div>
</template>

<script setup>
import { computed, onMounted, reactive, ref, watch } from 'vue';
import { useRoute } from 'vue-router';
import { ElMessage, ElMessageBox } from 'element-plus';
import { biApi } from './api.js';
import { useBiPerm } from './use-bi-perm.js';
import {
  CHART_GROUPS, CHART_TYPES, chartMeta, defaultChartConfig, ensurePluginCharts,
} from './chart-registry.js';
import ChartRenderer from './ChartRenderer.vue';

const AGGS = ['sum', 'avg', 'count', 'count_distinct', 'min', 'max', 'median'];
const FORMATS = ['number', 'int', 'percent', 'currency', 'thousands', 'date'];

const route = useRoute();
const { canEdit } = useBiPerm();
const rendererRef = ref(null);
const queries = ref([]);
const charts = ref([]);
const queryId = ref('');
const result = ref(null);
const running = ref(false);
const saving = ref(false);
const shareToken = ref('');

const draft = reactive({
  id: '',
  name: '未命名图表',
  queryId: '',
  config: defaultChartConfig('bar'),
});
const configText = ref('');

const columns = computed(() => result.value?.columns || []);
const meta = computed(() => chartMeta(draft.config.type));
const canSave = computed(() => !!queryId.value && (draft.config.yFields.length > 0 || draft.config.type === 'pivot'));
const shareUrl = computed(() => shareToken.value ? `${window.location.origin}/bi/charts?share=${shareToken.value}` : '');
const embedUrl = computed(() => shareToken.value ? `${window.location.origin}/bi/charts/embed?token=${shareToken.value}` : '');
const pivot = computed(() => {
  if (!draft.config.pivot) draft.config.pivot = { rowFields: [], colField: '', valueField: '', agg: 'sum' };
  return draft.config.pivot;
});
const comboSeries = computed(() => {
  if (!draft.config.combo) draft.config.combo = { series: [] };
  return draft.config.combo.series;
});
const thresholds = computed(() => {
  if (!draft.config.thresholds) draft.config.thresholds = [];
  return draft.config.thresholds;
});

function typesInGroup(group) {
  return CHART_TYPES.filter((t) => t.group === group);
}

function syncConfigText() {
  configText.value = JSON.stringify(draft.config, null, 2);
}

function resetDraft(type = 'bar') {
  draft.id = '';
  draft.name = '未命名图表';
  draft.queryId = queryId.value;
  draft.config = defaultChartConfig(type, columns.value);
  shareToken.value = '';
}

function pickType(type) {
  const defaults = defaultChartConfig(type, columns.value);
  const current = draft.config;
  draft.config = {
    ...current,
    type,
    xField: current.xField || defaults.xField,
    yFields: current.yFields.length ? current.yFields : defaults.yFields,
    seriesField: current.seriesField || defaults.seriesField,
    axis: current.axis || defaults.axis,
    pivot: current.pivot || defaults.pivot,
    combo: current.combo?.series?.length ? current.combo : defaults.combo,
    options: current.options || {},
  };
}

async function loadBase() {
  try {
    const [savedQueries, savedCharts] = await Promise.all([biApi.listSavedQueries(), biApi.listCharts()]);
    queries.value = savedQueries;
    charts.value = savedCharts;
    if (route.query.share) {
      await loadShared(String(route.query.share));
    } else if (route.query.queryId) {
      queryId.value = String(route.query.queryId);
      await onQueryChange(queryId.value);
    }
  } catch (e) {
    ElMessage.error(e.message || '加载图表工作台失败');
  }
}

async function loadShared(token) {
  try {
    const chart = await biApi.getSharedChart(token);
    applyChart(chart);
    shareToken.value = token;
    if (queries.value.some((q) => q.id === chart.queryId)) await runQuery();
  } catch (e) {
    ElMessage.error(e.message || '分享图表加载失败');
  }
}

function applyChart(chart) {
  draft.id = chart.id;
  draft.name = chart.name;
  queryId.value = chart.queryId;
  draft.queryId = chart.queryId;
  draft.config = {
    ...defaultChartConfig(chart.config?.type || 'bar', columns.value),
    ...chart.config,
  };
  shareToken.value = chart.shareToken || '';
}

async function loadChart(row) {
  try {
    const chart = await biApi.getChart(row.id);
    applyChart(chart);
    await runQuery();
  } catch (e) {
    ElMessage.error(e.message || '加载图表失败');
  }
}

async function onQueryChange(id) {
  queryId.value = id;
  draft.queryId = id;
  await runQuery();
  draft.config = defaultChartConfig(draft.config.type, columns.value);
}

async function runQuery() {
  const q = queries.value.find((item) => item.id === queryId.value);
  if (!q) {
    ElMessage.warning('请先保存一个查询作为图表数据源');
    return;
  }
  running.value = true;
  try {
    result.value = await biApi.runQuery({ ast: q.ast, queryId: q.id });
  } catch (e) {
    ElMessage.error(e.message || '查询失败');
  } finally {
    running.value = false;
  }
}

function newChart() {
  resetDraft(draft.config.type);
}

function applyJson(silent = false) {
  try {
    const parsed = JSON.parse(configText.value);
    if (!parsed || typeof parsed !== 'object') throw new Error('配置必须是 JSON 对象');
    if (!CHART_TYPES.some((t) => t.type === parsed.type)) throw new Error(`未知图表类型：${parsed.type}`);
    draft.config = { ...defaultChartConfig(parsed.type, columns.value), ...parsed };
    syncConfigText();
    if (!silent) ElMessage.success('配置已应用');
    return true;
  } catch (e) {
    if (!silent) ElMessage.error(`JSON 配置无效：${e.message}`);
    return false;
  }
}

async function save() {
  if (!canSave.value) {
    ElMessage.warning('请选择查询并至少配置一个指标字段');
    return;
  }
  if (configText.value !== JSON.stringify(draft.config, null, 2) && !applyJson(true)) return;
  saving.value = true;
  try {
    const payload = { name: draft.name.trim() || '未命名图表', queryId: queryId.value, config: draft.config };
    const saved = draft.id
      ? await biApi.updateChart(draft.id, payload)
      : await biApi.createChart(payload);
    applyChart(saved);
    charts.value = await biApi.listCharts();
    ElMessage.success('图表已保存');
  } catch (e) {
    ElMessage.error(e.message || '保存失败');
  } finally {
    saving.value = false;
  }
}

async function remove() {
  if (!draft.id) return;
  try {
    await ElMessageBox.confirm(`删除图表「${draft.name}」？`, '提示', { type: 'warning' });
    await biApi.removeChart(draft.id);
    charts.value = await biApi.listCharts();
    resetDraft(draft.config.type);
    ElMessage.success('已删除');
  } catch (e) {
    if (e !== 'cancel' && e?.message) ElMessage.error(e.message);
  }
}

async function share() {
  if (!draft.id) {
    ElMessage.warning('请先保存图表');
    return;
  }
  try {
    const res = await biApi.shareChart(draft.id);
    shareToken.value = res.token;
    charts.value = await biApi.listCharts();
    ElMessage.success('分享链接已生成');
  } catch (e) {
    ElMessage.error(e.message || '分享失败');
  }
}

async function copyShare() {
  try {
    await navigator.clipboard.writeText(shareUrl.value);
    ElMessage.success('已复制分享链接');
  } catch {
    ElMessage.warning('复制失败，请手动选择');
  }
}

async function copyEmbed() {
  try {
    await navigator.clipboard.writeText(`<iframe src="${embedUrl.value}" style="width:100%;height:520px;border:0"></iframe>`);
    ElMessage.success('已复制嵌入代码');
  } catch {
    ElMessage.warning('复制失败，请手动选择');
  }
}

watch(() => draft.config, syncConfigText, { deep: true });
onMounted(() => {
  void ensurePluginCharts();
  loadBase();
});
</script>

<style scoped>
.cv { padding: 4px 0 24px; }
.cv-bar { display: flex; align-items: flex-end; justify-content: space-between; flex-wrap: wrap; gap: 12px; }
.cv-eyebrow { margin: 0 0 4px; color: var(--el-color-primary); font-size: 11px; font-weight: 700; letter-spacing: 0.14em; }
.cv-title { margin: 0; font-size: 20px; font-weight: 600; }
.cv-actions { display: flex; flex-wrap: wrap; gap: 8px; }
.cv-alert { margin-top: 10px; }
.cv-grid { display: grid; grid-template-columns: 300px minmax(0, 1fr); gap: 16px; margin-top: 14px; }
.cv-side, .cv-main { min-width: 0; }
.cv-side { padding: 14px; border: 1px solid var(--el-border-color-lighter); border-radius: 8px; background: var(--el-bg-color); }
.cv-side-title { margin: 0 0 8px; font-size: 13px; font-weight: 600; }
.cv-side-title:not(:first-child) { margin-top: 18px; }
.cv-run { width: 100%; margin-top: 10px; }
.cv-side-hint { margin-top: 12px; color: var(--el-text-color-secondary); font-size: 12px; line-height: 1.6; }
.cv-form { padding: 14px; border: 1px solid var(--el-border-color-lighter); border-radius: 8px; background: var(--el-bg-color); }
.cv-type-group { display: flex; flex-wrap: wrap; gap: 6px; align-items: center; }
.cv-type-group + .cv-type-group { margin-top: 6px; }
.cv-type-label { width: 72px; color: var(--el-text-color-secondary); font-size: 12px; }
.cv-row { display: flex; flex-wrap: wrap; align-items: center; gap: 8px; }
.cv-field-name { min-width: 130px; color: var(--el-text-color-secondary); font-size: 12px; }
.cv-json { width: 100%; }
.cv-apply { margin-top: 8px; }
.cv-preview { margin-top: 16px; padding: 14px; border: 1px solid var(--el-border-color-lighter); border-radius: 8px; background: var(--el-bg-color); }
.cv-preview-head { display: flex; justify-content: space-between; margin-bottom: 10px; font-size: 13px; font-weight: 600; }
.cv-preview-meta { color: var(--el-text-color-secondary); font-size: 12px; font-weight: 400; }
@media (max-width: 1100px) { .cv-grid { grid-template-columns: 1fr; } }
</style>
