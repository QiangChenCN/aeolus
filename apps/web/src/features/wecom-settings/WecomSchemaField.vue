<template>
  <div class="sf">
    <!-- 对象：按 properties 逐项展开（$ref 自动解析，深度上限防自引用循环） -->
    <template v-if="resolved.type === 'object' && resolved.properties && depth < 4">
      <div v-for="(prop, key) in resolved.properties" :key="key" class="sf-field">
        <div class="sf-head">
          <span class="sf-name">{{ key }}</span>
          <span v-if="required.includes(key)" class="sf-req">必填</span>
          <span class="sf-type">{{ fieldType(prop) }}</span>
        </div>
        <div v-if="prop.description" class="sf-desc">{{ prop.description }}</div>
        <WecomSchemaField
          :value="value && value[key]"
          :schema="prop"
          :schemas="schemas"
          :depth="depth + 1"
          @update:value="(v) => setKey(key, v)"
        />
      </div>
    </template>

    <!-- 数组：逐项编辑，支持增删 -->
    <template v-else-if="resolved.type === 'array'">
      <div class="sf-array">
        <div v-for="(item, i) in (Array.isArray(value) ? value : [])" :key="i" class="sf-array-row">
          <WecomSchemaField
            :value="item"
            :schema="resolved.items || {}"
            :schemas="schemas"
            :depth="depth + 1"
            @update:value="(v) => setItem(i, v)"
          />
          <el-button link type="danger" size="small" @click="removeItem(i)">移除</el-button>
        </div>
        <el-button size="small" @click="addItem">+ 添加一项</el-button>
      </div>
    </template>

    <!-- 枚举：下拉选择 -->
    <template v-else-if="resolved.enum && resolved.enum.length">
      <el-select
        :model-value="value"
        clearable
        placeholder="请选择"
        style="width: 100%"
        @update:model-value="emitValue"
      >
        <el-option v-for="v in resolved.enum" :key="String(v)" :label="String(v)" :value="v" />
      </el-select>
    </template>

    <template v-else-if="resolved.type === 'boolean'">
      <el-switch :model-value="!!value" @update:model-value="emitValue" />
    </template>

    <template v-else-if="resolved.type === 'integer' || resolved.type === 'number'">
      <el-input-number
        :model-value="typeof value === 'number' ? value : undefined"
        :controls="false"
        style="width: 100%"
        @update:model-value="emitValue"
      />
    </template>

    <template v-else-if="resolved.type === 'string'">
      <el-input
        :model-value="value == null ? '' : String(value)"
        :placeholder="resolved.description || ''"
        @update:model-value="emitValue"
      />
    </template>

    <!-- 深层嵌套或复杂结构：给 JSON 输入框，附字段说明，不强迫用户猜结构 -->
    <template v-else>
      <el-input
        :model-value="typeof value === 'string' ? value : value == null ? '' : JSON.stringify(value)"
        type="textarea"
        :rows="2"
        :placeholder="resolved.description || '按字段说明填写；对象请填 JSON'"
        @update:model-value="onText"
      />
    </template>
  </div>
</template>

<script setup>
import { computed } from 'vue';

const props = defineProps({
  value: { default: undefined },
  schema: { type: Object, default: () => ({}) },
  schemas: { type: Object, default: () => ({}) },
  depth: { type: Number, default: 0 },
});
const emit = defineEmits(['update:value']);

/** 解析 $ref（带访问集合防循环；超过深度时由上层降级为 JSON 输入）。 */
const resolved = computed(() => {
  let s = props.schema || {};
  const seen = new Set();
  for (let i = 0; i < 8 && s && s.$ref && !seen.has(s.$ref); i += 1) {
    seen.add(s.$ref);
    const name = String(s.$ref).split('/').pop();
    const target = props.schemas?.[name];
    if (!target) break;
    s = { ...target, ...(s.description ? { description: s.description } : {}) };
  }
  return s || {};
});

const required = computed(() => (Array.isArray(resolved.value.required) ? resolved.value.required : []));

function fieldType(p) {
  if (!p) return '';
  if (p.$ref) return String(p.$ref).split('/').pop();
  if (p.enum) return 'enum';
  return p.type || 'any';
}

function emitValue(v) {
  emit('update:value', v);
}

function setKey(key, v) {
  emit('update:value', { ...(props.value && typeof props.value === 'object' ? props.value : {}), [key]: v });
}

function setItem(i, v) {
  const arr = Array.isArray(props.value) ? [...props.value] : [];
  arr[i] = v;
  emit('update:value', arr);
}

function removeItem(i) {
  const arr = Array.isArray(props.value) ? [...props.value] : [];
  arr.splice(i, 1);
  emit('update:value', arr);
}

function addItem() {
  const items = resolved.value.items || {};
  const initial = items.type === 'object' ? {} : items.type === 'array' ? [] : items.type === 'boolean' ? false : '';
  emit('update:value', [...(Array.isArray(props.value) ? props.value : []), initial]);
}

function onText(v) {
  const t = String(v).trim();
  if (!t) return emit('update:value', undefined);
  try {
    emit('update:value', JSON.parse(t));
  } catch {
    emit('update:value', t);
  }
}
</script>

<style scoped>
.sf { min-width: 0; }
.sf-field { margin-bottom: 10px; }
.sf-head { display: flex; align-items: center; gap: 6px; flex-wrap: wrap; }
.sf-name { font-weight: 600; font-size: 13px; }
.sf-req { color: #d32f2f; font-size: 11px; }
.sf-type { color: var(--el-text-color-secondary); font-size: 11px; }
.sf-desc { color: var(--el-text-color-secondary); font-size: 12px; margin: 2px 0 5px; line-height: 1.4; }
.sf-array-row { display: flex; align-items: flex-start; gap: 6px; margin-bottom: 6px; }
.sf-array-row > :first-child { flex: 1; min-width: 0; }
</style>
