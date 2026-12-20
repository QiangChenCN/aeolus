<template>
  <div class="bl-lc">
    <div class="bl-lc-head">
      <div class="bl-lc-title">消息生命周期</div>
      <div class="bl-lc-hint">图标表示在这一步起作用的已启用插件。</div>
    </div>
    <ol class="bl-lc-steps">
      <li v-for="step in steps" :key="step.key" class="bl-lc-step" :data-step="step.key">
        <div class="bl-lc-line">
          <span class="bl-lc-rule left" />
          <span class="bl-lc-icon"><el-icon><component :is="step.icon" /></el-icon></span>
          <span class="bl-lc-rule right" />
        </div>
        <div class="bl-lc-name">{{ step.label }}</div>
        <div v-if="step.caption" class="bl-lc-caption">{{ step.caption }}</div>
        <div class="bl-lc-items">
          <span v-for="item in step.items" :key="item.name" class="bl-lc-item" :title="item.detail">
            {{ item.name }}
          </span>
          <span v-if="!step.items.length" class="bl-lc-empty">{{ step.empty }}</span>
        </div>
      </li>
    </ol>
  </div>
</template>

<script setup>
import { computed } from 'vue';
import { buildLifecycleSteps } from './plugin-lifecycle.js';

/**
 * 消息生命周期 7 步图（对齐 LangBot 的 BotPluginsPanel 里的生命周期图）。
 *
 * 结构与上游一致：横向 7 格，每格一个圆形图标、步骤名、一行说明，
 * 以及「在这一步起作用的东西」标签。
 */
const props = defineProps({
  /** 当前适配器显示名。 */
  adapterLabel: { type: String, default: '' },
  /** 命令设置。 */
  commandSettings: { type: Object, default: () => ({}) },
  /** 内置命令目录。 */
  commands: { type: Array, default: () => [] },
  /** 消息策略。 */
  policy: { type: Object, default: null },
  /** 路由规则。 */
  bindings: { type: Array, default: () => [] },
});

const steps = computed(() => buildLifecycleSteps({
  adapterLabel: props.adapterLabel,
  commandSettings: props.commandSettings,
  commands: props.commands,
  policy: props.policy,
  bindings: props.bindings,
}));
</script>

<style scoped>
.bl-lc {
  border: 1px solid var(--el-border-color-lighter); border-radius: var(--r-md);
  padding: 12px 14px; background: var(--el-fill-color-blank);
}
.bl-lc-head { display: flex; align-items: baseline; justify-content: space-between; gap: 8px; margin-bottom: 10px; }
.bl-lc-title { font-size: 13px; font-weight: 600; }
.bl-lc-hint { font-size: 11px; color: var(--el-text-color-placeholder); }
.bl-lc-steps { display: flex; align-items: flex-start; margin: 0; padding: 0; list-style: none; overflow-x: auto; }
.bl-lc-step { display: flex; flex-direction: column; align-items: center; min-width: 0; flex: 1; }
.bl-lc-line { display: flex; align-items: center; width: 100%; }
.bl-lc-rule { height: 1px; flex: 1; background: var(--el-border-color); }
.bl-lc-rule.left { background: transparent; }
.bl-lc-step:last-child .bl-lc-rule.right { background: transparent; }
.bl-lc-icon {
  display: inline-flex; align-items: center; justify-content: center; flex: none;
  width: 28px; height: 28px; border-radius: 50%;
  border: 1px solid var(--el-border-color); background: var(--el-bg-color);
  color: var(--el-text-color-secondary); font-size: 14px;
}
.bl-lc-name { margin-top: 6px; font-size: 12px; font-weight: 600; color: var(--el-text-color-primary); text-align: center; }
.bl-lc-caption {
  width: 100%; margin-top: 2px; padding: 0 4px; font-size: 10px; color: var(--el-text-color-placeholder);
  text-align: center; overflow: hidden; text-overflow: ellipsis; white-space: nowrap;
}
.bl-lc-items { display: flex; flex-wrap: wrap; justify-content: center; gap: 4px; margin-top: 6px; min-height: 20px; }
.bl-lc-item {
  max-width: 100%; padding: 2px 6px; border: 1px solid var(--el-border-color-lighter); border-radius: 4px;
  background: var(--el-fill-color-light); font-size: 10px; color: var(--el-text-color-regular);
  overflow: hidden; text-overflow: ellipsis; white-space: nowrap;
}
.bl-lc-empty { font-size: 10px; color: var(--el-text-color-placeholder); text-align: center; line-height: 1.4; }
</style>
