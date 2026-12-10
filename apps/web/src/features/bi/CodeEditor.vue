<template>
  <div class="ce">
    <div ref="linesRef" class="ce-lines">
      <div v-for="n in lineCount" :key="n">{{ n }}</div>
    </div>
    <textarea
      v-model="inner"
      class="ce-input"
      spellcheck="false"
      :readonly="readonly"
      :placeholder="placeholder"
      @scroll="syncScroll"
    />
  </div>
</template>

<script setup>
import { computed, ref } from 'vue';

const props = defineProps({
  modelValue: { type: String, default: '' },
  readonly: { type: Boolean, default: false },
  placeholder: { type: String, default: 'SELECT ...' },
});
const emit = defineEmits(['update:modelValue']);
const linesRef = ref(null);

const inner = computed({
  get: () => props.modelValue,
  set: (v) => emit('update:modelValue', v),
});
const lineCount = computed(() => String(props.modelValue || '').split('\n').length);

function syncScroll(e) {
  if (linesRef.value) linesRef.value.scrollTop = e.target.scrollTop;
}
</script>

<style scoped>
.ce {
  display: flex;
  border: 1px solid var(--el-border-color);
  border-radius: 6px;
  overflow: hidden;
  background: var(--el-bg-color);
}

.ce-lines {
  width: 42px;
  padding: 8px 6px;
  text-align: right;
  color: var(--el-text-color-placeholder);
  background: var(--el-fill-color-light);
  font-family: ui-monospace, Menlo, Consolas, monospace;
  font-size: 12px;
  line-height: 19px;
  overflow: hidden;
}

.ce-input {
  flex: 1;
  min-height: 260px;
  padding: 8px 10px;
  border: 0;
  outline: none;
  resize: vertical;
  color: var(--el-text-color-primary);
  background: transparent;
  font-family: ui-monospace, Menlo, Consolas, monospace;
  font-size: 12px;
  line-height: 19px;
}
</style>
