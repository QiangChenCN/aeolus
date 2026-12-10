<template>
  <div class="df">
    <span class="df-name">{{ filter.name || filter.field }}</span>
    <el-select
      v-if="useSelect && filter.control === 'multi'"
      :model-value="modelValue"
      multiple
      clearable
      filterable
      collapse-tags
      :style="controlStyle"
      @update:model-value="emit('update:modelValue', $event)"
    >
      <el-option v-for="o in options" :key="String(o.value)" :label="o.label" :value="o.value" />
    </el-select>
    <el-select
      v-else-if="useSelect"
      :model-value="modelValue"
      clearable
      filterable
      :style="controlStyle"
      @update:model-value="emit('update:modelValue', $event)"
    >
      <el-option v-for="o in options" :key="String(o.value)" :label="o.label" :value="o.value" />
    </el-select>
    <el-date-picker
      v-else-if="filter.control === 'date'"
      :model-value="modelValue"
      type="datetime"
      placeholder="选择时间"
      value-format="YYYY-MM-DD HH:mm:ss"
      :style="controlStyle"
      @update:model-value="emit('update:modelValue', $event)"
    />
    <el-input-number
      v-else-if="filter.control === 'number'"
      :model-value="modelValue"
      :controls="false"
      :style="controlStyle"
      @update:model-value="emit('update:modelValue', $event)"
    />
    <el-input
      v-else
      :model-value="modelValue"
      clearable
      :style="controlStyle"
      @update:model-value="emit('update:modelValue', $event)"
    />
    <el-button link type="primary" @click="emit('clear')">清除</el-button>
  </div>
</template>

<script setup>
import { computed } from 'vue';

const props = defineProps({
  filter: { type: Object, required: true },
  modelValue: { type: [String, Number, Boolean, Array, Date, Object], default: null },
  options: { type: Array, default: () => [] },
  width: { type: Number, default: 200 },
});
const emit = defineEmits(['update:modelValue', 'clear']);

const useSelect = computed(() =>
  ['select', 'multi'].includes(props.filter?.control || 'select') && props.options.length > 0,
);
const controlStyle = computed(() => ({ width: `${props.width}px` }));
</script>

<style scoped>
.df { display: flex; align-items: center; gap: 8px; }
.df-name { color: var(--el-text-color-regular); font-size: 12px; white-space: nowrap; }
</style>
