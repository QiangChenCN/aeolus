<template>
  <header class="as-header">
    <div class="as-header__lead">
      <span class="as-header__mark" />
      <h1 class="as-header__title">{{ title }}</h1>
      <el-date-picker
        v-if="!hideMonth"
        v-model="monthProxy"
        type="month"
        value-format="YYYY-MM"
        placeholder="选择月份"
        class="as-month"
        @change="(v) => emit('month-change', v)"
      />
      <span v-if="hint" class="as-header__hint">{{ hint }}</span>
      <slot name="lead" />
    </div>
    <div class="as-header__meta">
      <span v-if="saved" class="as-pill as-pill--saved">已保存</span>
      <span v-if="updatedAt" class="as-meta">最后更新：{{ updatedAt }}（{{ updatedBy || '—' }}）</span>
      <slot name="meta" />
      <el-button
        v-if="!hideSave"
        v-perm="'config:write'"
        type="primary"
        :loading="saving"
        :disabled="saveDisabled"
        @click="emit('save')"
      >保存设置</el-button>
    </div>
  </header>
</template>

<script setup>
import { computed } from 'vue';

const props = defineProps({
  title: { type: String, required: true },
  month: { type: String, default: '' },
  hint: { type: String, default: '' },
  saving: { type: Boolean, default: false },
  saved: { type: Boolean, default: false },
  updatedAt: { type: String, default: '' },
  updatedBy: { type: String, default: '' },
  saveDisabled: { type: Boolean, default: false },
  hideMonth: { type: Boolean, default: false },
  hideSave: { type: Boolean, default: false },
});
const emit = defineEmits(['update:month', 'month-change', 'save']);

const monthProxy = computed({
  get: () => props.month,
  set: (v) => emit('update:month', v),
});
</script>

<style>
/* 非 scoped：考核设置 5 页共用的布局与配色底座，随页头组件统一加载一次 */
@import './assess-settings.css';
</style>
