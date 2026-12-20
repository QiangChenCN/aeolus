<template>
  <div class="bpm-panel">
    <div class="bpm-head">
      <el-input
        v-model="keyword"
        placeholder="搜索插件"
        clearable
        size="small"
        class="bpm-search"
      >
        <template #prefix><el-icon><Search /></el-icon></template>
      </el-input>
      <el-button size="small" :loading="loading" @click="load">刷新</el-button>
    </div>

    <p class="bpm-tip">
      目录里是本部署已注册的处理器。安装＝把它接到本机器人的路由规则末尾（兜底规则），
      只有其它规则都没命中时才会由它处理；卸载＝移除该插件在本机器人上的路由规则。
    </p>

    <div v-if="!loading && !visible.length" class="bpm-empty">
      <el-empty :description="keyword ? '没有匹配的插件' : '还没有可安装的插件'" :image-size="60" />
    </div>

    <div v-else class="bpm-list">
      <div v-for="p in visible" :key="p.id" class="bpm-item">
        <div class="bpm-main">
          <div class="bpm-title">
            <span class="bpm-name">{{ p.name }}</span>
            <el-tag size="small" :type="pluginStatusType(p)" effect="plain">
              {{ pluginStatusLabel(p) }}
            </el-tag>
            <el-tag v-if="p.version" size="small" type="info" effect="plain">{{ p.version }}</el-tag>
          </div>
          <div v-if="p.description" class="bpm-desc">{{ p.description }}</div>
          <div class="bpm-meta">
            <span class="bpm-meta-item">标识：{{ p.id }}</span>
            <span v-if="p.tags.length" class="bpm-meta-item">标签：{{ p.tags.join('、') }}</span>
            <span v-if="p.stages.length" class="bpm-meta-item">
              阶段：{{ pluginStageLabels(p).join('、') }}
            </span>
          </div>
          <div v-if="p.installed && p.bindingSummary" class="bpm-meta">
            <span class="bpm-meta-item">接入规则：{{ p.bindingSummary }}</span>
          </div>
        </div>
        <div class="bpm-actions">
          <el-switch
            v-if="p.installed"
            :model-value="p.enabled"
            :loading="busyId === p.id"
            active-text="启用"
            @change="(v) => onToggle(p, v)"
          />
          <el-button
            v-if="p.installed"
            size="small"
            type="danger"
            plain
            :loading="busyId === p.id"
            @click="onUninstall(p)"
          >
            卸载
          </el-button>
          <el-button
            v-else
            size="small"
            type="primary"
            :loading="busyId === p.id"
            @click="onInstall(p)"
          >
            安装
          </el-button>
        </div>
      </div>
    </div>
  </div>
</template>

<script setup>
import { computed, onMounted, ref, watch } from 'vue';
import { ElMessage } from 'element-plus';
import { Search } from '@element-plus/icons-vue';
import {
  fetchBotPlugins, installBotPlugin, setBotPluginEnabled, uninstallBotPlugin,
} from './bot-api.js';
import {
  filterPlugins, normalizePlugins, pluginStageLabels, pluginStatusLabel, pluginStatusType,
} from './bot-plugin-market.js';

/**
 * 插件市场面板。
 *
 * 与 LangBot 的远程插件商店不同：这里列的是本部署真实注册的处理器，
 * 安装/卸载/启停直接改路由规则，改完立刻影响真实分发。
 */
const props = defineProps({
  /** 当前机器人 id。 */
  botId: { type: String, default: '' },
});

const emit = defineEmits(['changed']);

const plugins = ref([]);
const keyword = ref('');
const loading = ref(false);
const busyId = ref('');

const visible = computed(() => filterPlugins(plugins.value, keyword.value));

async function load() {
  if (!props.botId) {
    plugins.value = [];
    return;
  }
  loading.value = true;
  try {
    const r = await fetchBotPlugins(props.botId);
    plugins.value = normalizePlugins(r?.plugins);
  } catch (e) {
    ElMessage.error(e.message || '获取插件列表失败');
  } finally {
    loading.value = false;
  }
}

async function onInstall(p) {
  busyId.value = p.id;
  try {
    await installBotPlugin(p.id, props.botId);
    ElMessage.success(`已安装 ${p.name}`);
    await load();
    emit('changed');
  } catch (e) {
    ElMessage.error(e.message || '安装失败');
  } finally {
    busyId.value = '';
  }
}

async function onUninstall(p) {
  busyId.value = p.id;
  try {
    await uninstallBotPlugin(p.id, props.botId);
    ElMessage.success(`已卸载 ${p.name}`);
    await load();
    emit('changed');
  } catch (e) {
    ElMessage.error(e.message || '卸载失败');
  } finally {
    busyId.value = '';
  }
}

async function onToggle(p, enabled) {
  busyId.value = p.id;
  try {
    await setBotPluginEnabled(p.id, props.botId, !!enabled);
    ElMessage.success(enabled ? `已启用 ${p.name}` : `已停用 ${p.name}`);
    await load();
    emit('changed');
  } catch (e) {
    ElMessage.error(e.message || '操作失败');
    await load();
  } finally {
    busyId.value = '';
  }
}

onMounted(load);
watch(() => props.botId, () => { void load(); });
</script>

<style scoped>
.bpm-panel { display: flex; flex-direction: column; gap: 10px; }
.bpm-head { display: flex; align-items: center; gap: 8px; }
.bpm-search { max-width: 240px; }
.bpm-tip { font-size: 11px; color: var(--el-text-color-placeholder); line-height: 1.6; }
.bpm-empty { padding: 6px 0; }
.bpm-list { display: flex; flex-direction: column; gap: 8px; }
.bpm-item { display: flex; align-items: flex-start; justify-content: space-between; gap: 12px; border: 1px solid var(--el-border-color-lighter); border-radius: 8px; padding: 10px 12px; }
.bpm-main { min-width: 0; }
.bpm-title { display: flex; align-items: center; gap: 8px; flex-wrap: wrap; }
.bpm-name { font-size: 13px; font-weight: 600; color: var(--el-text-color-primary); }
.bpm-desc { margin-top: 4px; font-size: 12px; color: var(--el-text-color-secondary); }
.bpm-meta { margin-top: 4px; display: flex; flex-wrap: wrap; gap: 10px; }
.bpm-meta-item { font-size: 11px; color: var(--el-text-color-placeholder); }
.bpm-actions { display: flex; align-items: center; gap: 8px; flex-shrink: 0; }
</style>
