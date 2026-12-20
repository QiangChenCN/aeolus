<template>
  <div class="bl-cmd">
    <!-- 系统命令入口（对齐 LangBot 的 SystemCommandsSheet：命令在抽屉里编辑） -->
    <div class="bl-cmd-head">
      <div>
        <div class="bl-cmd-title">系统命令</div>
        <div class="bl-cmd-desc">
          LangBot 自带的命令，和插件命令一起按命令前缀匹配。在这里设置每个命令的开关和使用权限。
        </div>
      </div>
      <div class="bl-cmd-head-right">
        <el-button size="small" plain @click="drawerVisible = true">
          <el-icon><Setting /></el-icon>设置权限
        </el-button>
        <span class="bl-cmd-count">系统命令 · {{ enabledCount }}/{{ commands.length }}</span>
        <el-switch
          :model-value="settings.enabled !== false"
          @update:model-value="(v) => write({ enabled: v })"
        />
      </div>
    </div>

    <div class="bl-cmd-field">
      <label class="bl-cmd-label">命令前缀</label>
      <!-- 前缀在弹出层里编辑（对齐 LangBot 的 CommandPrefixPopover） -->
      <el-popover placement="bottom-start" :width="300" trigger="click">
        <template #reference>
          <el-button size="small" class="bl-cmd-prefix-btn">设置前缀</el-button>
        </template>
        <div class="bl-cmd-prefix-pop">
          <div class="bl-cmd-label">命令前缀</div>
          <div class="bl-cmd-prefix-tags">
            <el-tag v-for="p in settings.prefixes" :key="p" size="small" closable @close="removePrefix(p)">{{ p }}</el-tag>
          </div>
          <el-input
            v-model="prefixDraft" size="small" placeholder="输入前缀，按回车添加（如 / 或 !）"
            @keyup.enter="addPrefix"
          />
          <p v-if="prefixError" class="bl-cmd-tip bl-cmd-error">{{ prefixError }}</p>
        </div>
      </el-popover>
      <p class="bl-cmd-tip">用户发送「前缀 + 命令名」时触发命令。默认是 /。</p>
    </div>

    <!-- 系统命令抽屉 -->
    <el-drawer v-model="drawerVisible" title="系统命令" size="480px" append-to-body>
      <div class="bl-cmd-drawer-desc">
        {{ settings.enabled === false ? '插件命令已关闭，消息直接进入路由规则。' : '设置每个命令的开关和使用权限。' }}
      </div>
      <div v-for="g in GROUPS" :key="g.key" class="bl-cmd-group">
        <div class="bl-cmd-group-title">{{ g.label }}</div>
        <div class="bl-cmd-list">
          <div v-for="cmd in grouped[g.key]" :key="cmd.name" class="bl-cmd-item">
            <div class="bl-cmd-item-main">
              <span class="bl-cmd-name">{{ primaryPrefix }}{{ cmd.name }}</span>
              <span v-if="cmd.aliases?.length" class="bl-cmd-alias">
                别名 {{ cmd.aliases.map((a) => primaryPrefix + a).join('、') }}
              </span>
              <span class="bl-cmd-desc-text">{{ cmd.description }}</span>
              <span v-if="['model', 'retry', 'remind'].includes(cmd.name)" class="bl-cmd-badge">本项目未完整实现</span>
            </div>
            <div class="bl-cmd-item-ops">
              <el-select
                :model-value="stateOf(cmd).permission" size="small" class="bl-cmd-perm"
                :disabled="!stateOf(cmd).enabled"
                @update:model-value="(v) => setBuiltin(cmd.name, { permission: v })"
              >
                <el-option label="所有人" value="everyone" />
                <el-option label="仅管理员" value="admins" />
              </el-select>
              <el-switch
                :model-value="stateOf(cmd).enabled"
                @update:model-value="(v) => setBuiltin(cmd.name, { enabled: v })"
              />
            </div>
          </div>
        </div>
      </div>
    </el-drawer>

    <!-- 管理员（对齐 LangBot：管理员在「会话监控」中设置） -->
    <div class="bl-cmd-field">
      <label class="bl-cmd-label">管理员</label>
      <p class="bl-cmd-tip">
        {{ admins.length ? `当前有 ${admins.length} 位管理员。` : '还没有管理员，设为「仅管理员」的命令目前谁都用不了。' }}
        管理员在「会话监控」中设置。
      </p>
      <el-button size="small" text @click="$emit('open-sessions')">前往会话监控</el-button>
    </div>

    <div class="bl-cmd-field">
      <label class="bl-cmd-label">没有权限时</label>
      <el-radio-group
        :model-value="settings.denied_reply || 'silent'" size="small"
        @update:model-value="(v) => write({ denied_reply: v })"
      >
        <el-radio-button value="silent">不回复</el-radio-button>
        <el-radio-button value="notice">回复无权限提示</el-radio-button>
      </el-radio-group>
      <p class="bl-cmd-tip">{{ deniedHint }}</p>
    </div>

    <!-- 插件（对齐 LangBot 的 BotPluginsPanel：生命周期图位于插件面板） -->
    <div class="bl-cmd-group">
      <div class="bl-cmd-group-title">插件</div>
      <p class="bl-cmd-tip">
        生命周期图展示这条消息在管线各步分别由谁处理。命令由用户发送「前缀 + 命令名」触发。
      </p>
      <BotPluginLifecycle
        :adapter-label="adapterLabel" :command-settings="modelValue" :commands="commands"
        :policy="policy" :bindings="bindings"
      />
      <div v-if="pluginList.length" class="bl-cmd-list">
        <div v-for="p in pluginList" :key="`${p.author}/${p.name}`" class="bl-cmd-item">
          <div class="bl-cmd-item-main">
            <span class="bl-cmd-name">{{ p.author }}/{{ p.name }}</span>
          </div>
          <el-tag size="small" type="success" effect="plain">已启用</el-tag>
          <el-button size="small" text @click="openPluginConfig(p)">设置权限</el-button>
        </div>
      </div>
      <el-empty v-else description="还没有添加插件。" :image-size="60" />
    </div>

    <!-- 插件市场（安装/卸载/启停都直接改路由规则，改完立刻生效） -->
    <div class="bl-cmd-group">
      <div class="bl-cmd-group-title">插件市场</div>
      <p class="bl-cmd-tip">
        目录里是本部署真实注册的处理器（不是远程插件商店）。安装＝接到本机器人的路由规则末尾（兜底规则），
        卸载＝移除该插件在本机器人上的路由规则，启停＝切换该规则是否生效。
      </p>
      <BotPluginMarketPanel :bot-id="botId" @changed="onPluginsChanged" />
    </div>

    <!-- 插件命令配置对话框（无真实插件命令数据时保持空态） -->
    <el-dialog v-model="pluginConfigVisible" :title="`${activePlugin?.author || ''}/${activePlugin?.name || ''} 的命令配置`" width="520px" append-to-body>
      <p class="bl-cmd-tip">只对这个机器人生效。不修改时，命令使用插件的默认配置。</p>
      <el-empty description="当前插件没有提供可配置的命令" :image-size="60" />
      <template #footer><el-button @click="pluginConfigVisible = false">关闭</el-button></template>
    </el-dialog>

    <!-- 平台命令注册（对齐 LangBot 的 PlatformCommandRegistration） -->
    <div class="bl-cmd-group">
      <BotPlatformCommandRegistration
        :bot-id="botId" :model-value="modelValue"
        @update:model-value="(v) => emit('update:modelValue', v)"
      />
    </div>
  </div>
</template>

<script setup>
import { computed, ref } from 'vue';
import { Setting } from '@element-plus/icons-vue';
import { normalizeCommandSettings } from './command-settings.js';
import BotPlatformCommandRegistration from './BotPlatformCommandRegistration.vue';
import BotPluginLifecycle from './BotPluginLifecycle.vue';
import BotPluginMarketPanel from './BotPluginMarketPanel.vue';

/**
 * 命令与插件面板（对齐 LangBot 的 SystemCommandsSheet + CommandPrefixPopover + BotPluginsPanel）。
 * 系统命令在抽屉、前缀在弹出层、管理员来自会话监控；面板只编辑 command_settings，
 * 真实生效在端命令中间件。
 */
const props = defineProps({
  commands: { type: Array, default: () => [] },
  modelValue: { type: Object, default: () => ({}) },
  plugins: { type: Array, default: () => [] },
  botId: { type: String, default: '' },
  adapterLabel: { type: String, default: '' },
  policy: { type: Object, default: null },
  bindings: { type: Array, default: () => [] },
});
const emit = defineEmits(['update:modelValue', 'open-sessions', 'changed']);

const GROUPS = [
  { key: 'session', label: '会话' },
  { key: 'info', label: '信息' },
  { key: 'admin', label: '管理' },
];

const drawerVisible = ref(false);
const prefixDraft = ref('');
const prefixError = ref('');
const pluginConfigVisible = ref(false);
const activePlugin = ref(null);

const settings = computed(() => normalizeCommandSettings(props.modelValue));
const grouped = computed(() => {
  const out = { session: [], info: [], admin: [] };
  for (const cmd of props.commands) {
    const key = ['session', 'info', 'admin'].includes(cmd.group) ? cmd.group : 'admin';
    out[key].push(cmd);
  }
  return out;
});
const primaryPrefix = computed(() => settings.value.prefixes?.[0] || '/');
const admins = computed(() => settings.value.admins || []);
const pluginList = computed(() => props.plugins || []);

function stateOf(cmd) {
  const stored = settings.value.builtin?.[cmd.name];
  return {
    enabled: stored?.enabled ?? cmd.defaultEnabled ?? true,
    permission: stored?.permission ?? cmd.defaultPermission ?? 'everyone',
  };
}

const enabledCount = computed(() => props.commands.filter((c) => stateOf(c).enabled).length);

const deniedHint = computed(() => (
  settings.value.denied_reply === 'notice'
    ? '回复一句「没有执行此操作的权限」（按工作区语言）。'
    : '当作没有这个命令，消息照常交给路由规则处理。'
));

function write(patch) {
  emit('update:modelValue', { ...settings.value, ...patch });
}

/** 插件市场改动了路由规则：通知外层刷新草稿。 */
function onPluginsChanged() {
  emit('changed');
}

function setBuiltin(name, patch) {
  const cmd = props.commands.find((c) => c.name === name);
  const current = cmd ? stateOf(cmd) : { enabled: true, permission: 'everyone' };
  write({ builtin: { ...(settings.value.builtin || {}), [name]: { ...current, ...patch } } });
}

function addPrefix() {
  const value = prefixDraft.value.trim();
  if (!value || /\s/.test(value)) {
    prefixError.value = '前缀不能为空且不能包含空白字符';
    return;
  }
  if (settings.value.prefixes.includes(value)) {
    prefixError.value = '前缀已存在';
    return;
  }
  prefixError.value = '';
  prefixDraft.value = '';
  write({ prefixes: [...settings.value.prefixes, value] });
}

function removePrefix(prefix) {
  if (settings.value.prefixes.length <= 1) {
    prefixError.value = '前缀不能为空且不能包含空白字符';
    return;
  }
  write({ prefixes: settings.value.prefixes.filter((p) => p !== prefix) });
}

function openPluginConfig(plugin) {
  activePlugin.value = plugin;
  pluginConfigVisible.value = true;
}
</script>

<style scoped>
.bl-cmd { display: flex; flex-direction: column; gap: 16px; }
.bl-cmd-head { display: flex; align-items: flex-start; justify-content: space-between; gap: 12px; }
.bl-cmd-head-right { display: flex; align-items: center; gap: 8px; flex: none; }
.bl-cmd-title { font-size: 14px; font-weight: 600; }
.bl-cmd-count { font-size: 12px; color: var(--el-text-color-secondary); }
.bl-cmd-desc { font-size: 12px; color: var(--el-text-color-secondary); margin-top: 4px; line-height: 1.5; }
.bl-cmd-field { display: flex; flex-direction: column; gap: 4px; align-items: flex-start; }
.bl-cmd-label { font-size: 12px; color: var(--el-text-color-regular); }
.bl-cmd-tip { margin: 0; font-size: 11px; color: var(--el-text-color-placeholder); line-height: 1.6; }
.bl-cmd-error { color: var(--el-color-danger); }
.bl-cmd-prefix-btn { font-family: var(--el-font-family-monospace, monospace); }
.bl-cmd-prefix-pop { display: flex; flex-direction: column; gap: 8px; }
.bl-cmd-prefix-tags { display: flex; flex-wrap: wrap; gap: 6px; }
.bl-cmd-drawer-desc { font-size: 12px; color: var(--el-text-color-secondary); margin-bottom: 10px; }
.bl-cmd-group { display: flex; flex-direction: column; gap: 6px; }
.bl-cmd-group-title { font-size: 13px; font-weight: 600; }
.bl-cmd-list { border: 1px solid var(--el-border-color-lighter); border-radius: var(--r-md); overflow: hidden; }
.bl-cmd-item { display: flex; align-items: center; justify-content: space-between; gap: 12px; padding: 8px 12px; background: var(--el-fill-color-blank); }
.bl-cmd-item + .bl-cmd-item { border-top: 1px solid var(--el-border-color-lighter); }
.bl-cmd-item-main { display: flex; align-items: baseline; gap: 8px; min-width: 0; flex-wrap: wrap; }
.bl-cmd-name { font-family: var(--el-font-family-monospace, monospace); font-size: 13px; }
.bl-cmd-alias { font-size: 11px; color: var(--el-text-color-placeholder); }
.bl-cmd-desc-text { font-size: 12px; color: var(--el-text-color-secondary); }
.bl-cmd-badge { font-size: 11px; color: var(--el-color-warning); border: 1px solid var(--el-color-warning-light-5); border-radius: 4px; padding: 0 4px; }
.bl-cmd-item-ops { display: flex; align-items: center; gap: 8px; flex: none; }
.bl-cmd-perm { width: 110px; }
</style>
