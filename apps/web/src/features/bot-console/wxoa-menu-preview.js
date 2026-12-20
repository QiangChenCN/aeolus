/**
 * 公众号菜单预览与导入（对齐 LangBot 的 WxoaMenuEditor 预览模拟 + import_console）。
 *
 * 预览是对话模拟：点一级菜单展开子菜单气泡，点叶子按钮在聊天区产生一条模拟消息，
 * 让配置者看到「用户在公众号里点下去会发生什么」。
 *
 * 导入侧：LangBot 从公众平台控制台拉菜单（menu.import_console），拉回来的
 * lb:r: / lb:a: 按钮在微信侧没有正文，要用本地已保存的菜单还原——
 * 这段还原逻辑在前端做（LangBot 的 restoreLangBotButtons）。
 */

/** 预览聊天区的欢迎语。 */
export const PREVIEW_WELCOME = '你好，有什么可以帮你？';

/** 预览聊天区最多保留的行数（对齐 LangBot 的 slice(-8)）。 */
export const PREVIEW_MAX_LINES = 8;

/** 未填写时的占位文案。 */
export const PREVIEW_EMPTY = '（未填写）';

/**
 * 模拟点击一个菜单按钮后的对话行。
 *
 * 行分三种角色：system（系统提示）、user（用户发言）、bot（机器人回复）。
 * 固定回复 → system + bot；交给 AI → system + user + bot；
 * 跳转链接 / 小程序 / 自定义事件 → 只有 system 一行。
 */
export function simulateButton(button) {
  const name = String(button?.name || '').trim();
  const lines = [];
  switch (button?.type) {
    case 'reply':
      lines.push({ role: 'system', text: `（点击「${name}」后自动回复）` });
      lines.push({ role: 'bot', text: String(button.text || '').trim() || PREVIEW_EMPTY });
      break;
    case 'ai':
      lines.push({ role: 'system', text: `（点击「${name}」相当于用户发送这句话）` });
      lines.push({ role: 'user', text: String(button.text || '').trim() || PREVIEW_EMPTY });
      lines.push({ role: 'bot', text: 'AI 会根据你的聊天配置回复这句话。', muted: true });
      break;
    case 'view':
      lines.push({ role: 'system', text: `打开网页：${String(button.url || '').trim() || PREVIEW_EMPTY}` });
      break;
    case 'miniprogram':
      lines.push({
        role: 'system',
        text: `打开小程序：${String(button.appid || '').trim() || PREVIEW_EMPTY}`,
      });
      break;
    case 'event':
      lines.push({
        role: 'system',
        text: `已发送事件 ${String(button.key || '').trim() || PREVIEW_EMPTY}，由事件路由中绑定的处理器处理。`,
      });
      break;
    default:
      return [];
  }
  return lines;
}

/** 追加模拟行并保留最近 N 行。 */
export function pushChatLines(chat, lines, limit = PREVIEW_MAX_LINES) {
  const current = Array.isArray(chat) ? chat : [];
  const added = (Array.isArray(lines) ? lines : []).map((line, offset) => ({
    ...line,
    id: `${Date.now()}-${offset}`,
  }));
  return [...current, ...added].slice(-limit);
}

/**
 * 还原本项目此前发布过的按钮。
 *
 * 微信侧只存 key（lb:r:<id> / lb:a:<id>），正文留在本地配置里；
 * 导入回来后按 id 找回原文案，还原成固定回复 / 交给 AI。
 */
export function restoreLangBotButtons(imported, saved) {
  const known = new Map();
  for (const button of (saved?.buttons || [])) {
    known.set(button.id, button);
    for (const sub of button.sub_buttons || []) known.set(sub.id, sub);
  }
  const restore = (button) => {
    if (button.type === 'group') {
      return { ...button, sub_buttons: (button.sub_buttons || []).map(restore) };
    }
    const match = /^lb:([ra]):(.+)$/.exec(String(button.key || '').trim());
    if (button.type !== 'event' || !match) return button;
    const type = match[1] === 'r' ? 'reply' : 'ai';
    const original = known.get(match[2]);
    if (!original || original.type !== type) return button;
    return { id: original.id, name: button.name, type, text: original.text };
  };
  return { buttons: (imported?.buttons || []).map(restore) };
}

function canonicalWechat(value) {
  if (Array.isArray(value)) return value.map(canonicalWechat);
  if (value && typeof value === 'object') {
    const entries = Object.entries(value)
      // 微信的 menu/get 会在叶子按钮上回空 sub_button 数组。
      .filter(([key, item]) => !(key === 'sub_button' && Array.isArray(item) && !item.length))
      .sort(([a], [b]) => a.localeCompare(b))
      .map(([key, item]) => [key, canonicalWechat(item)]);
    return Object.fromEntries(entries);
  }
  return value;
}

/**
 * 菜单同步状态（对齐 LangBot 的 syncState）。
 *
 * published：保存的菜单与微信当前生效的完全一致；
 * outOfSync：两边都有但内容不同；
 * unpublished：本地有菜单、微信侧没有；
 * unknown：微信侧状态未知（本项目未接微信 API 时一直是这个）。
 */
export function menuSyncState(menu, published) {
  if (!menu?.buttons?.length) return 'unpublished';
  if (!published) return 'unknown';
  const saved = JSON.stringify(canonicalWechat(menu.buttons));
  const live = JSON.stringify(canonicalWechat(published.button || published));
  return saved === live ? 'published' : 'outOfSync';
}

/** 同步状态的中文文案。 */
export const MENU_SYNC_LABELS = {
  published: '已同步',
  outOfSync: '与微信不一致',
  unpublished: '未发布',
  unknown: '同步状态未知',
};
