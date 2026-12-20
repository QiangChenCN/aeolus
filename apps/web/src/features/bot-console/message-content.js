/**
 * 消息组件链解析（对齐 LangBot 的 MessageContentRenderer.parseContent）。
 *
 * LangBot 把一条消息存成 message_chain JSON 字符串；渲染器先尝试解析，
 * 解析成功且是「带 type 的数组」才按组件渲染，否则退回纯文本。
 *
 * 这里保持同一判定口径，避免「有的消息按组件渲染、有的按文本」两套标准。
 */

/** 尝试把消息内容解析成组件链；不是组件链返回 null。 */
export function parseMessageChain(content) {
  const raw = String(content ?? '');
  if (!raw.trim()) return null;
  try {
    const parsed = JSON.parse(raw);
    if (Array.isArray(parsed) && parsed.length > 0 && parsed[0] && parsed[0].type) {
      return parsed;
    }
    return null;
  } catch {
    return null;
  }
}

/** 组件链里可见的组件（Source 恒不可见，对齐 LangBot 的过滤）。 */
export function visibleComponents(chain) {
  return (Array.isArray(chain) ? chain : []).filter((c) => c && c.type !== 'Source');
}

/** 引用的原文（对齐 LangBot：取 origin 里的 Plain 文本）。 */
export function quoteText(component) {
  const origin = Array.isArray(component?.origin) ? component.origin : [];
  const text = origin
    .filter((c) => c && c.type === 'Plain')
    .map((c) => c.text ?? '')
    .join('');
  return text || '[Quote]';
}

/** 内容是否为空（对齐 LangBot 的空消息判定）。 */
export function isEmptyMessage(content) {
  const raw = String(content ?? '');
  return !raw || raw.trim() === '' || raw === '[]' || raw === '""';
}
