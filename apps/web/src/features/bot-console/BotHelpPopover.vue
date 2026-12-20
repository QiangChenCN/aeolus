<template>
  <el-popover :placement="placement" :width="width" trigger="click">
    <template #reference>
      <button type="button" class="bl-hp-trigger" :aria-label="label">
        <el-icon><QuestionFilled /></el-icon>
      </button>
    </template>
    <slot />
  </el-popover>
</template>

<script setup>
import { QuestionFilled } from '@element-plus/icons-vue';

/**
 * 通用问号气泡（对齐 LangBot 里那几处「圆形问号 + Popover」）。
 *
 * LangBot 在事件路由说明、旧版适配器说明处都用同一个问号图标触发 Popover，
 * 这里抽成共用组件，保证各处的触发器样式与交互一致。
 */
defineProps({
  /** 无障碍标签（同时用作气泡标题的默认值）。 */
  label: { type: String, default: '' },
  /** 弹出位置。 */
  placement: { type: String, default: 'right-start' },
  /** 气泡宽度（px）。 */
  width: { type: Number, default: 420 },
});
</script>

<style scoped>
.bl-hp-trigger {
  display: inline-flex; align-items: center; border: 0; background: transparent; padding: 0;
  color: var(--el-text-color-placeholder); cursor: pointer; font-size: 14px;
}
.bl-hp-trigger:hover { color: var(--el-text-color-regular); }
</style>
