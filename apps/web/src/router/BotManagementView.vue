<template>
  <div class="bm">
    <h1 class="v-title">Bot 管理</h1>
    <p class="muted bm-lead">
      统一入口：总览（运行状态与运行诊断）、实例管理（参数与凭据绑定）、凭据管理。渠道能力由后端清单驱动，配置变更按类型增量生效。
    </p>

    <el-tabs v-model="tab" class="bm-tabs">
      <el-tab-pane label="总览" name="overview" lazy>
        <BotAssemblyView embedded />

        <!-- 运行诊断并入总览：统计 + 自检常驻，事件明细折叠，保持「一屏看全」 -->
        <el-card class="bm-card" shadow="never">
          <div class="bm-card-h">
            <h3>运行诊断 · 实例自检</h3>
            <el-button size="small" :loading="diagnosticsLoading" @click="refreshDiagnostics">刷新</el-button>
          </div>
          <div class="bm-stats">
            <div class="bm-stat"><span>收到消息</span><strong>{{ diagnostics.stats.messages || 0 }}</strong></div>
            <div class="bm-stat"><span>已回复</span><strong>{{ diagnostics.stats.replies || 0 }}</strong></div>
            <div class="bm-stat"><span>处理异常</span><strong>{{ diagnostics.stats.errors || 0 }}</strong></div>
            <div class="bm-stat"><span>重复过滤</span><strong>{{ diagnostics.stats.duplicates || 0 }}</strong></div>
          </div>
          <el-table :data="diagnostics.checks" stripe border size="small" class="bm-checks">
            <el-table-column prop="botId" label="botId" min-width="170" />
            <el-table-column prop="displayName" label="名称" min-width="180" />
            <el-table-column label="自检" width="100">
              <template #default="{ row }">
                <el-tag size="small" :type="row.ok ? 'success' : 'danger'">{{ row.ok ? '正常' : '异常' }}</el-tag>
              </template>
            </el-table-column>
            <el-table-column prop="detail" label="说明" min-width="220" />
          </el-table>
        </el-card>

        <el-card class="bm-card" shadow="never">
          <el-collapse>
            <el-collapse-item title="最近事件（进程内最多 200 条）" name="events">
              <el-table :data="diagnostics.events" stripe border size="small" max-height="420">
                <el-table-column prop="ts" label="时间" width="190" />
                <el-table-column prop="kind" label="类型" width="110" />
                <el-table-column prop="channel" label="渠道" width="90" />
                <el-table-column prop="message" label="事件" min-width="260" />
                <el-table-column label="详情" min-width="220">
                  <template #default="{ row }">
                    <span class="muted">{{ formatDetail(row.detail) }}</span>
                  </template>
                </el-table-column>
              </el-table>
              <p class="muted bm-tip">诊断数据保存在后端内存中，重启后清空，仅用于排障，不作为审计记录。</p>
            </el-collapse-item>
          </el-collapse>
        </el-card>
      </el-tab-pane>
      <el-tab-pane label="实例管理" name="instances" lazy>
        <BotInstancesView embedded />
      </el-tab-pane>
      <el-tab-pane label="凭据管理" name="credentials" lazy>
        <BotRobotView embedded />
      </el-tab-pane>
    </el-tabs>
  </div>
</template>

<script setup>
import { onMounted, onUnmounted, ref } from 'vue';
import { useBotConfig } from '@shared/composables/useBotConfig.js';
// 本文件位于架构检查豁免的装配点（src/router/），负责把各 feature 页组装成三页签。
import BotAssemblyView from '../features/bot-assembly/BotAssemblyView.vue';
import BotInstancesView from '../features/bot-instances/BotInstancesView.vue';
import BotRobotView from '../features/bot-robot/BotRobotView.vue';

const tab = ref('overview');
const diagnosticsLoading = ref(false);
const { diagnostics, loadAll, loadDiagnostics, activate, deactivate } = useBotConfig();

async function refreshDiagnostics() {
  diagnosticsLoading.value = true;
  try { await loadDiagnostics(); }
  finally { diagnosticsLoading.value = false; }
}

function formatDetail(detail) {
  if (!detail) return '';
  const s = JSON.stringify(detail);
  return s.length > 200 ? s.slice(0, 200) + '…' : s;
}

onMounted(async () => { activate(); await loadAll(); });
onUnmounted(deactivate);
</script>

<style scoped>
.bm { padding: var(--sp-20); }
.v-title { margin: 0 0 var(--sp-8); font-size: var(--el-font-size-extra-large); }
.bm-lead { margin: 0 0 var(--sp-16); }
.bm-tabs :deep(.el-tabs__content) { padding-top: var(--sp-12); }
.bm-card { margin-bottom: var(--sp-16); }
.bm-card h3 { margin: 0 0 var(--sp-12); font-size: var(--el-font-size-medium); }
.bm-card-h { display: flex; align-items: center; justify-content: space-between; }
.bm-stats { display: flex; gap: var(--sp-24); flex-wrap: wrap; }
.bm-stat { display: flex; flex-direction: column; gap: 4px; font-size: 12px; color: var(--el-text-color-secondary); }
.bm-stat strong { font-size: var(--el-font-size-extra-large); color: var(--el-text-color-primary); }
.bm-checks { margin-top: var(--sp-12); }
.bm-tip { margin-top: var(--sp-8); }
.muted { color: var(--el-text-color-secondary); }
</style>
