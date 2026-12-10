<template>
  <el-config-provider size="small">
    <div class="bi-view">
      <el-tabs v-model="activePath" class="bi-tabs">
        <el-tab-pane label="数据源" name="/bi/datasources" />
        <el-tab-pane label="数据集" name="/bi/datasets" />
        <el-tab-pane label="查询" name="/bi/query" />
        <el-tab-pane label="图表" name="/bi/charts" />
        <el-tab-pane label="仪表盘" name="/bi/dashboards" />
        <el-tab-pane label="告警" name="/bi/alerts" />
        <el-tab-pane label="治理" name="/bi/governance" />
        <el-tab-pane label="开放平台" name="/bi/openapi" />
        <el-tab-pane label="AI" name="/bi/ai" />
        <el-tab-pane label="运维" name="/bi/ops" />
      </el-tabs>
      <div class="bi-content"><router-view /></div>
    </div>
  </el-config-provider>
</template>

<script setup>
import { computed } from 'vue';
import { useRoute, useRouter } from 'vue-router';

const route = useRoute();
const router = useRouter();
const TABS = [
  '/bi/datasources', '/bi/datasets', '/bi/query', '/bi/charts', '/bi/dashboards',
  '/bi/alerts', '/bi/governance', '/bi/openapi', '/bi/ai', '/bi/ops',
];

const activePath = computed({
  get() {
    return TABS.find((p) => route.path.startsWith(p)) || TABS[0];
  },
  set(path) {
    if (path !== route.path) router.push(path);
  },
});
</script>

<style scoped>
.bi-view {
  padding: 20px 24px 32px;
}

.bi-tabs {
  margin-top: 4px;
}

.bi-content {
  padding-top: 12px;
}
</style>

<style>
html[data-bi-theme='dark'] {
  --el-bg-color: #1f2430;
  --el-bg-color-page: #171b24;
  --el-text-color-primary: #e5e7eb;
  --el-text-color-regular: #cbd5e1;
  --el-text-color-secondary: #94a3b8;
  --el-border-color: #3b4354;
  --el-border-color-light: #333b4a;
  --el-border-color-lighter: #2b3340;
  --el-fill-color: #262d3a;
  --el-fill-color-light: #242b37;
  --el-fill-color-lighter: #202632;
  color-scheme: dark;
}

html[data-bi-theme='dark'] body {
  background: var(--el-bg-color-page);
}
</style>
