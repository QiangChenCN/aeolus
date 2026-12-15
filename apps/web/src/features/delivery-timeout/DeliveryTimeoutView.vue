<template>
  <el-config-provider size="small">
  <div class="dv">
    <el-alert v-if="loadErrMsg" type="warning" :closable="false" show-icon class="dv-hint">{{ loadErrMsg }}</el-alert>
    <el-alert v-else-if="needRefresh" type="info" :closable="false" show-icon class="dv-hint">
      当前站点今日运单明细尚未入库{{ justRefreshed ? '（刚刷新过仍无数据：请确认该站今日确有接单，且运单取数正常）' : '，请点「刷新数据」拉取最新订单明细后查看配送超时' }}。
    </el-alert>
    <el-alert v-else-if="dataNote" type="warning" :closable="false" show-icon class="dv-hint">{{ dataNote }}</el-alert>

    <div class="dv-tabs-wrap">
      <!-- EP Tabs 无 extra 插槽：操作区与标签栏同级，贴到标签栏右侧 -->
      <div class="dv-tab-actions">
        <span v-if="fetchedAt" class="dv-date-tag">取数时间：{{ fetchedAt }}</span>
        <el-button
          type="primary"
          :loading="refreshing"
          :disabled="refreshing || cooldown > 0"
          :title="cooldown > 0 ? `刷新过于频繁，请等待 ${cooldown} 秒` : '拉取今日运单明细后重新计算'"
          v-perm="'data:refresh'" @click="handleRefresh"
        >
          <el-icon><Refresh /></el-icon>
          <span v-if="refreshing">刷新中…</span>
          <span v-else-if="cooldown > 0">请等待 {{ cooldown }}s</span>
          <span v-else>刷新数据</span>
        </el-button>
      </div>

      <!-- 默认标签页：只用其头部做切换，
           内容区仍由 .dv-body + v-show 承载，保持 bodyRef 高度测量链不变 -->
      <el-tabs v-model="activeTab" class="dv-tabs">
        <el-tab-pane label="站点数据" name="station" />
        <el-tab-pane label="骑手数据" name="rider" />
        <el-tab-pane label="运单明细" name="order" />
      </el-tabs>
    </div>

    <div ref="bodyRef" class="dv-body">
      <StationPane v-show="activeTab === 'station'" :rows="rows" :loading="loading" @drill="openStation" />
      <RiderPane v-show="activeTab === 'rider'" :rows="rows" :loading="loading" :body-h="bodyH" />
      <OrderPane
        v-show="activeTab === 'order'"
        v-model:typeFilter="orderTypeFilter"
        :rows="rows"
        :loading="loading"
        :body-h="bodyH"
      />
    </div>

    <TimeoutDrillDrawer v-model="drawerOpen" :station="drawerStation" />
  </div>
  </el-config-provider>
</template>

<script setup>
import { onMounted, onUnmounted, ref, nextTick } from 'vue';
import { ElMessage } from 'element-plus';
import { Refresh } from '@element-plus/icons-vue';
import StationPane from './components/StationPane.vue';
import RiderPane from './components/RiderPane.vue';
import OrderPane from './components/OrderPane.vue';
import TimeoutDrillDrawer from './components/TimeoutDrillDrawer.vue';
import { useDeliveryTimeout } from './useDeliveryTimeout.js';

const {
  rows, loading, fetchedAt, loadErrMsg, needRefresh, dataNote, justRefreshed,
  activeTab, orderTypeFilter, bodyRef, bodyH,
  refreshing, cooldown,
  load, onRefresh, init, initMeasure, dispose,
} = useDeliveryTimeout();

/* 站点 → 骑手 → 订单 两级下钻的抽屉 */
const drawerOpen = ref(false);
const drawerStation = ref({ team_name: '', riders: [] });
function openStation(row) {
  drawerStation.value = row;
  drawerOpen.value = true;
}

/** 刷新：拉全站运单入库后重算（与报警文案配合，失败时按冷却提示）。 */
async function handleRefresh() {
  const r = await onRefresh();
  if (!r.ok) {
    ElMessage.error(r.error);
    return;
  }
  const res = r.data || {};
  const empty = (res.perTeam || []).filter((p) => !p.rows);
  if (empty.length) {
    ElMessage.warning(`刷新完成，但以下站点 0 条：${empty.map((p) => p.team).join('；')}`);
  } else {
    ElMessage.success(
      `刷新完成：导出 ${res.total} 条，入库 ${res.saved} 条，覆盖 ${(res.perTeam || []).length} 个站点`,
    );
  }
  load();
}

onMounted(async () => {
  await init();
  await nextTick();
  initMeasure();
});
onUnmounted(dispose);

// 供需要时手动重取（如外部刷新完成后调用）。
defineExpose({ reload: load });
</script>

<style scoped>
.dv { padding: var(--sp-20); display: flex; flex-direction: column; height: 100%; box-sizing: border-box; }
.dv-hint { margin-bottom: var(--sp-12); }
.dv-tabs-wrap { position: relative; flex: none; }
.dv-tab-actions { position: absolute; top: var(--sp-4); right: 0; z-index: 5; height: var(--el-tabs-header-height); display: flex; align-items: center; gap: var(--sp-8); }
.dv-date-tag { font-size: var(--el-font-size-small); color: var(--el-text-color-secondary); }
/* 默认标签页：这里只取头部做切换，故隐藏空 content，间距沿用原节奏。 */
.dv-tabs { margin-top: var(--sp-4); flex: none; }
.dv-tabs :deep(.el-tabs__header) { margin-bottom: var(--sp-12); }
.dv-tabs :deep(.el-tabs__content) { display: none; }
/* 内容区：撑满剩余高度，骑手 / 运单表格据此计算固定高度 */
.dv-body { flex: 1; min-height: 0; display: flex; flex-direction: column; }
</style>
