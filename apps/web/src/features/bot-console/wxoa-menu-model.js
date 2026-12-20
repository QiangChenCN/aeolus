/**
 * 微信公众号自定义菜单模型（对齐 LangBot 的 bot-menu/wxoa-menu-model.ts）。
 *
 * 与后端 apps/api/src/modules/bots/bot-wxoa-menu.ts 同源：
 * 限制、错误码、微信请求体三处逐条一致，界面提示与服务端判定不会打架。
 */

/** 按钮类型（与 LangBot 的 MenuButtonType 一致）。 */
export const MENU_BUTTON_TYPES = ['view', 'miniprogram', 'reply', 'ai', 'event', 'group'];

/** 按钮类型的中文名（LangBot 的 wxoaMenu i18n）。 */
export const MENU_TYPE_LABELS = {
  view: '跳转链接',
  miniprogram: '小程序',
  reply: '固定回复',
  ai: '交给 AI 回答',
  event: '自定义事件',
  group: '子菜单',
};

/** 导入自公众平台、本项目没有实现的类型（news / images / voice / video）。 */
export const UNSUPPORTED_TYPE_LABEL = '暂不支持（来自公众号）';

/**
 * 某个按钮可选的类型。
 *
 * 与 LangBot 一致：unsupported 只在按钮本身就是 unsupported 时出现在下拉里，
 * 用户得主动把它换成受支持的类型才能发布。
 */
export function availableButtonTypes(button) {
  const keys = Object.keys(MENU_TYPE_LABELS);
  if (button?.type === 'unsupported') keys.push('unsupported');
  return keys;
}

/** 类型的中文名（含 unsupported）。 */
export function menuTypeLabel(key) {
  return MENU_TYPE_LABELS[key] || (key === 'unsupported' ? UNSUPPORTED_TYPE_LABEL : key);
}

/** 微信限制（与 LangBot 一致）。 */
export const MAX_TOP_BUTTONS = 3;
export const MAX_SUB_BUTTONS = 5;
export const MAX_TOP_NAME_BYTES = 16;
export const MAX_SUB_NAME_BYTES = 60;
export const MAX_KEY_BYTES = 128;
export const MAX_URL_BYTES = 1024;
export const MAX_TEXT_CHARS = 2000;

/** 校验错误码 → 中文提示（对应 LangBot 的 wxoaMenu.errors.*）。 */
export const MENU_ERROR_LABELS = {
  nameRequired: '缺少按钮名称',
  nameTooLong: '名称超长',
  urlInvalid: '链接必须以 http:// 或 https:// 开头',
  urlTooLong: '链接超长',
  appidRequired: '小程序缺少 AppID',
  pagepathRequired: '小程序缺少页面路径',
  textRequired: '缺少内容',
  textTooLong: '内容超长',
  keyRequired: '缺少事件 key',
  keyReserved: '事件 key 不能以 lb: 开头',
  keyTooLong: '事件 key 超长',
  groupEmpty: '子菜单里还没有按钮',
  unsupported: '不支持的按钮类型',
};

/**
 * 微信 errcode → 中文提示（对齐 LangBot WECHAT_ERROR_HINTS + wxoaMenu.wechatErrors）。
 * 本项目没有 i18n，这里直接落地 zh-Hans.ts 的逐字文案。
 */
export const WECHAT_ERROR_HINTS = {
  40001: 'AppID 或 AppSecret 不正确，请检查机器人配置。',
  40013: 'AppID 或 AppSecret 不正确，请检查机器人配置。',
  40125: 'AppID 或 AppSecret 不正确，请检查机器人配置。',
  40164: 'LangBot 服务器的出网 IP 不在公众号的 IP 白名单中。请在「配置」页复制「IP 白名单」中的地址，添加到微信开发者平台的 API IP 白名单。',
  48001: '该公众号没有自定义菜单接口权限。未认证的订阅号通常没有此权限，服务号或已认证的订阅号可以使用。',
  40054: '网址无效，请检查按钮中的网址。',
  40055: '网址无效，请检查按钮中的网址。',
  40016: '按钮数量不符合微信限制。',
  40017: '按钮数量不符合微信限制。',
  40018: '按钮名称太长。',
  40019: '事件 Key 不符合微信限制。',
  85005: '小程序未与该公众号关联，请先在公众平台关联小程序。',
  46003: '公众号当前没有通过接口发布的菜单。',
};

/**
 * 对齐 LangBot WxoaMenuEditor.describeError：
 * 命中码给中文提示 + errcode，未命中回退 errmsg（纯文本错误原样返回）。
 */
export function describeWechatError(errcode, errmsg) {
  const hasCode = errcode !== null && errcode !== undefined && errcode !== '';
  const code = hasCode ? Number(errcode) : NaN;
  if (Number.isFinite(code) && WECHAT_ERROR_HINTS[code]) {
    return `${WECHAT_ERROR_HINTS[code]} (errcode ${code})`;
  }
  const message = String(errmsg ?? '').trim();
  if (message) return message;
  return hasCode ? `微信返回错误 ${errcode}` : '';
}

/** UTF-8 字节长度（微信按字节限制）。 */
export function byteLength(value) {
  return new TextEncoder().encode(String(value || '')).length;
}

/** 生成按钮 id（LangBot 的 newButtonId）。 */
export function newButtonId() {
  return Math.random().toString(16).slice(2, 10).padEnd(8, '0');
}

/** 归一化存下来的菜单。 */
export function normalizeMenu(value) {
  if (!value || typeof value !== 'object') return { buttons: [] };
  const buttons = Array.isArray(value.buttons) ? value.buttons : [];
  return { buttons: buttons.filter((b) => b && typeof b === 'object') };
}

/** 新建一个按钮（默认固定回复）。 */
export function createButton(name) {
  return { id: newButtonId(), name, type: 'reply', text: '' };
}

function isHttpUrl(value) {
  return /^https?:\/\//i.test(String(value || '').trim());
}

/** 单个按钮的校验（level 决定名称长度上限）。 */
export function validateButton(button, level) {
  const errors = [];
  const name = String(button?.name || '').trim();
  if (!name) errors.push('nameRequired');
  else if (byteLength(name) > (level === 'top' ? MAX_TOP_NAME_BYTES : MAX_SUB_NAME_BYTES)) {
    errors.push('nameTooLong');
  }

  const url = String(button?.url || '').trim();
  switch (button?.type) {
    case 'group':
      if (!button.sub_buttons?.length) errors.push('groupEmpty');
      break;
    case 'view':
    case 'miniprogram':
      if (button.type === 'miniprogram') {
        if (!String(button.appid || '').trim()) errors.push('appidRequired');
        if (!String(button.pagepath || '').trim()) errors.push('pagepathRequired');
      }
      if (!isHttpUrl(url)) errors.push('urlInvalid');
      else if (byteLength(url) > MAX_URL_BYTES) errors.push('urlTooLong');
      break;
    case 'reply':
    case 'ai': {
      const body = String(button.text || '').trim();
      if (!body) errors.push('textRequired');
      else if (body.length > MAX_TEXT_CHARS) errors.push('textTooLong');
      break;
    }
    case 'event': {
      const key = String(button.key || '').trim();
      if (!key) errors.push('keyRequired');
      else if (key.startsWith('lb:')) errors.push('keyReserved');
      else if (byteLength(key) > MAX_KEY_BYTES) errors.push('keyTooLong');
      break;
    }
    default:
      errors.push('unsupported');
  }
  return errors;
}

/** 整份菜单的校验结果：按钮 id → 错误码列表。 */
export function validateMenu(menu) {
  const result = {};
  for (const button of normalizeMenu(menu).buttons) {
    const errors = validateButton(button, 'top');
    if (errors.length) result[button.id] = errors;
    if (button.type === 'group') {
      for (const sub of button.sub_buttons || []) {
        const subErrors = validateButton(sub, 'sub');
        if (subErrors.length) result[sub.id] = subErrors;
      }
    }
  }
  return result;
}

/** 生成微信 menu/create 请求体（LangBot 的 toWechatBody）。 */
export function toWechatBody(menu) {
  const action = (button) => {
    const name = String(button.name || '').trim();
    switch (button.type) {
      case 'view':
        return { type: 'view', name, url: String(button.url || '').trim() };
      case 'miniprogram':
        return {
          type: 'miniprogram',
          name,
          url: String(button.url || '').trim(),
          appid: String(button.appid || '').trim(),
          pagepath: String(button.pagepath || '').trim(),
        };
      case 'reply':
        return { type: 'click', name, key: `lb:r:${button.id}` };
      case 'ai':
        return { type: 'click', name, key: `lb:a:${button.id}` };
      default:
        return { type: 'click', name, key: String(button.key || '').trim() };
    }
  };
  return {
    button: normalizeMenu(menu).buttons.map((button) => (
      button.type === 'group'
        ? { name: String(button.name || '').trim(), sub_button: (button.sub_buttons || []).map(action) }
        : action(button)
    )),
  };
}
