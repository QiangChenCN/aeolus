<template>
  <div class="bl-li">
    <div v-if="items.length" class="bl-li-chips">
      <el-tag
        v-for="item in items"
        :key="item"
        size="small"
        type="info"
        :closable="!disabled"
        disable-transitions
        @close="remove(item)"
      >
        {{ item }}
      </el-tag>
    </div>
    <el-input
      v-model="draft"
      size="small"
      :placeholder="placeholder"
      :disabled="disabled"
      @keydown.enter.prevent="add"
      @blur="add"
    />
  </div>
</template>

<script setup>
import { computed, ref, watch } from 'vue';

/**
 * 字符串列表输入（对齐 LangBot PolicySettings 里的 ListInput）。
 *
 * 形态：已添加的条目是标签（可点 × 删除），下面一个输入框——
 * 回车或失焦时把当前文本追加进列表，重复的条目忽略，
 * 草稿里用逗号分隔的多个条目会拆成多条一起追加。
 *
 * 相比「一个逗号分隔的输入框」的好处：条目不会被逗号/空格误伤，
 * 删除单条也不用重新编辑整串。
 */
const props = defineProps({
  /** 列表内容（v-model）。 */
  modelValue: { type: Array, default: () => [] },
  /** 输入框占位文案。 */
  placeholder: { type: String, default: '输入后回车' },
  /** 禁用（沿用默认策略时不可改）。 */
  disabled: { type: Boolean, default: false },
});

const emit = defineEmits(['update:modelValue']);

/** 输入框里的草稿（还没提交进列表的文本）。 */
const draft = ref('');

const items = computed(() => (Array.isArray(props.modelValue) ? props.modelValue : []));

// 外部把列表清空时，输入框里的草稿也一并清掉，避免残留半截文本。
watch(
  () => props.modelValue,
  () => {
    draft.value = '';
  },
);

/**
 * 追加一条：空文本与重复项都忽略。
 *
 * 草稿里可以用逗号分隔多个条目（一次粘贴一批词更方便），
 * 拆开后逐条去重追加。
 */
function add() {
  const parts = draft.value.split(/[,，\n]/).map((x) => x.trim()).filter(Boolean);
  draft.value = '';
  if (!parts.length) return;
  const next = [...items.value];
  for (const item of parts) {
    if (!next.includes(item)) next.push(item);
  }
  if (next.length === items.value.length) return;
  emit('update:modelValue', next);
}

/** 删除一条。 */
function remove(item) {
  emit('update:modelValue', items.value.filter((x) => x !== item));
}
</script>

<style scoped>
.bl-li { display: flex; flex-direction: column; gap: 6px; }
.bl-li-chips { display: flex; flex-wrap: wrap; gap: 4px; }
</style>
