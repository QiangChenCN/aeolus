<template>
  <!-- 历史入口：三个顶层 tab 按粒度复用同一套指标列（月度/分层/日），共享看板的 history 模式。 -->
  <div class="sq-history">
    <el-tabs v-model="activeTab" class="sq-history-tabs">
      <el-tab-pane label="月度达成" name="month" />
      <el-tab-pane label="分层达成" name="layer" />
      <el-tab-pane label="日达成" name="day" />
    </el-tabs>
    <div class="sq-history-body">
      <ServiceQualityBoard initial-mode="history" :group-by="activeTab" :table-only="isDayTab" />
    </div>
  </div>
</template>

<script setup>
import { computed } from 'vue';
import { useRoute, useRouter } from 'vue-router';
import ServiceQualityBoard from './ServiceQualityBoard.vue';

const route = useRoute();
const router = useRouter();
const TABS = ['month', 'layer', 'day'];

/* tab 与 URL query 双向同步：可直接收藏/分享 ?tab=layer；缺省为月度达成。 */
const activeTab = computed({
  get: () => (TABS.includes(route.query.tab) ? route.query.tab : 'month'),
  set: (v) => {
    const q = { ...route.query };
    if (v === 'month') delete q.tab;
    else q.tab = v;
    void router.replace({ query: q });
  },
});
const isDayTab = computed(() => activeTab.value === 'day');
</script>

<style scoped>
.sq-history { display: flex; flex-direction: column; height: 100%; box-sizing: border-box; overflow: hidden; }
.sq-history-tabs { flex: none; padding: 0 var(--sp-20); }
/* el-tab-pane 只提供标签头，内容由下方共享看板承载。 */
.sq-history-tabs :deep(.el-tabs__content) { display: none; }
.sq-history-tabs :deep(.el-tabs__header) { margin-bottom: 0; }
.sq-history-body { flex: 1; min-height: 0; }
.sq-history-body :deep(.dv) { padding-top: var(--sp-12); }
</style>
