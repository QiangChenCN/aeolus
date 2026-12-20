<template>
  <div class="bl-pc">
    <div class="bl-pc-head">
      <div>
        <div class="bl-pc-title">注册到平台</div>
        <div class="bl-pc-desc">
          把选中的系统命令注册成平台菜单命令，用户在 Telegram / Discord 里能直接点到。
        </div>
      </div>
      <el-switch
        :model-value="registration.enabled"
        :disabled="!capability"
        @update:model-value="(v) => write({ enabled: v })"
      />
    </div>

    <div v-if="!capability" class="bl-pc-note">
      当前适配器不支持注册平台命令（只有 Telegram / Discord 支持）。
    </div>

    <template v-else>
      <div class="bl-pc-warn">
        将覆盖平台后台的全部命令，包括手动配置的命令。关闭后会清空已注册列表。
      </div>
      <div v-if="!slashPrefix" class="bl-pc-warn">
        未配置 / 前缀：Telegram 菜单命令无法匹配，Discord 交互仍可执行。
      </div>
      <div class="bl-pc-limits">
        最多 {{ capability.max_commands }} 条命令，描述最多 {{ capability.description_max_length }} 字符。名称规则：
        <code>{{ capability.name_pattern }}</code>
      </div>

      <div class="bl-pc-list">
        <label v-for="item in available" :key="item.name" class="bl-pc-item" :class="{ error: item.reason }">
          <el-checkbox
            :model-value="registration.selected.includes(item.name)"
            @update:model-value="(v) => toggle(item.name, v)"
          />
          <code class="bl-pc-name">/{{ item.name }}</code>
          <span class="bl-pc-desc">{{ item.description }}</span>
          <span v-if="item.reason" class="bl-pc-reason">{{ platformCommandRejectLabel(item.reason) }}</span>
        </label>
        <el-empty v-if="!available.length" description="没有可注册的命令" :image-size="60" />
      </div>

      <ul v-if="rejected.length" class="bl-pc-rejected">
        <li v-for="item in rejected" :key="item.name">
          {{ item.name }}：{{ platformCommandRejectLabel(item.reason) }}
        </li>
      </ul>

      <p v-if="error" class="bl-pc-error">同步失败：{{ error }}</p>

      <div class="bl-pc-foot">
        <span class="bl-pc-status">{{ statusText }}</span>
        <el-button size="small" :loading="syncing" :disabled="!botId" @click="sync">
          立即同步
        </el-button>
      </div>
    </template>
  </div>
</template>

<script setup>
import { computed, onMounted, ref } from 'vue';
import { ElMessage } from 'element-plus';
import { fetchPlatformCommands, syncPlatformCommands } from './bot-api.js';
import { hasSlashPrefix, platformCommandRejectLabel, toggleSelected } from './platform-commands.js';

/**
 * 平台命令注册面板（对齐 LangBot 的 PlatformCommandRegistration.tsx）。
 *
 * 面板自己拉命令计划（后端按适配器算出能力与可用命令），
 * 勾选结果写回 command_settings.platform_commands.selected；
 * 「立即同步」走后端同步接口——本项目没有 Telegram / Discord 运行时，
 * 接口会如实返回原因，面板据此显示而不是假装同步成功。
 */
const props = defineProps({
  /** 机器人 id。 */
  botId: { type: String, default: '' },
  /** 命令设置（v-model）。 */
  modelValue: { type: Object, default: () => ({}) },
});
const emit = defineEmits(['update:modelValue']);

const capability = ref(null);
const available = ref([]);
const rejected = ref([]);
const error = ref('');
const syncedAt = ref('');
const syncing = ref(false);
const loaded = ref(false);

const registration = computed(() => props.modelValue?.platform_commands || { enabled: false, selected: [] });
const slashPrefix = computed(() => hasSlashPrefix(props.modelValue?.prefixes));

const statusText = computed(() => {
  if (error.value) return '同步失败';
  if (syncedAt.value) return `上次同步：${syncedAt.value}`;
  return '尚未同步';
});

/** 写命令设置。 */
function write(patch) {
  emit('update:modelValue', {
    ...(props.modelValue || {}),
    platform_commands: { ...registration.value, ...patch },
  });
}

/** 勾选/取消一个命令。 */
function toggle(name, checked) {
  write({ selected: toggleSelected(registration.value.selected, name, checked) });
}

/** 拉命令计划。 */
async function load() {
  if (!props.botId) return;
  try {
    const r = await fetchPlatformCommands(props.botId);
    if (r?.ok === false) throw new Error(r.error || '读取命令计划失败');
    capability.value = r.capability || null;
    available.value = Array.isArray(r.available) ? r.available : [];
    rejected.value = Array.isArray(r.rejected) ? r.rejected : [];
    error.value = r.sync?.error || '';
    syncedAt.value = r.sync?.synced_at || '';
  } catch (e) {
    error.value = e.message || '读取命令计划失败';
  } finally {
    loaded.value = true;
  }
}

/** 立即同步：走后端接口，失败时如实展示后端返回的原因。 */
async function sync() {
  if (!props.botId) return;
  syncing.value = true;
  try {
    const r = await syncPlatformCommands(props.botId);
    if (r?.ok === false) {
      error.value = r.error || '同步失败';
      rejected.value = Array.isArray(r.rejected) ? r.rejected : rejected.value;
      available.value = Array.isArray(r.available) ? r.available : available.value;
      return;
    }
    error.value = '';
    syncedAt.value = r?.sync?.synced_at || new Date().toLocaleString();
    ElMessage.success('已同步到平台');
  } catch (e) {
    error.value = e.message || '同步失败';
  } finally {
    syncing.value = false;
  }
}

onMounted(load);
</script>

<style scoped>
.bl-pc { display: flex; flex-direction: column; gap: 10px; }
.bl-pc-head { display: flex; align-items: flex-start; justify-content: space-between; gap: 12px; }
.bl-pc-title { font-size: 13px; font-weight: 600; }
.bl-pc-desc { font-size: 11px; color: var(--el-text-color-placeholder); line-height: 1.6; margin-top: 2px; }
.bl-pc-note {
  font-size: 12px; color: var(--el-text-color-secondary); background: var(--el-fill-color-light);
  border: 1px solid var(--el-border-color-lighter); border-radius: var(--r-md); padding: 8px 10px;
}
.bl-pc-warn { font-size: 11px; color: var(--el-color-warning); }
.bl-pc-limits { font-size: 11px; color: var(--el-text-color-secondary); }
.bl-pc-limits code { font-family: var(--el-font-family-monospace, monospace); }
.bl-pc-list { display: flex; flex-wrap: wrap; gap: 6px; }
.bl-pc-item {
  display: inline-flex; align-items: center; gap: 6px; padding: 4px 8px;
  border: 1px solid var(--el-border-color-lighter); border-radius: var(--r-md); background: var(--el-fill-color-blank);
}
.bl-pc-item.error { border-color: var(--el-color-danger-light-5); }
.bl-pc-name { font-family: var(--el-font-family-monospace, monospace); font-size: 12px; }
.bl-pc-desc { font-size: 11px; color: var(--el-text-color-secondary); }
.bl-pc-reason { font-size: 11px; color: var(--el-color-danger); }
.bl-pc-rejected { margin: 0; padding-left: 16px; font-size: 11px; color: var(--el-color-warning); }
.bl-pc-error { margin: 0; font-size: 11px; color: var(--el-color-danger); }
.bl-pc-foot { display: flex; align-items: center; justify-content: space-between; gap: 8px; }
.bl-pc-status { font-size: 11px; color: var(--el-text-color-placeholder); }
</style>
