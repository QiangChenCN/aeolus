<template>
  <div class="dt">
    <div class="dt-meta">
      <span>共 {{ total }} 行 · 本次返回 {{ rows.length }} 行</span>
      <span v-if="elapsedMs != null">耗时 {{ elapsedMs }} ms</span>
      <span v-if="truncated" class="dt-warn">结果已截断（上限 10000 行）</span>
    </div>
    <el-table :data="pagedRows" border size="small" height="420" v-loading="loading">
      <el-table-column
        v-for="c in columns"
        :key="c.name"
        :prop="c.name"
        :label="c.label || c.name"
        min-width="140"
        show-overflow-tooltip
        sortable
      />
    </el-table>
    <el-pagination
      v-if="rows.length > pageSize"
      class="dt-page"
      layout="total, prev, pager, next"
      :total="rows.length"
      :page-size="pageSize"
      v-model:current-page="page"
    />
  </div>
</template>

<script setup>
import { computed, ref, watch } from 'vue';

const props = defineProps({
  columns: { type: Array, default: () => [] },
  rows: { type: Array, default: () => [] },
  total: { type: Number, default: 0 },
  elapsedMs: { type: Number, default: null },
  truncated: { type: Boolean, default: false },
  loading: { type: Boolean, default: false },
  pageSize: { type: Number, default: 50 },
});

const page = ref(1);
const pagedRows = computed(() => props.rows.slice((page.value - 1) * props.pageSize, page.value * props.pageSize));
watch(() => props.rows, () => { page.value = 1; });
</script>

<style scoped>
.dt-meta {
  display: flex;
  gap: 16px;
  margin-bottom: 8px;
  color: var(--el-text-color-secondary);
  font-size: 12px;
}

.dt-warn {
  color: var(--el-color-warning);
}

.dt-page {
  margin-top: 10px;
  justify-content: flex-end;
}
</style>
