<template>
  <div v-if="modes.length > 1" class="bl-conn">
    <div class="bl-conn-head">
      <div class="bl-conn-title">接入方式</div>
      <div class="bl-conn-desc">从当前适配器支持的接入方式中选择一种。</div>
    </div>
    <div class="bl-conn-group">
      <button
        v-for="m in MODES"
        :key="m.key"
        type="button"
        class="bl-conn-item"
        :class="{ active: modelValue === m.key }"
        :disabled="!modes.includes(m.key)"
        @click="select(m.key)"
      >
        <span class="bl-conn-item-title">{{ m.label }}</span>
        <span class="bl-conn-item-desc">{{ m.desc }}</span>
      </button>
    </div>
  </div>
</template>

<script setup>
import { computed } from 'vue';
import { Link, Connection } from '@element-plus/icons-vue';

/**
 * 接入方式选择（对齐 LangBot BotForm 的 connectionMode ToggleGroup）。
 *
 * 它不新增后端字段：切换时把「Webhook 地址字段 show_if 指向的控制字段」改写掉，
 * 控制字段本身随后从动态表单里隐藏（见 BotDetailView 的 visibleConfigFields）。
 */
const props = defineProps({
  /** 当前接入方式：webhook / persistent。 */
  modelValue: { type: String, default: '' },
  /** 该适配器支持的接入方式。 */
  modes: { type: Array, default: () => [] },
});
const emit = defineEmits(['update:modelValue']);

/** 两种接入方式的文案（LangBot zh-Hans 原文，本项目替换自称）。 */
const MODES = [
  {
    key: 'webhook',
    label: 'Webhook',
    desc: '平台向本系统生成的地址推送事件。',
    icon: Link,
  },
  {
    key: 'persistent',
    label: '长连接',
    desc: '本系统主动保持 Socket 或流式连接。',
    icon: Connection,
  },
];

function select(key) {
  if (key === props.modelValue) return;
  if (!props.modes.includes(key)) return;
  emit('update:modelValue', key);
}

const modes = computed(() => props.modes || []);
</script>

<style scoped>
.bl-conn { border: 1px solid var(--el-border-color-lighter); border-radius: var(--r-md); padding: 12px 14px; margin-bottom: 14px; background: var(--el-fill-color-blank); }
.bl-conn-title { font-size: 13px; font-weight: 600; }
.bl-conn-desc { font-size: 12px; color: var(--el-text-color-secondary); margin-top: 3px; }
.bl-conn-group { display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); gap: 10px; margin-top: 10px; }
.bl-conn-item {
  text-align: left; border: 1px solid var(--el-border-color-lighter); border-radius: var(--r-md);
  background: var(--el-fill-color-blank); padding: 10px 12px; cursor: pointer; font: inherit; color: inherit;
  display: flex; flex-direction: column; gap: 4px;
}
.bl-conn-item:hover:not(:disabled) { border-color: var(--el-color-primary-light-5); }
.bl-conn-item.active { border-color: var(--el-color-primary); background: var(--el-color-primary-light-9); }
.bl-conn-item:disabled { opacity: 0.5; cursor: not-allowed; }
.bl-conn-item-title { font-size: 13px; font-weight: 600; display: flex; align-items: center; gap: 6px; }
.bl-conn-item-desc { font-size: 11px; color: var(--el-text-color-secondary); line-height: 1.5; }
</style>
