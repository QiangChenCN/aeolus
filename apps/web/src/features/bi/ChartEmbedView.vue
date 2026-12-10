<template>
  <div class="embed" v-loading="loading">
    <div class="embed-head">
      <div>
        <p class="embed-eyebrow">AEOLUS BI · SHARED CHART</p>
        <h1 class="embed-title">{{ chart?.name || 'BI 图表' }}</h1>
      </div>
      <span class="embed-meta">{{ meta.label }} · {{ rows.length }} 行</span>
    </div>
    <el-alert v-if="error" type="error" :closable="false" :title="error" />
    <ChartRenderer
      v-else
      :config="chart?.config || { type: 'bar', yFields: [] }"
      :columns="columns"
      :rows="rows"
      :height="560"
    />
  </div>
</template>

<script setup>
import { computed, onMounted, ref } from 'vue';
import { useRoute } from 'vue-router';
import { biApi } from './api.js';
import { chartMeta } from './chart-registry.js';
import ChartRenderer from './ChartRenderer.vue';

const route = useRoute();
const chart = ref(null);
const columns = ref([]);
const rows = ref([]);
const loading = ref(true);
const error = ref('');

const meta = computed(() => chartMeta(chart.value?.config?.type));

onMounted(async () => {
  const token = String(route.query.token || '');
  try {
    if (!token) throw new Error('缺少分享 token');
    const shared = await biApi.getSharedChart(token);
    chart.value = shared;
    const query = await biApi.getSavedQuery(shared.queryId);
    const result = await biApi.runQuery({ ast: query.ast, queryId: query.id });
    columns.value = result.columns;
    rows.value = result.rows;
  } catch (e) {
    error.value = e.message || '图表加载失败';
  } finally {
    loading.value = false;
  }
});
</script>

<style scoped>
.embed { max-width: 1400px; margin: 0 auto; padding: 20px 24px 32px; }
.embed-head { display: flex; align-items: flex-end; justify-content: space-between; gap: 16px; margin-bottom: 14px; }
.embed-eyebrow { margin: 0 0 4px; color: var(--el-color-primary); font-size: 11px; font-weight: 700; letter-spacing: 0.14em; }
.embed-title { margin: 0; font-size: 20px; font-weight: 600; }
.embed-meta { color: var(--el-text-color-secondary); font-size: 12px; }
</style>
