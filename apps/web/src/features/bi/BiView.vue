<template>
  <el-config-provider size="small">
    <div class="bi-view">
      <div class="bi-bar">
        <div>
          <p class="bi-eyebrow">AEOLUS BI · PHASE 8</p>
          <h1 class="bi-title">BI 工作台</h1>
        </div>
        <span class="bi-note">数据源 / 语义层 / 查询引擎 / 图表体系 / 仪表盘 / 告警调度 / 权限治理 / 开放平台 / AI</span>
      </div>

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
const TABS = ['/bi/datasources', '/bi/datasets', '/bi/query', '/bi/charts', '/bi/dashboards', '/bi/alerts', '/bi/governance', '/bi/openapi', '/bi/ai'];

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

.bi-bar {
  display: flex;
  align-items: flex-end;
  justify-content: space-between;
  gap: 16px;
  margin-bottom: 8px;
}

.bi-eyebrow {
  margin: 0 0 4px;
  color: var(--el-color-primary);
  font-size: 11px;
  font-weight: 700;
  letter-spacing: 0.14em;
}

.bi-title {
  margin: 0;
  font-size: 22px;
  font-weight: 600;
}

.bi-note {
  color: var(--el-text-color-secondary);
  font-size: 12px;
}

.bi-tabs {
  margin-top: 4px;
}

.bi-content {
  padding-top: 12px;
}
</style>
