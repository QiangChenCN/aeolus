<template>
  <div class="dv">
    <div class="dv-bar">
      <div>
        <p class="dv-eyebrow">AEOLUS BI · PHASE 4</p>
        <h1 class="dv-title">仪表盘工作台</h1>
      </div>
      <div class="dv-actions">
        <el-button v-if="canEdit" @click="newDashboard">新建</el-button>
        <el-button v-if="canEdit" @click="applyTemplate('overview')">从模板新建</el-button>
        <el-button v-if="canEdit" type="primary" :loading="saving" @click="save">保存</el-button>
        <el-button v-if="canEdit" :disabled="!draft.id" @click="publish">{{ draft.published ? '取消发布' : '发布' }}</el-button>
        <el-button v-if="canEdit" :disabled="!draft.id" @click="saveVersion">保存版本</el-button>
        <el-button :disabled="!draft.id" @click="openVersions">版本历史</el-button>
        <el-button :disabled="!draft.id" @click="openJson">导入 / 导出 JSON</el-button>
        <el-button v-if="canEdit" :disabled="!draft.id" @click="removeDashboard">删除</el-button>
        <el-button v-if="canEdit" @click="editable = !editable">{{ editable ? '预览模式' : '编辑模式' }}</el-button>
      </div>
    </div>

    <el-alert v-if="draft.published" type="success" :closable="false" class="dv-alert" title="该仪表盘已发布" />

    <div class="dv-grid">
      <aside class="dv-side">
        <div class="dv-side-title">已保存看板</div>
        <el-table :data="dashboards" border size="small" height="210" @row-click="loadDashboard">
          <el-table-column prop="name" label="名称" min-width="130" show-overflow-tooltip />
          <el-table-column label="状态" width="70">
            <template #default="{ row }">{{ row.published ? '已发布' : '草稿' }}</template>
          </el-table-column>
        </el-table>

        <div class="dv-side-title">添加组件</div>
        <div class="dv-add">
          <el-button v-if="canEdit" size="small" @click="addItem('chart')">图表</el-button>
          <el-button v-if="canEdit" size="small" @click="addItem('table')">表格</el-button>
          <el-button v-if="canEdit" size="small" @click="addItem('text')">文本</el-button>
          <el-button v-if="canEdit" size="small" @click="addItem('filter')">筛选器</el-button>
          <el-button v-if="canEdit" size="small" @click="addItem('action')">动作</el-button>
        </div>

        <div class="dv-side-title">可用图表</div>
        <div class="dv-source-list">
          <div v-for="c in charts" :key="c.id" class="dv-source">
            <span>{{ c.name }}</span>
            <el-button link type="primary" @click="addItem('chart', c)">添加</el-button>
          </div>
          <div v-if="!charts.length" class="dv-hint">暂无保存的图表</div>
        </div>

        <div class="dv-side-title">可用查询</div>
        <div class="dv-source-list">
          <div v-for="q in queries" :key="q.id" class="dv-source">
            <span>{{ q.name || q.id }}</span>
            <el-button link type="primary" @click="addItem('chart', q)">添加</el-button>
          </div>
          <div v-if="!queries.length" class="dv-hint">暂无保存的查询</div>
        </div>
      </aside>

      <main class="dv-main">
        <el-form :model="draft" inline size="small" class="dv-form">
          <el-form-item label="名称"><el-input v-model="draft.name" style="width: 220px" /></el-form-item>
          <el-form-item label="布局">
            <el-select v-model="draft.layoutMode" style="width: 110px">
              <el-option label="网格" value="grid" />
              <el-option label="自由" value="free" />
            </el-select>
          </el-form-item>
          <el-form-item>
            <el-checkbox v-model="draft.interactions.linkage" :disabled="!editable">跨图表联动</el-checkbox>
            <el-checkbox v-model="draft.interactions.drilldown" :disabled="!editable">点击下钻</el-checkbox>
          </el-form-item>
          <el-form-item><el-button :loading="running" @click="runItems">刷新数据</el-button></el-form-item>
        </el-form>

        <div v-if="draft.filters.length" class="dv-filterbar">
          <DashboardFilter
            v-for="f in draft.filters"
            :key="f.id"
            :filter="f"
            :model-value="filterValues[f.id]"
            :options="optionsFor(f)"
            @update:model-value="onFilterChange(f.id, $event)"
            @clear="clearFilter(f.id)"
          />
          <el-button v-if="Object.keys(linkedFilters).length" link type="warning" @click="clearLinks">清除联动</el-button>
        </div>

        <DashboardGrid
          :items="draft.items"
          :editable="editable && canEdit"
          :selected-id="selectedItem?.id || ''"
          @update:items="onItemsUpdate"
          @select="selectedItem = $event"
          @remove="removeItem"
        >
          <template #item="{ item }">
            <div v-if="item.type === 'chart' || item.type === 'table'" class="dv-chart-item" @dblclick="drilldown(item)">
              <div v-if="dataOf(item).error" class="dv-error">{{ dataOf(item).error }}</div>
              <ChartRenderer
                :config="dataOf(item).config"
                :columns="dataOf(item).columns"
                :rows="dataOf(item).rows"
                :height="chartHeight(item)"
                :interactive="!!draft.interactions?.linkage || !!draft.interactions?.drilldown"
                @chart-click="onChartClick(item, $event)"
              />
              <div class="dv-item-tools">
                <el-button link type="primary" @click="drilldown(item)">明细</el-button>
                <el-button link type="primary" @click="selectedItem = item">设置</el-button>
              </div>
            </div>

            <el-input
              v-else-if="item.type === 'text'"
              v-model="item.content"
              type="textarea"
              resize="none"
              class="dv-text"
              :disabled="!editable"
              placeholder="输入注释内容"
            />

            <DashboardFilter
              v-else-if="item.type === 'filter'"
              :filter="findFilter(item.filterId)"
              :model-value="filterValues[item.filterId]"
              :options="optionsFor(findFilter(item.filterId))"
              :width="180"
              @update:model-value="onFilterChange(item.filterId, $event)"
              @clear="clearFilter(item.filterId)"
            />

            <div v-else-if="item.type === 'action'" class="dv-action">
              <el-button type="primary" size="small" @click="runAction(item)">{{ item.content || '执行动作' }}</el-button>
            </div>
          </template>
        </DashboardGrid>
      </main>
    </div>

    <el-drawer v-model="itemDrawer" title="组件设置" size="420px">
      <el-form v-if="selectedItem" :model="selectedItem" label-width="92px" size="small">
        <el-form-item label="标题"><el-input v-model="selectedItem.title" /></el-form-item>
        <el-form-item label="类型">
          <el-select v-model="selectedItem.type" style="width: 100%">
            <el-option v-for="t in ITEM_TYPES" :key="t.value" :label="t.label" :value="t.value" />
          </el-select>
        </el-form-item>
        <template v-if="['chart', 'table'].includes(selectedItem.type)">
          <el-form-item label="图表"><el-select v-model="selectedItem.chartId" clearable filterable style="width: 100%">
            <el-option v-for="c in charts" :key="c.id" :label="c.name" :value="c.id" />
          </el-select></el-form-item>
          <el-form-item label="查询"><el-select v-model="selectedItem.queryId" clearable filterable style="width: 100%">
            <el-option v-for="q in queries" :key="q.id" :label="q.name || q.id" :value="q.id" />
          </el-select></el-form-item>
        </template>
        <el-form-item v-if="selectedItem.type === 'filter'" label="筛选器">
          <el-select v-model="selectedItem.filterId" clearable style="width: 100%">
            <el-option v-for="f in draft.filters" :key="f.id" :label="f.name" :value="f.id" />
          </el-select>
        </el-form-item>
        <el-form-item label="联动字段"><el-input v-model="selectedItem.linkField" placeholder="点击图表时作为筛选字段" /></el-form-item>
        <el-form-item label="下钻查询"><el-select v-model="selectedItem.drillQueryId" clearable filterable style="width: 100%">
          <el-option v-for="q in queries" :key="q.id" :label="q.name || q.id" :value="q.id" />
        </el-select></el-form-item>
        <el-form-item label="内容"><el-input v-model="selectedItem.content" type="textarea" :rows="3" /></el-form-item>
        <el-form-item label="布局 X"><el-input-number v-model="selectedItem.layout.x" :min="0" :max="11" /></el-form-item>
        <el-form-item label="布局 Y"><el-input-number v-model="selectedItem.layout.y" :min="0" :max="999" /></el-form-item>
        <el-form-item label="宽度"><el-input-number v-model="selectedItem.layout.w" :min="1" :max="12" /></el-form-item>
        <el-form-item label="高度"><el-input-number v-model="selectedItem.layout.h" :min="1" :max="40" /></el-form-item>
        <el-form-item>
          <el-button v-if="canEdit" type="danger" @click="removeItem(selectedItem); itemDrawer = false">删除组件</el-button>
        </el-form-item>
      </el-form>
    </el-drawer>

    <el-dialog v-model="versionVisible" title="版本历史" width="720px">
      <el-table :data="versions" border size="small">
        <el-table-column prop="version" label="版本" width="80" />
        <el-table-column prop="createdBy" label="保存人" width="140" />
        <el-table-column prop="createdAt" label="时间" min-width="180" />
        <el-table-column label="操作" width="120">
          <template #default="{ row }">
            <el-button v-if="canEdit" link type="primary" @click="restoreVersion(row)">恢复</el-button>
          </template>
        </el-table-column>
      </el-table>
      <div v-if="!versions.length" class="dv-hint">还没有版本记录，保存看板或点击「保存版本」后生成。</div>
    </el-dialog>

    <el-dialog v-model="jsonVisible" title="JSON 导入 / 导出" width="720px">
      <el-alert type="info" :closable="false" class="dv-alert">
        导出包含名称、组件、筛选器、布局与交互配置；导入会还原到当前编辑中的看板。
      </el-alert>
      <el-input v-model="jsonText" type="textarea" :rows="16" class="dv-json" />
      <template #footer>
        <el-button @click="exportJson">导出为 JSON</el-button>
        <el-button v-if="canEdit" type="primary" @click="applyJson">应用导入</el-button>
      </template>
    </el-dialog>
  </div>
</template>

<script setup>
import { onMounted, reactive, ref, watch } from 'vue';
import { useRoute, useRouter } from 'vue-router';
import { ElMessage, ElMessageBox } from 'element-plus';
import { biApi } from './api.js';
import { useBiPerm } from './use-bi-perm.js';
import DashboardGrid from './DashboardGrid.vue';
import DashboardFilter from './DashboardFilter.vue';
import ChartRenderer from './ChartRenderer.vue';
import { ensurePluginCharts } from './chart-registry.js';

const ITEM_TYPES = [
  { label: '图表', value: 'chart' }, { label: '表格', value: 'table' },
  { label: '文本', value: 'text' }, { label: '筛选器', value: 'filter' },
  { label: '动作', value: 'action' },
];

const route = useRoute();
const router = useRouter();
const { canEdit } = useBiPerm();
const dashboards = ref([]);
const charts = ref([]);
const queries = ref([]);
const versions = ref([]);
const versionVisible = ref(false);
const jsonVisible = ref(false);
const jsonText = ref('');
const itemDrawer = ref(false);
const selectedItem = ref(null);
const saving = ref(false);
const running = ref(false);
const editable = ref(true);

const draft = reactive({
  id: '', name: '未命名仪表盘', version: 1, published: false,
  items: [], filters: [], layoutMode: 'grid', theme: '', description: '',
  interactions: { linkage: true, drilldown: true },
});
const itemData = reactive({});
const filterValues = reactive({});
const linkedFilters = reactive({});

const clone = (value) => JSON.parse(JSON.stringify(value ?? null));

function findFilter(id) {
  return draft.filters.find((f) => f.id === id)
    || { id: '', name: '筛选器', field: '', control: 'text', op: 'eq' };
}

function chartConfigOf(item) {
  if (item.type === 'table') return { type: 'table', xField: '', yFields: [], format: {} };
  const chart = charts.value.find((c) => c.id === item.chartId);
  return chart?.config || { type: 'bar', xField: '', yFields: [], format: {} };
}

function queryOf(item) {
  const chart = charts.value.find((c) => c.id === item.chartId);
  const queryId = item.queryId || chart?.queryId;
  return queries.value.find((q) => q.id === queryId) || null;
}

function dataOf(item) {
  return itemData[item.id] || { columns: [], rows: [], config: chartConfigOf(item), error: '' };
}

function chartHeight(item) {
  const h = item.layout?.h || 4;
  return Math.max(120, h * 80 + (h - 1) * 12 - 46);
}

function optionsFor(filter) {
  if (!filter?.field) return [];
  if (filter.options?.length) return filter.options;
  const values = new Set();
  for (const data of Object.values(itemData)) {
    for (const row of data.rows || []) {
      const value = row?.[filter.field];
      if (value !== null && value !== undefined && value !== '') values.add(value);
    }
  }
  return [...values].slice(0, 100).map((v) => ({ label: String(v), value: v }));
}

function filterAppliesTo(filter, item) {
  return !filter.appliesTo?.length || filter.appliesTo.includes(item.id);
}

function queryPayloadFor(item) {
  const query = queryOf(item);
  if (!query) return null;
  const ast = clone(query.ast) || {};
  const filters = [...(ast.filters || [])];
  for (const f of draft.filters) {
    const value = filterValues[f.id];
    if (!filterAppliesTo(f, item) || value === null || value === undefined || value === '') continue;
    filters.push({
      field: f.field,
      op: f.op,
      value: Array.isArray(value) && !['in', 'not_in'].includes(f.op) ? value[0] : value,
    });
  }
  const config = chartConfigOf(item);
  for (const [field, value] of Object.entries(linkedFilters)) {
    if (item.linkField !== field && config.xField !== field && config.seriesField !== field) continue;
    filters.push({ field, op: 'eq', value });
  }
  return { ast: { ...ast, filters }, queryId: query.id };
}

async function runItems() {
  running.value = true;
  const targets = draft.items.filter((item) => ['chart', 'table'].includes(item.type));
  await Promise.all(targets.map(async (item) => {
    const payload = queryPayloadFor(item);
    if (!payload) {
      itemData[item.id] = { columns: [], rows: [], config: chartConfigOf(item), error: '未绑定可执行的查询' };
      return;
    }
    try {
      const result = await biApi.runQuery(payload);
      itemData[item.id] = {
        columns: result.columns || [], rows: result.rows || [], config: chartConfigOf(item), error: '',
      };
    } catch (e) {
      itemData[item.id] = { columns: [], rows: [], config: chartConfigOf(item), error: e.message || '查询失败' };
    }
  }));
  running.value = false;
}

function syncUrl() {
  const query = { ...route.query };
  for (const f of draft.filters) {
    const key = `f_${f.field}`;
    const value = filterValues[f.id];
    if (value === null || value === undefined || value === '') delete query[key];
    else query[key] = Array.isArray(value) ? value.join(',') : String(value);
  }
  for (const [field, value] of Object.entries(linkedFilters)) {
    query[`link_${field}`] = String(value);
  }
  router.replace({ query });
}

function readUrlFilters() {
  for (const f of draft.filters) {
    const value = route.query[`f_${f.field}`];
    if (value === undefined) {
      filterValues[f.id] = clone(f.defaultValue) ?? null;
      continue;
    }
    const text = Array.isArray(value) ? value[0] : String(value);
    filterValues[f.id] = ['in', 'not_in'].includes(f.op) ? text.split(',').filter(Boolean) : text;
  }
  for (const [key, value] of Object.entries(route.query)) {
    if (key.startsWith('link_')) linkedFilters[key.slice(5)] = String(value);
  }
}

function onFilterChange(id, value) {
  filterValues[id] = value;
  syncUrl();
  runItems();
}

function clearFilter(id) {
  filterValues[id] = null;
  syncUrl();
  runItems();
}

function onChartClick(item, payload) {
  if (!draft.interactions?.linkage || !payload.field) return;
  linkedFilters[payload.field] = payload.value;
  syncUrl();
  runItems();
  ElMessage.info(`已联动筛选：${payload.field} = ${payload.name}`);
}

function clearLinks() {
  for (const key of Object.keys(linkedFilters)) delete linkedFilters[key];
  syncUrl();
  runItems();
}

function drilldown(item) {
  if (!draft.interactions?.drilldown) return;
  const query = queryOf(item);
  if (!query) {
    ElMessage.warning('该组件未绑定查询');
    return;
  }
  const config = chartConfigOf(item);
  const field = item.linkField || config.xField || Object.keys(linkedFilters)[0] || '';
  const queryParams = { queryId: query.id };
  if (field) {
    queryParams.filterField = field;
    if (linkedFilters[field] !== undefined) queryParams.filterValue = String(linkedFilters[field]);
  }
  router.push({ path: '/bi/query', query: queryParams });
}

function runAction(item) {
  if (item.drillQueryId) {
    router.push({ path: '/bi/query', query: { queryId: item.drillQueryId } });
    return;
  }
  if (/^https?:\/\//.test(String(item.content || ''))) {
    window.open(item.content, '_blank', 'noopener');
    return;
  }
  ElMessage.info('该动作未配置目标查询或链接');
}

function nextLayout() {
  const bottom = draft.items.reduce((max, item) => Math.max(max, item.layout.y + item.layout.h), 0);
  return { x: 0, y: bottom, w: 6, h: 4 };
}

function addItem(type, source) {
  const item = {
    id: `item_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`,
    type,
    title: source?.name || '',
    layout: nextLayout(),
    content: type === 'text' ? '输入注释内容' : '',
  };
  if (type === 'chart' || type === 'table') {
    if (source?.ast) item.queryId = source.id;
    else if (source?.queryId) item.chartId = source.id;
  }
  if (type === 'filter') item.filterId = draft.filters[0]?.id || '';
  draft.items.push(item);
  selectedItem.value = item;
  itemDrawer.value = true;
  if (['chart', 'table'].includes(type)) runItems();
}

function removeItem(item) {
  if (!item) return;
  draft.items = draft.items.filter((i) => i.id !== item.id);
  delete itemData[item.id];
  if (selectedItem.value?.id === item.id) selectedItem.value = null;
}

function onItemsUpdate(items) {
  draft.items = items;
  if (selectedItem.value) selectedItem.value = items.find((i) => i.id === selectedItem.value.id) || null;
}

function resetDraft() {
  draft.id = '';
  draft.name = '未命名仪表盘';
  draft.version = 1;
  draft.published = false;
  draft.items = [];
  draft.filters = [];
  draft.layoutMode = 'grid';
  draft.theme = '';
  draft.description = '';
  draft.interactions = { linkage: true, drilldown: true };
  selectedItem.value = null;
  for (const key of Object.keys(itemData)) delete itemData[key];
  for (const key of Object.keys(filterValues)) delete filterValues[key];
  for (const key of Object.keys(linkedFilters)) delete linkedFilters[key];
}

function newDashboard() {
  resetDraft();
  ElMessage.success('已新建空白看板');
}

function applyTemplate() {
  resetDraft();
  const chartSources = [
    ...charts.value.slice(0, 3).map((c) => ({ item: { chartId: c.id, title: c.name }, query: queries.value.find((q) => q.id === c.queryId) })),
  ];
  for (const q of queries.value) {
    if (chartSources.length >= 3) break;
    chartSources.push({ item: { queryId: q.id, title: q.name || q.id }, query: q });
  }
  while (chartSources.length < 3) {
    chartSources.push({ item: { title: `示例图表 ${chartSources.length + 1}` }, query: null });
  }
  const chartItems = chartSources.slice(0, 3).map((source, i) => ({
    id: `tpl_chart_${i + 1}`,
    type: 'chart',
    ...source.item,
    layout: { x: (i % 2) * 6, y: Math.floor(i / 2) * 4, w: 6, h: 4 },
  }));
  const ast = chartSources.find((s) => s.query)?.query?.ast || {};
  const fields = [
    ...(ast.dimensions || []),
    ast.time?.field,
    ...(ast.metrics || []).map((m) => m.field),
  ].filter(Boolean).slice(0, 2);
  while (fields.length < 2) fields.push(`字段${fields.length + 1}`);
  const filters = fields.map((field, i) => ({
    id: `tpl_filter_${i + 1}`,
    name: field,
    field,
    op: 'eq',
    control: 'select',
    appliesTo: chartItems.map((item) => item.id),
  }));
  const filterItems = filters.map((f, i) => ({
    id: `tpl_item_${i + 1}`, type: 'filter', filterId: f.id, title: f.name,
    layout: { x: i * 3, y: 8, w: 3, h: 2 },
  }));
  draft.items = [...chartItems, ...filterItems];
  draft.filters = filters;
  readUrlFilters();
  runItems();
  ElMessage.success('已套用「总览」模板：3 图表 + 2 筛选器');
}

async function loadBase() {
  try {
    const [savedDashboards, savedCharts, savedQueries] = await Promise.all([
      biApi.listDashboards(), biApi.listCharts(), biApi.listSavedQueries(),
    ]);
    dashboards.value = savedDashboards;
    charts.value = savedCharts;
    queries.value = savedQueries;
    if (route.query.dashboard) {
      const row = savedDashboards.find((d) => d.id === route.query.dashboard);
      if (row) await loadDashboard(row);
    }
  } catch (e) {
    ElMessage.error(e.message || '加载仪表盘工作台失败');
  }
}

function applyDashboard(row) {
  const config = row.config || {};
  draft.id = row.id;
  draft.name = row.name;
  draft.version = row.version;
  draft.published = !!row.published;
  draft.items = clone(config.items) || [];
  draft.filters = clone(config.filters) || [];
  draft.layoutMode = config.layoutMode || 'grid';
  draft.theme = config.theme || '';
  draft.description = config.description || '';
  draft.interactions = config.interactions || { linkage: true, drilldown: true };
  selectedItem.value = null;
  for (const key of Object.keys(itemData)) delete itemData[key];
  readUrlFilters();
}

async function loadDashboard(row) {
  try {
    applyDashboard(await biApi.getDashboard(row.id));
    await runItems();
  } catch (e) {
    ElMessage.error(e.message || '加载仪表盘失败');
  }
}

function payload() {
  return {
    name: draft.name.trim() || '未命名仪表盘',
    config: {
      id: draft.id,
      name: draft.name,
      items: clone(draft.items),
      filters: clone(draft.filters),
      layoutMode: draft.layoutMode,
      theme: draft.theme,
      description: draft.description,
      interactions: clone(draft.interactions),
      version: draft.version,
    },
  };
}

async function save() {
  saving.value = true;
  try {
    const saved = draft.id ? await biApi.updateDashboard(draft.id, payload()) : await biApi.createDashboard(payload());
    applyDashboard(saved);
    dashboards.value = await biApi.listDashboards();
    await runItems();
    ElMessage.success('仪表盘已保存');
  } catch (e) {
    ElMessage.error(e.message || '保存失败');
  } finally {
    saving.value = false;
  }
}

async function publish() {
  if (!draft.id) {
    ElMessage.warning('请先保存仪表盘');
    return;
  }
  try {
    const saved = await biApi.publishDashboard(draft.id, { published: !draft.published });
    applyDashboard(saved);
    dashboards.value = await biApi.listDashboards();
    ElMessage.success(saved.published ? '已发布' : '已取消发布');
  } catch (e) {
    ElMessage.error(e.message || '发布失败');
  }
}

async function removeDashboard() {
  if (!draft.id) return;
  try {
    await ElMessageBox.confirm(`删除仪表盘「${draft.name}」？`, '提示', { type: 'warning' });
    await biApi.removeDashboard(draft.id);
    dashboards.value = await biApi.listDashboards();
    resetDraft();
    ElMessage.success('已删除');
  } catch (e) {
    if (e !== 'cancel' && e?.message) ElMessage.error(e.message);
  }
}

async function saveVersion() {
  if (!draft.id) {
    ElMessage.warning('请先保存仪表盘');
    return;
  }
  try {
    versions.value = await biApi.saveDashboardVersion(draft.id);
    versionVisible.value = true;
    ElMessage.success('版本快照已保存');
  } catch (e) {
    ElMessage.error(e.message || '保存版本失败');
  }
}

async function openVersions() {
  if (!draft.id) {
    ElMessage.warning('请先保存仪表盘');
    return;
  }
  try {
    versions.value = await biApi.listDashboardVersions(draft.id);
    versionVisible.value = true;
  } catch (e) {
    ElMessage.error(e.message || '加载版本失败');
  }
}

async function restoreVersion(row) {
  try {
    await ElMessageBox.confirm(`恢复版本 v${row.version}？当前内容会先自动存为新版本。`, '提示', { type: 'warning' });
    const saved = await biApi.updateDashboard(draft.id, { name: draft.name, config: row.config });
    applyDashboard(saved);
    versionVisible.value = false;
    await runItems();
    ElMessage.success('已恢复版本');
  } catch (e) {
    if (e !== 'cancel' && e?.message) ElMessage.error(e.message);
  }
}

function exportJson() {
  jsonText.value = JSON.stringify({ name: draft.name, ...payload().config }, null, 2);
  const blob = new Blob([jsonText.value], { type: 'application/json' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = `bi_dashboard_${draft.id || 'new'}.json`;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

function openJson() {
  jsonText.value = JSON.stringify({ name: draft.name, ...payload().config }, null, 2);
  jsonVisible.value = true;
}

function applyJson() {
  try {
    const parsed = JSON.parse(jsonText.value);
    const config = parsed.config || parsed;
    if (!Array.isArray(config.items) || !Array.isArray(config.filters)) throw new Error('缺少 items / filters 数组');
    const sameId = !parsed.id || !dashboards.value.some((d) => d.id === parsed.id) || parsed.id === draft.id;
    draft.id = sameId ? (parsed.id || draft.id) : '';
    draft.name = parsed.name || config.name || draft.name;
    draft.items = clone(config.items);
    draft.filters = clone(config.filters);
    draft.layoutMode = config.layoutMode || 'grid';
    draft.theme = config.theme || '';
    draft.description = config.description || '';
    draft.interactions = config.interactions || { linkage: true, drilldown: true };
    draft.version = Number(config.version) || draft.version;
    selectedItem.value = null;
    for (const key of Object.keys(itemData)) delete itemData[key];
    for (const key of Object.keys(filterValues)) delete filterValues[key];
    for (const key of Object.keys(linkedFilters)) delete linkedFilters[key];
    readUrlFilters();
    jsonVisible.value = false;
    runItems();
    ElMessage.success('配置已导入');
  } catch (e) {
    ElMessage.error(`JSON 无效：${e.message}`);
  }
}

watch(
  () => draft.items.map((i) => `${i.id}:${i.type}:${i.chartId || ''}:${i.queryId || ''}`).join('|'),
  () => runItems(),
);
watch(selectedItem, (item) => { if (item) itemDrawer.value = true; });
onMounted(() => {
  void ensurePluginCharts();
  loadBase();
});
</script>

<style scoped>
.dv { padding: 4px 0 24px; }
.dv-bar { display: flex; align-items: flex-end; justify-content: space-between; flex-wrap: wrap; gap: 12px; }
.dv-eyebrow { margin: 0 0 4px; color: var(--el-color-primary); font-size: 11px; font-weight: 700; letter-spacing: 0.14em; }
.dv-title { margin: 0; font-size: 20px; font-weight: 600; }
.dv-actions { display: flex; flex-wrap: wrap; gap: 8px; }
.dv-alert { margin-top: 10px; }
.dv-grid { display: grid; grid-template-columns: 280px minmax(0, 1fr); gap: 16px; margin-top: 14px; }
.dv-side, .dv-main { min-width: 0; }
.dv-side { padding: 14px; border: 1px solid var(--el-border-color-lighter); border-radius: 8px; background: var(--el-bg-color); }
.dv-side-title { margin: 0 0 8px; font-size: 13px; font-weight: 600; }
.dv-side-title:not(:first-child) { margin-top: 18px; }
.dv-add { display: flex; flex-wrap: wrap; gap: 6px; }
.dv-source-list { max-height: 160px; overflow: auto; }
.dv-source { display: flex; align-items: center; justify-content: space-between; gap: 8px; padding: 3px 0; font-size: 12px; }
.dv-hint { color: var(--el-text-color-secondary); font-size: 12px; }
.dv-form { padding: 10px 12px; border: 1px solid var(--el-border-color-lighter); border-radius: 8px; background: var(--el-bg-color); }
.dv-filterbar { display: flex; flex-wrap: wrap; align-items: center; gap: 16px; margin: 12px 0; padding: 10px 12px; border: 1px solid var(--el-border-color-lighter); border-radius: 8px; background: var(--el-bg-color); }
.dv-chart-item { display: flex; flex-direction: column; height: 100%; }
.dv-chart-item :deep(.cr) { flex: 1; min-height: 0; }
.dv-item-tools { display: flex; justify-content: flex-end; gap: 8px; }
.dv-text { width: 100%; height: 100%; }
.dv-action { display: flex; align-items: center; justify-content: center; height: 100%; }
.dv-error { padding: 6px 8px; color: var(--el-color-danger); font-size: 12px; }
.dv-json { width: 100%; }
@media (max-width: 1100px) { .dv-grid { grid-template-columns: 1fr; } }
</style>
