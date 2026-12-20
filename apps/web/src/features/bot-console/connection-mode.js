/**
 * 接入方式（对齐 LangBot BotForm.tsx 的 connectionMode ToggleGroup）。
 *
 * LangBot 的接入方式本身不落库：它是「适配器动态表单里 webhook 地址字段」的
 * 一个更友好的入口——切换接入方式等价于改写那个控制字段（show_if 指向的字段），
 * 并把控制字段本身从表单里隐藏。本项目沿用同一口径：
 *  - 没有 webhook-url 字段 → 只支持长连接；
 *  - 有 webhook-url 但没有 show_if → 只支持 Webhook；
 *  - 有 webhook-url 且带 show_if → 两种都支持，由控制字段的值决定当前是哪种。
 */

/** 接入方式取值（与 LangBot 一致）。 */
export const CONNECTION_MODES = ['webhook', 'persistent'];

/** Webhook 地址字段（LangBot: type === WEBHOOK_URL）。 */
export function findWebhookField(fields) {
  return (Array.isArray(fields) ? fields : []).find((f) => f?.type === 'webhook-url') || null;
}

/** 该适配器支持哪些接入方式。 */
export function supportedConnectionModes(fields) {
  const webhookField = findWebhookField(fields);
  if (!webhookField) return ['persistent'];
  if (webhookField.showIf) return ['webhook', 'persistent'];
  return ['webhook'];
}

/**
 * 由当前配置推导接入方式（LangBot 的 detectConnectionMode）。
 *
 * 取控制字段的当前值，取不到时用它的默认值。
 */
export function detectConnectionMode(fields, values) {
  const webhookField = findWebhookField(fields);
  if (!webhookField) return 'persistent';
  if (!webhookField.showIf) return 'webhook';
  const field = webhookField.showIf.field;
  const controller = (Array.isArray(fields) ? fields : []).find((f) => f?.key === field);
  const current = values?.[field] !== undefined ? values[field] : controller?.default;
  return matchesConnection(webhookField.showIf, field, current) ? 'webhook' : 'persistent';
}

/**
 * 切换接入方式 → 写回控制字段的值（LangBot 的 applyConnectionMode）。
 *
 * 候选值依次取：控制字段默认值、它的选项、true、false、''；
 * 选第一个「条件求值结果与目标模式一致」的候选。
 */
export function applyConnectionMode(fields, values, mode) {
  const webhookField = findWebhookField(fields);
  const condition = webhookField?.showIf;
  if (!condition) return values || {};
  const list = Array.isArray(fields) ? fields : [];
  const controller = list.find((f) => f?.key === condition.field);
  const candidates = [
    controller?.default,
    ...(controller?.options || []).map((o) => o.key),
    true,
    false,
    '',
  ];
  const shouldMatch = mode === 'webhook';
  const nextValue = candidates.find(
    (c) => c !== undefined && matchesConnection(condition, condition.field, c) === shouldMatch,
  );
  if (nextValue === undefined) return values || {};
  return { ...(values || {}), [condition.field]: nextValue };
}

/** 接入方式切换后要隐藏的控制字段（LangBot 的 hiddenItemNames）。 */
export function connectionModeControllerNames(fields) {
  const webhookField = findWebhookField(fields);
  const field = webhookField?.showIf?.field;
  return field ? [field] : [];
}

/**
 * 条件求值（与 @shared/utils/dynamic-form.js 的 matchesCondition 同口径，
 * 这里只判「某个字段的值是否命中条件」，不引入共享层依赖）。
 */
function matchesConnection(condition, field, actual) {
  if (!condition || !field) return false;
  const expected = condition.value;
  const same = (a, b) => {
    if (a === b) return true;
    if (a === undefined || a === null || b === undefined || b === null) return false;
    return String(a) === String(b);
  };
  switch (condition.operator || 'eq') {
    case 'eq':
      return same(actual, expected);
    case 'neq':
    case 'ne':
      return !same(actual, expected);
    case 'in':
      return Array.isArray(expected) && expected.some((v) => same(actual, v));
    default:
      return false;
  }
}
