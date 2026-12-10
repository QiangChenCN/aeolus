<template>
  <div class="cr" v-loading="loading" :style="{ minHeight: `${height}px` }">
    <el-empty v-if="!rows.length && !loading" description="暂无数据，请先运行查询" :image-size="70" />

    <div v-else-if="meta.category === 'echarts'" ref="chartEl" class="cr-canvas" :style="{ height: `${height}px` }" />

    <PivotTable
      v-else-if="meta.category === 'pivot'"
      :columns="columns"
      :rows="rows"
      :config="config"
    />

    <el-table
      v-else-if="meta.category === 'table'"
      :data="rows"
      border
      size="small"
      :height="height"
      show-overflow-tooltip
    >
      <el-table-column
        v-for="c in columns"
        :key="c.name"
        :prop="c.name"
        :label="c.label || c.name"
        min-width="140"
        sortable
      >
        <template #default="{ row }">{{ displayValue(row[c.name], c.name) }}</template>
      </el-table-column>
    </el-table>

    <div v-else-if="meta.category === 'number'" class="cr-number">
      <div class="cr-number-label">{{ labelOf(metricField) }}</div>
      <div class="cr-number-value" :style="{ color: numberColor }">{{ formattedNumber }}</div>
      <div class="cr-number-hint">共 {{ rows.length }} 行 · 取最后一行</div>
    </div>
  </div>
</template>

<script setup>
import { computed, nextTick, onBeforeUnmount, onMounted, ref, watch } from 'vue';
import { ElMessage } from 'element-plus';
import { buildChartOption, chartMeta, echarts, formatValue, isEchartsType, thresholdColor } from './chart-registry.js';
import PivotTable from './PivotTable.vue';

const props = defineProps({
  config: { type: Object, default: () => ({ type: 'bar', yFields: [] }) },
  columns: { type: Array, default: () => [] },
  rows: { type: Array, default: () => [] },
  height: { type: Number, default: 380 },
  loading: { type: Boolean, default: false },
  interactive: { type: Boolean, default: false },
});
const emit = defineEmits(['chart-click']);

const chartEl = ref(null);
let chart = null;
let observer = null;

const meta = computed(() => chartMeta(props.config?.type));
const metricField = computed(() => props.config?.yFields?.[0] || props.columns[0]?.name || '');
const formattedNumber = computed(() => formatValue(props.rows.at(-1)?.[metricField.value], props.config?.format?.[metricField.value]));
const numberColor = computed(() =>
  thresholdColor(props.rows.at(-1)?.[metricField.value], props.config, metricField.value) || 'var(--el-color-primary)',
);

function labelOf(field) {
  return props.columns.find((c) => c.name === field)?.label || field || '—';
}

function displayValue(value, field) {
  return formatValue(value, props.config?.format?.[field]);
}

async function render() {
  if (!isEchartsType(props.config?.type)) return;
  await nextTick();
  if (!chartEl.value) return;
  if (!chart) {
    chart = echarts.init(chartEl.value);
    if (typeof ResizeObserver !== 'undefined') {
      observer = new ResizeObserver(() => chart?.resize());
      observer.observe(chartEl.value);
    }
  }
  chart.setOption(buildChartOption(props.config, props.columns, props.rows) || {}, true);
  chart.off('click');
  if (props.interactive) {
    chart.on('click', (params) => {
      const raw = Array.isArray(params.value) ? params.value[params.value.length - 1] : params.value;
      const field = props.config?.xField || props.config?.seriesField || props.config?.yFields?.[0] || '';
      emit('chart-click', {
        field,
        name: params.name ?? String(raw ?? ''),
        value: raw,
        seriesName: params.seriesName || '',
      });
    });
  }
}

function exportPng() {
  if (!chart) {
    ElMessage.warning('当前图表类型不支持 PNG 导出');
    return;
  }
  const url = chart.getDataURL({ pixelRatio: 2, backgroundColor: '#ffffff' });
  const a = document.createElement('a');
  a.href = url;
  a.download = `bi_chart_${Date.now()}.png`;
  document.body.appendChild(a);
  a.click();
  a.remove();
}

defineExpose({ exportPng, getInstance: () => chart });

watch(() => [props.config, props.rows, props.columns, props.height, props.interactive], render, { deep: true });
onMounted(render);
onBeforeUnmount(() => {
  observer?.disconnect();
  chart?.dispose();
  chart = null;
});
</script>

<style scoped>
.cr { width: 100%; }
.cr-canvas { width: 100%; }
.cr-number {
  display: flex;
  flex-direction: column;
  justify-content: center;
  min-height: 220px;
  padding: 24px 32px;
  border: 1px solid var(--el-border-color-lighter);
  border-radius: 8px;
  background: var(--el-bg-color);
}
.cr-number-label { color: var(--el-text-color-secondary); font-size: 14px; }
.cr-number-value { margin: 12px 0; font-size: 48px; font-weight: 700; line-height: 1.1; }
.cr-number-hint { color: var(--el-text-color-placeholder); font-size: 12px; }
</style>
