<template>
  <div class="ba" :class="{ 'ba-embedded': embedded }">
    <!-- 独立访问旧路由时给出迁移指引；内嵌到统一管理页时由父页承担标题与导航 -->
    <template v-if="!embedded">
      <h1 class="v-title">运行状态总览</h1>
      <p class="muted ba-lead">
        一屏看全整体运行状态。实例参数与凭据绑定已统一到「实例管理」，应用凭据在「凭据管理」创建。
      </p>
      <p class="muted ba-jump">
        实例参数、凭据绑定与运行诊断已收敛到统一管理控制台：
        <router-link to="/bot/manage">前往 Bot 管理 →</router-link>
      </p>
    </template>

    <!-- 运行状态：总开关 / 网关状态 / 重连（唯一入口） -->
    <el-card class="ba-card" shadow="never">
      <h3 class="ba-h">运行状态</h3>
      <div class="ba-swrow">
        <span class="stat-k">机器人总开关</span>
        <el-switch :model-value="bot.botEnabled" :loading="savingBot" @change="saveBot" />
        <el-tag size="small" :type="switchState.type">{{ switchState.text }}</el-tag>
        <span class="muted">关闭则停止所有 Stream 连接（切换即时保存）</span>
        <el-button size="small" :loading="reloadingBot" @click="doReload">立即重连</el-button>
        <span v-if="lastUpdated" class="ba-poll">自动刷新 · {{ lastUpdated }}</span>
      </div>
      <div class="ba-stats">
        <div class="stat">
          <span class="stat-k">实例数</span>
          <span class="stat-v">{{ status.bots.length }}</span>
        </div>
        <div class="stat">
          <span class="stat-k">凭据分组</span>
          <span class="stat-v">{{ creds.length }}</span>
        </div>
        <div class="stat">
          <span class="stat-k">已连接分组</span>
          <span class="stat-v">{{ connectedCount }}</span>
        </div>
      </div>
    </el-card>
  </div>
</template>

<script setup>
import { computed, onMounted, onUnmounted } from 'vue';
import { useBotConfig } from '@shared/composables/useBotConfig.js';

const {
  bot, savingBot, reloadingBot, status, lastUpdated, creds,
  loadAll, saveBot, doReload, activate, deactivate,
} = useBotConfig();

// 内嵌到统一管理页时，数据加载与轮询由父页统一负责；独立访问旧路由时自行加载。
const props = defineProps({ embedded: { type: Boolean, default: false } });

const switchState = computed(() => {
  if (!bot.botEnabled) return { text: '已禁用', type: 'info' };
  if (status.gatewayConnected) return { text: '运行中', type: 'success' };
  return { text: '已停止', type: 'warning' };
});

const connectedCount = computed(() =>
  (status.connections || []).filter((c) => c.connected).length,
);

onMounted(async () => { if (!props.embedded) { activate(); await loadAll(); } });
onUnmounted(() => { if (!props.embedded) deactivate(); });
</script>

<style scoped>
.ba { padding: var(--sp-20); }
/* 内嵌到总览页签时父页已有 20px 留白，避免叠加导致卡片与诊断卡片左右不对齐 */
.ba-embedded { padding: 0; }
.v-title { margin: 0 0 var(--sp-8); font-size: var(--el-font-size-extra-large); }
.ba-lead { margin: 0 0 var(--sp-16); }
.ba-jump { margin: 0 0 var(--sp-16); }
.ba-card { margin-bottom: var(--sp-16); }
.ba-h { margin: 0 0 var(--sp-12); font-size: var(--el-font-size-medium); }
.ba-swrow { display: flex; align-items: center; gap: var(--sp-10); flex-wrap: wrap; margin-bottom: var(--sp-14); }
.ba-stats { display: flex; align-items: center; gap: var(--sp-20); flex-wrap: wrap; }
.stat { display: flex; align-items: center; gap: var(--sp-8); }
.stat-k { color: var(--el-text-color-secondary); font-size: 12px; }
.stat-v { font-weight: var(--fw-semibold); color: var(--el-text-color-primary); }
.ba-poll { font-size: 12px; color: var(--el-text-color-secondary); }
.muted { color: var(--el-text-color-secondary); }
</style>
