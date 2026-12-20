/**
 * 动态凭据表单的纯逻辑 —— 移植自 LangBot：
 *   web/src/app/home/components/dynamic-form/DynamicFormConditions.ts
 *   web/src/app/home/components/dynamic-form/DynamicFormItemComponent.tsx
 *
 * 这里只放「与 Vue 无关」的判定与取值转换，方便单测覆盖；
 * 渲染由 DynamicCredentialField.vue 负责。
 */

/** LangBot 的系统字段命名空间：值来自运行时上下文，不是用户填写的凭据。 */
export const SYSTEM_FIELD_PREFIX = '__system.';

/** 展示型字段类型：值来自运行时上下文或上游回调，不进配置。 */
const DISPLAY_TYPES = new Set([
  'info', 'qr-code-login', 'webhook-url', 'embed-code', 'download-link',
]);

/**
 * 历史字段类型 → LangBot 原生语义。
 * 注意 'text' 不在表里：LangBot 的 text 是多行框，本项目旧清单里的 text 是单行框，
 * 现在清单已全部改用 LangBot 原生类型（单行 = string，多行 = text），无需再兜底。
 */
const LEGACY_TYPE_ALIAS = {
  password: 'secret',
  textarea: 'text',
  webhook: 'webhook-url',
  array: 'array[string]',
};

/** 字段类型归一：历史类型映射到 LangBot 原生语义。 */
export function normalizeFieldType(field) {
  const type = field?.type || 'string';
  return LEGACY_TYPE_ALIAS[type] || type;
}

/** 该字段是否只展示、不进配置。 */
export function isDisplayField(field) {
  return !!field?.readonly || DISPLAY_TYPES.has(field?.type);
}

/** 只读展示项（LangBot 的 `__system.` 命名空间）。 */
export function isSystemField(field) {
  return typeof field?.key === 'string' && field.key.startsWith(SYSTEM_FIELD_PREFIX);
}

/**
 * 取条件引用的值：系统引用走 systemContext，其余优先取表单当前值。
 * 对齐 LangBot 的 resolveShowIfValue。
 */
export function resolveConditionValue(ref, values, systemContext) {
  if (typeof ref !== 'string') return undefined;
  if (ref.startsWith(SYSTEM_FIELD_PREFIX)) {
    return systemContext?.[ref.slice(SYSTEM_FIELD_PREFIX.length)];
  }
  if (values && values[ref] !== undefined) return values[ref];
  return undefined;
}

/** 宽松相等：后端把 extra 统一存成字符串，布尔/数字字段要与条件值按值比较。 */
function sameValue(actual, expected) {
  if (actual === expected) return true;
  if (actual === undefined || actual === null || expected === undefined || expected === null) return false;
  return String(actual) === String(expected);
}

/**
 * 条件求值：eq / neq（ne 为旧写法）/ in。
 * 对齐 LangBot 的 matchesFormCondition。
 */
export function matchesCondition(condition, values, systemContext) {
  if (!condition || !condition.field) return false;
  const actual = resolveConditionValue(condition.field, values, systemContext);
  const expected = condition.value;
  switch (condition.operator || 'eq') {
    case 'eq':
      return sameValue(actual, expected);
    case 'neq':
    case 'ne':
      return !sameValue(actual, expected);
    case 'in':
      return Array.isArray(expected)
        && expected.some((v) => sameValue(actual, v));
    default:
      return false;
  }
}

/** 字段是否显示（LangBot 的 show_if）。 */
export function fieldVisible(field, values, systemContext) {
  if (!field?.showIf) return true;
  return matchesCondition(field.showIf, values, systemContext);
}

/**
 * 字段是否被条件禁用（LangBot 的 disable_if）。
 * 命中时字段仍可见但只读，disabledTooltip 说明原因。
 */
export function fieldDisabledState(field, values, systemContext) {
  if (!field?.disableIf) return { disabled: false, tooltip: '' };
  if (!matchesCondition(field.disableIf, values, systemContext)) {
    return { disabled: false, tooltip: '' };
  }
  return { disabled: true, tooltip: field.disabledTooltip || '' };
}

/** 字段的默认值（未配置时的初值）。 */
export function defaultFieldValue(field) {
  const type = normalizeFieldType(field);
  const d = field?.default;
  if (d !== undefined && d !== null && d !== '') return coerceFieldValue(field, d);
  if (type === 'boolean') return false;
  if (type === 'array[string]') return [];
  if (type === 'integer' || type === 'number' || type === 'float') return field?.default ?? 0;
  return '';
}

/**
 * 配置值（后端统一存字符串）→ 表单值。
 * 布尔开关必须还原成布尔，否则字符串 'false' 会被当成真值。
 */
export function coerceFieldValue(field, raw) {
  const type = normalizeFieldType(field);
  if (raw === undefined || raw === null || raw === '') return defaultFieldValue(field);
  if (type === 'boolean') return raw === true || raw === 'true' || raw === '1';
  if (type === 'integer' || type === 'number' || type === 'float') {
    const n = Number(raw);
    return Number.isFinite(n) ? n : defaultFieldValue(field);
  }
  if (type === 'array[string]') {
    if (Array.isArray(raw)) return raw.map(String);
    return String(raw).split(',').map((x) => x.trim()).filter((x) => x !== '');
  }
  return typeof raw === 'string' ? raw : String(raw);
}

/** 表单值 → 配置值（后端只存字符串）。 */
export function serializeFieldValue(field, value) {
  const type = normalizeFieldType(field);
  if (type === 'boolean') return value ? 'true' : 'false';
  if (type === 'array[string]') {
    return (Array.isArray(value) ? value : []).map((x) => String(x).trim()).filter((x) => x !== '').join(',');
  }
  if (value === undefined || value === null) return '';
  return String(value);
}

/** 逐字段还原 extra：按清单字段类型转换，类型不认识的原样保留。 */
export function coerceExtra(raw, fields) {
  const list = fields || [];
  const out = {};
  for (const [key, value] of Object.entries(raw || {})) {
    const f = list.find((x) => x.key === key);
    out[key] = f ? coerceFieldValue(f, value) : value;
  }
  return out;
}

/** JSON 字段的合法性检查（空值视为合法）。 */
export function isValidJson(text) {
  const s = String(text ?? '').trim();
  if (!s) return true;
  try {
    JSON.parse(s);
    return true;
  } catch {
    return false;
  }
}
