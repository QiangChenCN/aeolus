<template>
  <el-config-provider size="small">
    <div class="bi-view">
      <div class="bi-bar">
        <div>
          <p class="bi-eyebrow">AEOLUS BI · PHASE 9</p>
          <h1 class="bi-title">BI 工作台</h1>
        </div>
        <div class="bi-prefs">
          <el-select v-model="prefs.lang" size="small" class="bi-pref-lang" @change="setBiPref('lang', $event)">
            <el-option label="中文" value="zh-CN" />
            <el-option label="English" value="en-US" />
          </el-select>
          <el-select v-model="prefs.timezone" size="small" class="bi-pref-zone" @change="setBiPref('timezone', $event)">
            <el-option label="北京时间" value="Asia/Shanghai" />
            <el-option label="UTC" value="UTC" />
            <el-option label="东京" value="Asia/Tokyo" />
          </el-select>
          <el-select v-model="prefs.theme" size="small" class="bi-pref-theme" @change="setBiPref('theme', $event)">
            <el-option label="浅色" value="light" />
            <el-option label="深色" value="dark" />
          </el-select>
          <span class="bi-note">数据源 / 语义层 / 查询引擎 / 图表 / 仪表盘 / 告警 / 治理 / 开放平台 / AI / 运维</span>
        </div>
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
        <el-tab-pane label="运维" name="/bi/ops" />
      </el-tabs>
      <div class="bi-content"><router-view /></div>
    </div>
  </el-config-provider>
</template>

<script setup>
import { computed } from 'vue';
import { useRoute, useRouter } from 'vue-router';
import { biPrefs, setBiPref } from './use-bi-prefs.js';

const route = useRoute();
const router = useRouter();
const prefs = biPrefs;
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

.bi-prefs {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  justify-content: flex-end;
  gap: 8px;
  max-width: 70%;
}

.bi-pref-lang { width: 92px; }
.bi-pref-zone { width: 120px; }
.bi-pref-theme { width: 90px; }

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
