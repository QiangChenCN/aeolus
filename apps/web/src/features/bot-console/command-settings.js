/**
 * 命令设置的归一化（与后端 apps/api/src/modules/bots/bot-config.normalize.ts 同源）。
 *
 * 面板拿到的是后端返回的 command_settings，这里再归一一次，
 * 保证界面永远有完整结构：缺失的前缀回落 ['/']，非法权限回落 everyone。
 */

/** 默认命令设置（对齐后端 DEFAULT_COMMAND_SETTINGS）。 */
export const DEFAULT_COMMAND_SETTINGS = Object.freeze({
  enabled: true,
  prefixes: ['/'],
  groupBypassRespondRules: true,
  builtin: {},
  admins: [],
  denied_reply: 'silent',
});

const isPlainObject = (v) => !!v && typeof v === 'object' && !Array.isArray(v);

/** 去空白、去空串、去重。 */
function strList(v, maxItems = 100, maxLen = 128) {
  if (!Array.isArray(v)) return [];
  const out = [];
  for (const item of v) {
    if (typeof item !== 'string') continue;
    const s = item.trim().slice(0, maxLen);
    if (!s || out.includes(s)) continue;
    out.push(s);
    if (out.length >= maxItems) break;
  }
  return out;
}

/**
 * 归一化命令设置。
 *
 * @param {unknown} raw 后端返回或本地编辑中的 command_settings
 * @returns {object} 完整结构：enabled / prefixes / builtin / admins / denied_reply
 */
export function normalizeCommandSettings(raw) {
  const src = isPlainObject(raw) ? raw : {};
  const prefixes = strList(src.prefixes, 20, 16).filter((p) => !/\s/.test(p));
  const builtin = {};
  if (isPlainObject(src.builtin)) {
    for (const [name, item] of Object.entries(src.builtin)) {
      if (!isPlainObject(item)) continue;
      const out = {};
      if (typeof item.enabled === 'boolean') out.enabled = item.enabled;
      if (item.permission === 'everyone' || item.permission === 'admins') out.permission = item.permission;
      if (Object.keys(out).length) builtin[name] = out;
    }
  }
  return {
    ...DEFAULT_COMMAND_SETTINGS,
    ...src,
    enabled: typeof src.enabled === 'boolean' ? src.enabled : DEFAULT_COMMAND_SETTINGS.enabled,
    prefixes: prefixes.length ? prefixes : [...DEFAULT_COMMAND_SETTINGS.prefixes],
    builtin,
    admins: strList(src.admins),
    denied_reply: src.denied_reply === 'notice' ? 'notice' : 'silent',
  };
}
