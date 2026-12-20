<template>
  <div class="bl-cond">
    <p v-if="!rows.length" class="bl-cond-empty">无条件，始终触发。</p>

    <div v-for="(r, i) in rows" :key="i" class="bl-cond-row">
      <el-select
        :model-value="r.field"
        size="small"
        class="bl-cond-field"
        @update:model-value="(v) => update(i, { field: v })"
      >
        <el-option v-for="f in filterFields" :key="f.key" :label="f.label" :value="f.key" />
      </el-select>

      <el-select
        :model-value="r.operator"
        size="small"
        class="bl-cond-op"
        @update:model-value="(v) => update(i, { operator: v })"
      >
        <el-option
          v-for="op in operatorsFor(r.field)"
          :key="op.key"
          :label="op.label"
          :value="op.key"
        />
      </el-select>

      <!-- 值控件按字段类型分发：布尔开关 / 枚举下拉 / 枚举多选 / 文本 -->
      <el-switch
        v-if="fieldDef(r.field)?.valueType === 'boolean'"
        :model-value="r.value === true || r.value === 'true'"
        size="small"
        @update:model-value="(v) => update(i, { value: v })"
      />
      <el-select
        v-else-if="fieldDef(r.field)?.valueType === 'enum'"
        :model-value="r.value"
        size="small"
        class="bl-cond-value"
        @update:model-value="(v) => update(i, { value: v })"
      >
        <el-option
          v-for="o in fieldDef(r.field)?.options || []"
          :key="o.key"
          :label="o.label"
          :value="o.key"
        />
      </el-select>
      <el-select
        v-else-if="fieldDef(r.field)?.valueType === 'enum_multi'"
        :model-value="splitMulti(r.value)"
        size="small"
        multiple
        collapse-tags
        class="bl-cond-value"
        @update:model-value="(v) => update(i, { value: (v || []).join(',') })"
      >
        <el-option
          v-for="o in fieldDef(r.field)?.options || []"
          :key="o.key"
          :label="o.label"
          :value="o.key"
        />
      </el-select>
      <el-input
        v-else
        :model-value="r.value"
        size="small"
        class="bl-cond-value"
        placeholder="条件值"
        @update:model-value="(v) => update(i, { value: v })"
      />

      <el-button size="small" text @click="remove(i)">
        <el-icon><Delete /></el-icon>
      </el-button>
    </div>

    <el-button size="small" text class="bl-cond-add" @click="add">
      <el-icon><Plus /></el-icon>添加条件
    </el-button>
  </div>
</template>

<script setup>
import { computed } from 'vue';
import { Delete, Plus } from '@element-plus/icons-vue';

/**
 * 路由触发条件构建器（对齐 LangBot 的条件列表）。
 *
 * 字段与操作符的合法组合由后端目录给出（filterFields.operators），
 * 切换字段时操作符自动回落到该字段支持的首个，避免提交非法组合。
 */
const props = defineProps({
  modelValue: { type: Array, default: () => [] },
  /** 后端 filterFields：{ key, label, valueType, operators, options }。 */
  filterFields: { type: Array, default: () => [] },
  /** 后端 filterOperators：{ key, label }。 */
  operators: { type: Array, default: () => [] },
});
const emit = defineEmits(['update:modelValue']);

const rows = computed(() => props.modelValue || []);

function fieldDef(key) {
  return props.filterFields.find((f) => f.key === key) || null;
}

/** 该字段允许的操作符（后端目录已按字段给好）。 */
function operatorsFor(field) {
  const def = fieldDef(field);
  const allowed = def?.operators || [];
  return props.operators.filter((o) => allowed.includes(o.key));
}

function splitMulti(v) {
  return String(v || '').split(',').map((x) => x.trim()).filter(Boolean);
}

/** 更新一行；换字段时同步把操作符与值重置为该字段的默认组合。 */
function update(index, patch) {
  const next = rows.value.map((r, i) => {
    if (i !== index) return { ...r };
    const merged = { ...r, ...patch };
    if (patch.field && patch.field !== r.field) {
      const def = fieldDef(patch.field);
      merged.operator = def?.operators?.[0] || 'eq';
      merged.value = def?.defaultValue ?? '';
    }
    return merged;
  });
  emit('update:modelValue', next);
}

function remove(index) {
  emit('update:modelValue', rows.value.filter((_, i) => i !== index));
}

function add() {
  const def = props.filterFields[0];
  if (!def) return;
  emit('update:modelValue', [
    ...rows.value,
    { field: def.key, operator: def.operators?.[0] || 'eq', value: def.defaultValue ?? '' },
  ]);
}
</script>

<style scoped>
.bl-cond-empty { margin: 0 0 6px; font-size: var(--el-font-size-extra-small); color: var(--el-text-color-placeholder); }
.bl-cond-row { display: flex; align-items: center; gap: 6px; margin-bottom: 6px; }
.bl-cond-field { width: 130px; flex: none; }
.bl-cond-op { width: 105px; flex: none; }
.bl-cond-value { flex: 1 1 auto; min-width: 0; }
.bl-cond-add { margin-left: 0; }
</style>
