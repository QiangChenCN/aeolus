<template>
  <div v-if="visible" class="df-field">
    <label class="df-label">
      {{ field.label }}
      <span v-if="field.required" class="df-req">*</span>
      <el-tooltip v-if="disabledTooltip" :content="disabledTooltip" placement="top">
        <el-icon class="df-lock"><InfoFilled /></el-icon>
      </el-tooltip>
    </label>

    <!-- 只读系统项（LangBot 的 __system.* 命名空间）：值由运行时提供，可复制 -->
    <div v-if="isSystem" class="df-system">
      <span class="df-system-value">{{ systemValue }}</span>
      <el-button size="small" text @click="copySystem">复制</el-button>
    </div>

    <!-- 展示型字段（webhook 地址 / 嵌入代码 / 下载链接）：只说明，不进配置 -->
    <div v-else-if="displayOnly" class="df-hint">
      <template v-if="field.description">{{ field.description }}</template>
      <a v-if="field.url" class="df-link" :href="field.url" target="_blank" rel="noreferrer">
        {{ field.downloadFilename || field.url }}
      </a>
    </div>

    <!-- 字符串 / 密钥 -->
    <el-input
      v-else-if="isTextInput"
      :model-value="textValue"
      :type="isSecret ? 'password' : 'text'"
      :show-password="isSecret"
      :placeholder="field.placeholder || field.label"
      :disabled="disabled"
      @update:model-value="emitValue"
    />

    <!-- 多行文本 -->
    <el-input
      v-else-if="type === 'text'"
      :model-value="textValue"
      type="textarea"
      :rows="3"
      :placeholder="field.placeholder || field.label"
      :disabled="disabled"
      @update:model-value="emitValue"
    />

    <!-- JSON -->
    <div v-else-if="type === 'json'" class="df-json">
      <el-input
        :model-value="textValue"
        type="textarea"
        :rows="4"
        :placeholder="field.placeholder || '{ }'"
        :disabled="disabled"
        @update:model-value="emitValue"
      />
      <div v-if="!jsonValid" class="df-hint df-warn">JSON 格式不正确</div>
    </div>

    <!-- 下拉选择 -->
    <el-select
      v-else-if="type === 'select'"
      :model-value="textValue"
      :placeholder="field.placeholder || '请选择'"
      :disabled="disabled"
      :allow-create="!!field.allowCustom"
      :filterable="!!field.allowCustom"
      default-first-option
      style="width: 100%"
      @update:model-value="emitValue"
    >
      <el-option v-for="o in field.options || []" :key="String(o.value)" :label="o.label" :value="o.value" />
    </el-select>

    <!-- 开关 -->
    <el-switch
      v-else-if="type === 'boolean'"
      :model-value="!!modelValue"
      :disabled="disabled"
      @update:model-value="emitValue"
    />

    <!-- 数值 -->
    <el-input-number
      v-else-if="isNumber"
      :model-value="numberValue"
      :disabled="disabled"
      @update:model-value="emitValue"
    />

    <!-- 字符串数组 -->
    <div v-else-if="type === 'array[string]'" class="df-list">
      <div v-for="(item, idx) in listValue" :key="idx" class="df-list-row">
        <el-input
          :model-value="item"
          :disabled="disabled"
          @update:model-value="updateItem(idx, $event)"
        />
        <el-button size="small" text :disabled="disabled" @click="removeItem(idx)">
          <el-icon><Delete /></el-icon>
        </el-button>
      </div>
      <el-button size="small" :disabled="disabled" @click="addItem">
        <el-icon><Plus /></el-icon>添加
      </el-button>
    </div>

    <div v-if="field.description && !displayOnly" class="df-hint">{{ field.description }}</div>
    <div v-if="field.helpLinks && field.helpLinks.zh" class="df-hint">
      <a class="df-link" :href="field.helpLinks.zh" target="_blank" rel="noreferrer">查看说明文档</a>
    </div>
  </div>
</template>

<script setup>
import { computed } from 'vue';
import { ElMessage } from 'element-plus';
import { InfoFilled, Delete, Plus } from '@element-plus/icons-vue';
import {
  SYSTEM_FIELD_PREFIX, isDisplayField, isSystemField, normalizeFieldType,
} from '@shared/utils/dynamic-form.js';

/**
 * 动态凭据字段渲染器 —— 移植自 LangBot 的 DynamicFormItemComponent：
 * 按字段类型分发控件，密钥走带眼睛的密文框，条件禁用时保留可见并给出原因。
 */
const props = defineProps({
  /** 渠道清单里的字段定义（后端 /bot/channels 下发） */
  field: { type: Object, required: true },
  /** 当前值（表单态：布尔是 boolean，数值是 number，数组是 string[]） */
  modelValue: { type: [String, Number, Boolean, Array, Object], default: '' },
  /** 条件禁用（disable_if 命中） */
  disabled: { type: Boolean, default: false },
  /** 禁用原因提示 */
  disabledTooltip: { type: String, default: '' },
  /** 运行时系统上下文（__system.* 字段的取值来源） */
  systemContext: { type: Object, default: () => ({}) },
});
const emit = defineEmits(['update:modelValue']);

const type = computed(() => normalizeFieldType(props.field));
const isSecret = computed(() => !!props.field.secret || type.value === 'secret');
const isTextInput = computed(() => ['string', 'secret', 'unknown'].includes(type.value));
const isNumber = computed(() => ['integer', 'number', 'float'].includes(type.value));
const isSystem = computed(() => isSystemField(props.field));
const displayOnly = computed(() => isDisplayField(props.field) && !isSystem.value);

const textValue = computed(() => (props.modelValue === undefined || props.modelValue === null
  ? ''
  : String(props.modelValue)));
const numberValue = computed(() => {
  const n = Number(props.modelValue);
  return Number.isFinite(n) ? n : undefined;
});
const listValue = computed(() => (Array.isArray(props.modelValue) ? props.modelValue : []));
const jsonValid = computed(() => {
  const s = textValue.value.trim();
  if (!s) return true;
  try {
    JSON.parse(s);
    return true;
  } catch {
    return false;
  }
});

/** LangBot 的系统项无值时整块隐藏（没有可展示的内容就不占位）。 */
const systemValue = computed(() => {
  if (!isSystem.value) return '';
  const key = props.field.key.slice(SYSTEM_FIELD_PREFIX.length);
  const raw = props.systemContext?.[key];
  if (raw === undefined || raw === null || raw === '') return '';
  return Array.isArray(raw) ? raw.map(String).join('\n') : String(raw);
});
const visible = computed(() => (isSystem.value ? !!systemValue.value : true));

function emitValue(v) {
  emit('update:modelValue', v);
}

function updateItem(idx, value) {
  const next = [...listValue.value];
  next[idx] = value;
  emit('update:modelValue', next);
}

function removeItem(idx) {
  const next = listValue.value.filter((_, i) => i !== idx);
  emit('update:modelValue', next);
}

function addItem() {
  emit('update:modelValue', [...listValue.value, '']);
}

async function copySystem() {
  const text = systemValue.value;
  try {
    await navigator.clipboard.writeText(text);
    ElMessage.success('已复制');
  } catch {
    ElMessage.warning('复制失败，请手动选择文本');
  }
}
</script>

<style scoped>
.df-field { margin-top: 18px; }
.df-label { display: flex; align-items: center; gap: 5px; font-size: 13px; margin-bottom: 7px; }
.df-req { color: var(--el-color-danger); }
.df-lock { color: var(--el-text-color-placeholder); cursor: help; }
.df-hint { font-size: 12px; color: var(--el-text-color-secondary); margin-top: 6px; line-height: 1.5; }
.df-warn { color: var(--el-color-warning); }
.df-link { color: var(--el-color-primary); text-decoration: none; margin-left: 6px; }
.df-system { display: flex; align-items: center; gap: 8px; }
.df-system-value { flex: 1; min-width: 0; word-break: break-all; font-size: 12px; color: var(--el-text-color-regular); }
.df-list { display: flex; flex-direction: column; gap: 8px; align-items: flex-start; }
.df-list-row { display: flex; align-items: center; gap: 6px; width: 100%; }
.df-json { display: flex; flex-direction: column; }
</style>
