<template>
  <!-- 单项考核历史：四个顶层 tab 按考核项切换，内容区由下方承载。 -->
  <div class="single-assessment-history">
    <el-tabs v-model="activeTab" class="sah-tabs">
      <el-tab-pane label="运单" name="order" />
      <el-tab-pane label="超时" name="timeout" />
      <el-tab-pane label="不满意" name="unsatisfied" />
      <el-tab-pane label="电联" name="call" />
    </el-tabs>
    <div class="sah-body">
      <TimeoutHistoryTab v-if="activeTab === 'timeout'" />
    </div>
  </div>
</template>

<script setup>
import { computed } from 'vue';
import { useRoute, useRouter } from 'vue-router';
import TimeoutHistoryTab from './TimeoutHistoryTab.vue';

const route = useRoute();
const router = useRouter();
const TABS = ['order', 'timeout', 'unsatisfied', 'call'];

/* tab 与 URL query 双向同步：可直接收藏/分享 ?tab=unsatisfied；缺省为超时。 */
const activeTab = computed({
  get: () => (TABS.includes(route.query.tab) ? route.query.tab : 'timeout'),
  set: (v) => {
    const q = { ...route.query };
    if (v === 'timeout') delete q.tab;
    else q.tab = v;
    void router.replace({ query: q });
  },
});
</script>

<style scoped>
.single-assessment-history { display: flex; flex-direction: column; height: 100%; box-sizing: border-box; overflow: hidden; }
.sah-tabs { flex: none; padding: 0 var(--sp-20); }
/* el-tab-pane 只提供标签头，内容由下方容器承载。 */
.sah-tabs :deep(.el-tabs__content) { display: none; }
.sah-tabs :deep(.el-tabs__header) { margin-bottom: 0; }
.sah-body { flex: 1; min-height: 0; }
</style>
