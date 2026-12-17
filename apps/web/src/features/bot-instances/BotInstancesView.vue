<template>
  <div class="bi" :class="{ 'bi-embedded': embedded }">
    <!-- 内嵌到统一管理页时由父页标题与页签承载定位；独立访问旧路由时保留标题与说明 -->
    <template v-if="!embedded">
      <h1 class="v-title">实例管理</h1>
      <p class="muted bi-lead">
        实例参数、凭据绑定与连接状态在此统一管理。总开关、重连与运行诊断在「总览」，应用凭据在「凭据管理」创建。
      </p>
    </template>

    <el-card class="bi-card" shadow="never">
      <h3 class="bi-h">实例清单</h3>
      <div v-if="!status.bots.length" class="bi-empty muted">
        <span>加载中…</span>
      </div>
      <el-table v-else :data="status.bots" stripe border class="bi-table">
        <el-table-column label="名称" min-width="170">
          <template #default="{ row }">
            <el-input
              :model-value="row.displayName"
              size="default"
              :loading="!!row._saving"
              placeholder="实例展示名"
              @change="(v) => renameInstance(row, v)" />
          </template>
        </el-table-column>
        <el-table-column prop="botId" label="botId" min-width="150" />
        <el-table-column label="实例渠道" width="110">
          <template #default="{ row }">
            <el-tag size="default" type="info">{{ typeLabel(row.type) }}</el-tag>
          </template>
        </el-table-column>
        <!-- 组装内聚在此：绑定下拉只列同渠道凭据，历史异渠道绑定保留以便发现 -->
        <el-table-column label="绑定凭据分组" min-width="250">
          <template #default="{ row }">
            <el-select
              :model-value="row.credentialsRef || ''"
              size="default"
              :loading="!!row._binding"
              placeholder="未绑定"
              @change="(v) => bindBot(row, v)">
              <el-option label="未绑定" value="" />
              <el-option v-for="c in credsFor(row)" :key="c.id" :label="c.label + '（' + c.id + '）'" :value="c.id" />
            </el-select>
          </template>
        </el-table-column>
        <el-table-column label="推送渠道" width="110">
          <template #default="{ row }">
            <el-tag
              v-if="row.credentialsRef && findCred(row.credentialsRef)"
              size="default"
              :type="findCred(row.credentialsRef).type === 'wecom' ? 'warning' : 'success'">
              {{ typeLabel(findCred(row.credentialsRef).type) }}
            </el-tag>
            <span v-else class="muted">—</span>
          </template>
        </el-table-column>
        <el-table-column label="查询超时(秒)" width="140">
          <template #default="{ row }">
            <el-input-number
              :model-value="row.queryTimeout"
              :min="5"
              :max="600"
              size="default"
              controls-position="right"
              :loading="!!row._saving"
              @change="(v) => setBotTimeout(row, v)" />
          </template>
        </el-table-column>
        <el-table-column label="状态" min-width="140">
          <template #default="{ row }">
            <el-tag v-if="!row.enabled" size="default" type="info">已禁用</el-tag>
            <el-tag v-else-if="!row.credentialsRef" size="default" type="warning">未绑定凭据</el-tag>
            <el-tag v-else-if="!credExists(row.credentialsRef)" size="default" type="danger">绑定凭据不存在</el-tag>
            <el-tag v-else-if="channelMismatch(row)" size="default" type="danger">渠道不匹配</el-tag>
            <el-tag v-else-if="!credEnabled(row.credentialsRef)" size="default" type="warning">凭据已停用</el-tag>
            <el-tag v-else-if="!credHasSecret(row.credentialsRef)" size="default" type="danger">凭据缺少 Secret</el-tag>
            <el-tag v-else-if="refConnected(row.credentialsRef)" size="default" type="success">运行中</el-tag>
            <el-tag v-else size="default" type="warning">网关未连接</el-tag>
          </template>
        </el-table-column>
        <el-table-column label="实例启用" width="100">
          <template #default="{ row }">
            <el-switch :model-value="row.enabled" size="default" :loading="!!row._saving" @change="(v) => toggleBot(row, v)" />
          </template>
        </el-table-column>
      </el-table>
      <p class="muted bi-tip">
        「绑定凭据分组」为本模块唯一的组装入口，下拉只列同渠道凭据（历史异渠道绑定会保留以便发现）；「状态」列是唯一的连接与组装状态视图。
        运力达成评级的全天背单时长门槛按「实时监控 → 考核设置 → 标准达成设置」的月 × 站点配置读取；钉钉 AI 卡片打字效果按凭据分组配置，在「凭据管理」编辑。未绑定的实例不参与消息收发。
      </p>
    </el-card>
  </div>
</template>

<script setup>
import { onMounted, onUnmounted } from 'vue';
import { useBotConfig } from '@shared/composables/useBotConfig.js';

const {
  status, creds, loadAll, toggleBot, bindBot, renameInstance, setBotTimeout,
  refConnected, credExists, credEnabled, credHasSecret, channelMismatch, typeLabel, findCred, activate, deactivate,
} = useBotConfig();

// 内嵌到统一管理页时由父页统一加载与轮询；独立访问旧路由时自行加载。
const props = defineProps({ embedded: { type: Boolean, default: false } });

/** 绑定下拉只列同渠道凭据；历史异渠道绑定保留该项以便发现。 */
function credsFor(row) {
  const same = creds.value.filter((c) => (c.type || 'dingtalk') === (row.type || 'dingtalk'));
  const current = creds.value.find((c) => c.id === row.credentialsRef);
  return current && !same.includes(current) ? [current, ...same] : same;
}

onMounted(async () => { if (!props.embedded) { activate(); await loadAll(); } });
onUnmounted(() => { if (!props.embedded) deactivate(); });
</script>

<style scoped>
.bi { padding: var(--sp-20); }
/* 内嵌到统一管理页时父页已有 20px 留白，避免叠加导致卡片左右不对齐 */
.bi-embedded { padding: 0; }
.v-title { margin: 0 0 var(--sp-8); font-size: var(--el-font-size-extra-large); }
.bi-lead { margin: 0 0 var(--sp-16); }
.bi-card { margin-bottom: var(--sp-16); }
.bi-h { margin: 0 0 var(--sp-12); font-size: var(--el-font-size-medium); }
.bi-table { margin-top: var(--sp-8); }
.bi-table :deep(.el-input-number) { width: 120px; }
.bi-tip { margin-top: var(--sp-8); }
.bi-empty { padding: var(--sp-24); }
.muted { color: var(--el-text-color-secondary); }
</style>
