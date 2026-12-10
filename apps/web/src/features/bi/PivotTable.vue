<template>
  <div class="pivot">
    <div class="pivot-meta">
      行维度：{{ rowFields.map((f) => labelOf(f)).join(' / ') || '（无）' }}
      · 列维度：{{ colField ? labelOf(colField) : '（无）' }}
      · 聚合：{{ pivot.agg || 'sum' }}
      <span v-if="truncated" class="pivot-warn">列值过多，仅展示前 30 项</span>
    </div>
    <el-table :data="tableData" border size="small" height="420" show-overflow-tooltip>
      <el-table-column v-for="f in rowFields" :key="f" :label="labelOf(f)" min-width="140" show-overflow-tooltip>
        <template #default="{ row }">{{ row._rowValues[f] }}</template>
      </el-table-column>
      <el-table-column v-for="c in colValues" :key="c" :label="c" min-width="120" align="right">
        <template #default="{ row }">{{ row[c] }}</template>
      </el-table-column>
      <el-table-column label="合计" min-width="130" align="right">
        <template #default="{ row }">{{ row._total }}</template>
      </el-table-column>
    </el-table>
  </div>
</template>

<script setup>
import { computed } from 'vue';
import { formatValue } from './chart-registry.js';

const props = defineProps({
  columns: { type: Array, default: () => [] },
  rows: { type: Array, default: () => [] },
  config: { type: Object, default: () => ({}) },
});

const AGGS = ['sum', 'avg', 'count', 'count_distinct', 'min', 'max', 'median'];

const pivot = computed(() => {
  const p = props.config?.pivot || {};
  return {
    rowFields: Array.isArray(p.rowFields) ? p.rowFields.filter(Boolean).slice(0, 10) : [],
    colField: p.colField || '',
    valueField: p.valueField || props.config?.yFields?.[0] || props.columns[0]?.name || '',
    agg: AGGS.includes(p.agg) ? p.agg : 'sum',
  };
});
const rowFields = computed(() => pivot.value.rowFields);
const colField = computed(() => pivot.value.colField);
const allColValues = computed(() =>
  colField.value ? [...new Set(props.rows.map((r) => String(r?.[colField.value] ?? '空')))].sort() : [],
);
const colValues = computed(() => allColValues.value.slice(0, 30));
const truncated = computed(() => allColValues.value.length > colValues.value.length);
const fmt = computed(() => props.config?.format?.[pivot.value.valueField] || 'thousands');

function labelOf(field) {
  return props.columns.find((c) => c.name === field)?.label || field || '—';
}

function num(value) {
  const v = Number(value);
  return Number.isFinite(v) ? v : 0;
}

function aggregate(values) {
  const nums = values.map(num);
  switch (pivot.value.agg) {
    case 'count': return values.length;
    case 'count_distinct': return new Set(values.map((v) => String(v))).size;
    case 'avg': return nums.length ? nums.reduce((a, b) => a + b, 0) / nums.length : 0;
    case 'min': return nums.length ? Math.min(...nums) : 0;
    case 'max': return nums.length ? Math.max(...nums) : 0;
    case 'median': {
      if (!nums.length) return 0;
      const sorted = [...nums].sort((a, b) => a - b);
      const mid = Math.floor(sorted.length / 2);
      return sorted.length % 2 ? sorted[mid] : (sorted[mid - 1] + sorted[mid]) / 2;
    }
    default: return nums.reduce((a, b) => a + b, 0);
  }
}

const tableData = computed(() => {
  const field = pivot.value.valueField;
  const buckets = new Map();
  for (const row of props.rows) {
    const rowValues = Object.fromEntries(rowFields.value.map((f) => [f, String(row?.[f] ?? '')]));
    const key = JSON.stringify(rowFields.value.map((f) => row?.[f] ?? ''));
    if (!buckets.has(key)) buckets.set(key, { _rowValues: rowValues, _cells: new Map() });
    const col = colField.value ? String(row?.[colField.value] ?? '空') : '__all__';
    if (!buckets.get(key)._cells.has(col)) buckets.get(key)._cells.set(col, []);
    buckets.get(key)._cells.get(col).push(row?.[field]);
  }
  return [...buckets.values()].map((bucket) => {
    const out = { _rowValues: bucket._rowValues };
    let all = [];
    if (colField.value) {
      for (const c of colValues.value) {
        const values = bucket._cells.get(c) || [];
        out[c] = formatValue(aggregate(values), fmt.value);
        all = all.concat(values);
      }
    } else {
      all = bucket._cells.get('__all__') || [];
    }
    out._total = formatValue(aggregate(all), fmt.value);
    return out;
  });
});
</script>

<style scoped>
.pivot-meta {
  display: flex;
  flex-wrap: wrap;
  gap: 12px;
  margin-bottom: 8px;
  color: var(--el-text-color-secondary);
  font-size: 12px;
}
.pivot-warn { color: var(--el-color-warning); }
</style>
