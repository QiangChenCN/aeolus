/**
 * 微信公众号自定义菜单（对齐 LangBot 的 platform/adapters/officialaccount/menu.py）。
 *
 * 菜单存在 bot 的 adapter_config.custom_menu 里，结构与 LangBot 一致：
 *   { buttons: [{ id, name, type, url?, appid?, pagepath?, text?, key?, sub_buttons? }] }
 *
 * 按钮类型：group（子菜单）/ view（跳转链接）/ miniprogram（小程序）/
 * reply（固定回复）/ ai（交给 AI 回答）/ event（自定义事件 key）。
 * reply 与 ai 发布到微信时都是 click 按钮，key 写成 lb:r:<id> / lb:a:<id>，
 * 这样微信侧不需要存正文（正文始终留在本项目的菜单配置里）。
 *
 * 这里的校验规则与 LangBot 的前端模型（wxoa-menu-model.ts）逐条对齐：
 * 同一份限制、同一套错误码，前后端不会各判各的。
 */

/** 菜单在 adapter_config 里的键（LangBot 的 CONFIG_KEY）。 */
export const MENU_CONFIG_KEY = 'custom_menu';

/** 微信菜单 key 前缀（LangBot 的 RESERVED_KEY_PREFIX）。 */
export const RESERVED_KEY_PREFIX = 'lb:';
/** 固定回复按钮的 key 前缀。 */
export const REPLY_KEY_PREFIX = 'lb:r:';
/** AI 按钮的 key 前缀。 */
export const AI_KEY_PREFIX = 'lb:a:';

/** 微信限制（与 LangBot 一致）。 */
export const MAX_TOP_BUTTONS = 3;
export const MAX_SUB_BUTTONS = 5;
export const MAX_TOP_NAME_BYTES = 16;
export const MAX_SUB_NAME_BYTES = 60;
export const MAX_KEY_BYTES = 128;
export const MAX_URL_BYTES = 1024;
export const MAX_TEXT_CHARS = 2000;

/** 按钮类型（LangBot 的 MenuButtonType，含仅用于占位的 unsupported）。 */
export type MenuButtonType =
  | 'group'
  | 'view'
  | 'miniprogram'
  | 'reply'
  | 'ai'
  | 'event'
  /** 公众平台里存在、但本项目没有对应实现的类型（news / images / voice / video）。 */
  | 'unsupported';

export interface MenuButton {
  id: string;
  name: string;
  type: MenuButtonType;
  url?: string;
  appid?: string;
  pagepath?: string;
  text?: string;
  key?: string;
  /** 导入时保留的微信原始类型（unsupported 按钮用）。 */
  original_type?: string;
  sub_buttons?: MenuButton[];
}

export interface CustomMenu {
  buttons: MenuButton[];
}

/** 校验错误码（与 LangBot 前端的 ButtonError 一致，便于共用文案）。 */
export type MenuButtonError =
  | 'nameRequired'
  | 'nameTooLong'
  | 'urlInvalid'
  | 'urlTooLong'
  | 'appidRequired'
  | 'pagepathRequired'
  | 'textRequired'
  | 'textTooLong'
  | 'keyRequired'
  | 'keyReserved'
  | 'keyTooLong'
  | 'groupEmpty'
  | 'unsupported';

function isPlainObject(v: unknown): v is Record<string, unknown> {
  return !!v && typeof v === 'object' && !Array.isArray(v);
}

/** UTF-8 字节长度（微信按字节限制文案长度）。 */
export function byteLength(value: string): number {
  return Buffer.byteLength(String(value || ''), 'utf8');
}

const ID_PATTERN = /^[A-Za-z0-9_-]{1,32}$/;

function text(v: unknown): string {
  return typeof v === 'string' ? v.trim() : '';
}

function isHttpUrl(value: string): boolean {
  return /^https?:\/\//i.test(value.trim());
}

/** 单个按钮的校验（level 决定名字长度上限）。 */
export function validateButton(button: MenuButton, level: 'top' | 'sub'): MenuButtonError[] {
  const errors: MenuButtonError[] = [];
  const name = text(button.name);
  if (!name) errors.push('nameRequired');
  else if (byteLength(name) > (level === 'top' ? MAX_TOP_NAME_BYTES : MAX_SUB_NAME_BYTES)) {
    errors.push('nameTooLong');
  }

  const url = text(button.url);
  switch (button.type) {
    case 'group':
      if (!button.sub_buttons?.length) errors.push('groupEmpty');
      break;
    case 'view':
    case 'miniprogram':
      if (button.type === 'miniprogram') {
        if (!text(button.appid)) errors.push('appidRequired');
        if (!text(button.pagepath)) errors.push('pagepathRequired');
      }
      if (!isHttpUrl(url)) errors.push('urlInvalid');
      else if (byteLength(url) > MAX_URL_BYTES) errors.push('urlTooLong');
      break;
    case 'reply':
    case 'ai': {
      const body = text(button.text);
      if (!body) errors.push('textRequired');
      else if (body.length > MAX_TEXT_CHARS) errors.push('textTooLong');
      break;
    }
    case 'event': {
      const key = text(button.key);
      if (!key) errors.push('keyRequired');
      else if (key.startsWith(RESERVED_KEY_PREFIX)) errors.push('keyReserved');
      else if (byteLength(key) > MAX_KEY_BYTES) errors.push('keyTooLong');
      break;
    }
    default:
      errors.push('unsupported');
  }
  return errors;
}

/** 整份菜单的校验结果：按钮 id → 错误码列表。 */
export function validateCustomMenu(menu: CustomMenu): Record<string, MenuButtonError[]> {
  const result: Record<string, MenuButtonError[]> = {};
  for (const button of menu.buttons) {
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

/**
 * 归一化存下来的菜单：只保留结构合法的按钮，字段超长截断。
 *
 * 非法值不丢整份菜单（LangBot 也是在发布时才报错），
 * 但结构垃圾（不是对象的按钮、超量按钮）直接丢弃，避免运行期读到脏数据。
 */
export function normalizeCustomMenu(raw: unknown): CustomMenu {
  if (!isPlainObject(raw)) return { buttons: [] };
  const list = Array.isArray(raw.buttons) ? raw.buttons : [];
  const buttons: MenuButton[] = [];
  // 数量上限是微信的发布约束，不在存储层截断（与 LangBot 一致：
  // 存多少都能存，发布时才按 menu/create 的限制校验）。
  for (const item of list) {
    const button = normalizeButton(item, 'top');
    if (button) buttons.push(button);
  }
  return { buttons };
}

function normalizeButton(raw: unknown, level: 'top' | 'sub'): MenuButton | null {
  if (!isPlainObject(raw)) return null;
  const type = raw.type as MenuButtonType;
  const known: MenuButtonType[] = ['group', 'view', 'miniprogram', 'reply', 'ai', 'event', 'unsupported'];
  const button: MenuButton = {
    id: text(raw.id).slice(0, 32) || `btn-${Math.random().toString(16).slice(2, 10)}`,
    name: text(raw.name).slice(0, 120),
    type: known.includes(type) ? type : 'reply',
  };
  if (button.type === 'unsupported') {
    // 导入占位：保留微信原始类型，编辑时要换成受支持的类型才能发布。
    button.original_type = text(raw.original_type).slice(0, 64);
  }
  if (button.type === 'view' || button.type === 'miniprogram') {
    button.url = text(raw.url).slice(0, MAX_URL_BYTES);
  }
  if (button.type === 'miniprogram') {
    button.appid = text(raw.appid).slice(0, 128);
    button.pagepath = text(raw.pagepath).slice(0, 256);
  }
  if (button.type === 'reply' || button.type === 'ai') {
    button.text = text(raw.text).slice(0, MAX_TEXT_CHARS);
  }
  if (button.type === 'event') {
    button.key = text(raw.key).slice(0, MAX_KEY_BYTES);
  }
  if (button.type === 'group') {
    const subs = Array.isArray(raw.sub_buttons) ? raw.sub_buttons : [];
    const sub_buttons: MenuButton[] = [];
    for (const sub of subs) {
      const b = normalizeButton(sub, 'sub');
      if (b) sub_buttons.push(b);
    }
    button.sub_buttons = sub_buttons;
  }
  // 固定回复 / AI 按钮发布到微信时用 id 拼 key，id 必须符合微信的 key 规则。
  if ((button.type === 'reply' || button.type === 'ai') && !ID_PATTERN.test(button.id)) {
    return null;
  }
  return button;
}

/** 生成按钮 id（LangBot 的 newButtonId：8 位十六进制）。 */
export function defaultButtonId(): string {
  return Math.random().toString(16).slice(2, 10).padEnd(8, '0');
}

/**
 * 从微信「自定义菜单」接口响应转换成本项目的菜单模型
 * （对齐 LangBot 的 from_selfmenu）。
 *
 * 公众平台控制台里做的按钮（news / images / voice / video 等）本项目没有对应实现，
 * 保留成 unsupported 占位并给出提示——编辑时换成受支持的类型才能发布。
 */
export function menuFromSelfmenu(
  info: unknown,
  newId: () => string = defaultButtonId,
): { menu: CustomMenu; warnings: string[] } {
  const warnings: string[] = [];
  const root = isPlainObject(info) ? (info as Record<string, unknown>) : {};
  const selfmenu = isPlainObject(root.selfmenu_info)
    ? (root.selfmenu_info as Record<string, unknown>)
    : {};

  const convert = (button: Record<string, unknown>, path: string): MenuButton => {
    const name = text(button.name);
    const buttonType = button.type;
    const converted = { id: newId(), name, type: 'reply' } as MenuButton;
    if (buttonType === 'view') {
      converted.type = 'view';
      converted.url = text(button.url);
    } else if (buttonType === 'text') {
      converted.type = 'reply';
      converted.text = text(button.value);
    } else if (buttonType === 'click') {
      const key = text(button.key);
      converted.type = 'event';
      converted.key = key;
      if (key.startsWith(RESERVED_KEY_PREFIX)) {
        // 之前由本项目发布过：正文只存在本地配置里，微信侧没有。
        warnings.push(`${path}: 本项目按钮 key ${key} 的正文需要重新填写`);
      }
    } else if (buttonType === 'miniprogram') {
      converted.type = 'miniprogram';
      converted.appid = text(button.appid);
      converted.pagepath = text(button.pagepath);
      converted.url = text(button.url);
    } else {
      converted.type = 'unsupported';
      converted.original_type = String(buttonType ?? '');
      warnings.push(`${path}: 按钮类型 ${String(buttonType ?? '')} 不受支持`);
    }
    return converted;
  };

  const buttons: MenuButton[] = [];
  const list = Array.isArray(selfmenu.button) ? selfmenu.button : [];
  list.forEach((item, index) => {
    if (!isPlainObject(item)) return;
    const path = `buttons[${index}]`;
    const sub = item.sub_button;
    const subList = isPlainObject(sub) ? sub.list : sub;
    if (Array.isArray(subList) && subList.length) {
      buttons.push({
        id: newId(),
        name: text(item.name),
        type: 'group',
        sub_buttons: subList
          .map((subItem, subIndex) => (
            isPlainObject(subItem) ? convert(subItem, `${path}.sub_buttons[${subIndex}]`) : null
          ))
          .filter((subItem): subItem is MenuButton => subItem !== null),
      });
    } else {
      buttons.push(convert(item, path));
    }
  });
  return { menu: { buttons }, warnings };
}

/** 生成微信 menu/create 请求体（LangBot 的 to_wechat）。 */
export function toWechatMenuBody(menu: CustomMenu): { button: Array<Record<string, unknown>> } {
  const action = (button: MenuButton): Record<string, unknown> => {
    const name = text(button.name);
    switch (button.type) {
      case 'view':
        return { type: 'view', name, url: text(button.url) };
      case 'miniprogram':
        return {
          type: 'miniprogram',
          name,
          url: text(button.url),
          appid: text(button.appid),
          pagepath: text(button.pagepath),
        };
      case 'reply':
        return { type: 'click', name, key: `${REPLY_KEY_PREFIX}${button.id}` };
      case 'ai':
        return { type: 'click', name, key: `${AI_KEY_PREFIX}${button.id}` };
      default:
        return { type: 'click', name, key: text(button.key) };
    }
  };
  return {
    button: menu.buttons.map((button) => (
      button.type === 'group'
        ? {
          name: text(button.name),
          sub_button: (button.sub_buttons || []).map(action),
        }
        : action(button)
    )),
  };
}

/** 菜单是否可以发布：无错误码即可以（与 LangBot 的发布前置校验一致）。 */
export function menuPublishable(menu: CustomMenu): boolean {
  if (!menu.buttons.length) return false;
  if (menu.buttons.length > MAX_TOP_BUTTONS) return false;
  // 子菜单数量也按微信限制校验（LangBot 的 to_wechat 同样在发布时拦截）。
  if (menu.buttons.some((b) => (b.sub_buttons?.length || 0) > MAX_SUB_BUTTONS)) return false;
  return Object.keys(validateCustomMenu(menu)).length === 0;
}
