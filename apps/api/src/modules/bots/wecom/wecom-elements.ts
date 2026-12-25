import { MessageElement } from '../bot.interface.js';

/**
 * 企微智能机器人（WS 长连接）入站消息 → 消息组件链。
 *
 * 口径对齐 LangBot 的 `WecomBotMessageConverter.target2yiri`
 * （.langbot-reference/src/langbot/pkg/platform/adapters/wecombot/message_converter.py）：
 *   Source → (群聊时) At → Plain → 图片 → 文件 → 语音 → 视频 → 引用 → （都没有则 Unknown）
 *
 * 与 LangBot 的差别：
 *  - LangBot 把媒体下载解密后转成 base64 data URI 内联进组件链；
 *    本项目只带原始 url + aeskey，下载与落库交给 BotMediaService
 *    （落对象存储存对象键，避免大消息把会话表撑爆）。
 */

/** 构建组件链时的选项。 */
export interface WecomElementsOptions {
  /** 机器人在企微里的显示名（群聊里 @ 机器人的文本要从正文里剥掉）。 */
  botName?: string;
}

/** 企微正文里 @机器人的前缀（对齐 LangBot 的 _bot_mention_pattern）。 */
const MENTION_PATTERN = /(?<!\S)@([^\s@]+)(?=\s|$)/;

/** 正则元字符转义（机器人显示名里可能有特殊字符）。 */
function escapeRegExp(text: string): string {
  return text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

/**
 * 剥掉正文里的 @机器人（对齐 LangBot 的 _strip_bot_mention）。
 *
 * 规则与上游一致：@ 必须是词首（前为空白或开头），且 @ 后面紧跟机器人名，
 * 名字后面必须是空白或结尾。正文中间的 @ 保留（可能是 @ 其他人）。
 */
export function stripBotMention(content: string, botName?: string): string {
  const text = String(content ?? '');
  const name = String(botName ?? '').trim();
  if (!name) return text.trim();
  try {
    const pattern = new RegExp(`(?<!\\S)@${escapeRegExp(name)}(?=\\s|$)`, 'g');
    return text.replace(pattern, '').trim();
  } catch {
    return text.trim();
  }
}

/** 取对象里的字符串字段。 */
function str(obj: unknown, key: string): string {
  if (!obj || typeof obj !== 'object') return '';
  const v = (obj as Record<string, unknown>)[key];
  return typeof v === 'string' ? v : v === undefined || v === null ? '' : String(v);
}

/** 取对象里的子对象。 */
function obj(value: unknown): Record<string, unknown> {
  return value && typeof value === 'object' ? (value as Record<string, unknown>) : {};
}

/** 媒体项 → 组件（图片/文件/语音共用一套 url + aeskey 结构）。 */
function mediaElement(
  type: 'Image' | 'File' | 'Voice',
  raw: unknown,
  name?: string,
): MessageElement | null {
  const media = obj(raw);
  const url = str(media, 'url');
  if (!url) return null;
  const el: MessageElement = { type, url };
  const aesKey = str(media, 'aeskey');
  if (aesKey) el.aesKey = aesKey;
  if (type === 'File') el.name = name || str(media, 'filename') || str(media, 'name');
  return el;
}

/** 引用消息 → origin 组件链（对齐 LangBot 的 _append_quote）。 */
function quoteOrigin(quote: Record<string, unknown>): MessageElement[] {
  const origin: MessageElement[] = [];
  const quoteType = str(quote, 'msgtype');
  if (quoteType === 'text' || !quoteType) {
    const content = str(obj(quote.text), 'content');
    if (content) origin.push({ type: 'Plain', text: content });
    return origin;
  }
  const image = mediaElement('Image', quote.image);
  if (image) origin.push(image);
  const file = mediaElement('File', quote.file, str(obj(quote.file), 'filename'));
  if (file) origin.push(file);
  const voice = mediaElement('Voice', quote.voice);
  if (voice) origin.push(voice);
  return origin;
}

/**
 * 构建入站组件链。
 *
 * @param body 企微 WS 帧的 body（平台原始负载）
 * @param options 机器人显示名等上下文
 */
export function buildWecomElements(
  body: Record<string, unknown>,
  options: WecomElementsOptions = {},
): MessageElement[] {
  const elements: MessageElement[] = [];
  const msgId = str(body, 'msgid');
  const msgType = str(body, 'msgtype');
  const chatType = str(body, 'chattype');
  const botId = str(body, 'aibotid');

  // Source 放最前（LangBot 同样如此）；前端按不可见组件过滤掉。
  const source: MessageElement = { type: 'Source', id: msgId };
  const createTime = Number(body.create_time);
  if (Number.isFinite(createTime) && createTime > 0) source.timestamp = createTime;
  elements.push(source);

  // 群聊里 @了机器人（对齐 LangBot：群聊恒带 At，目标是 ai_bot_id）。
  if (chatType === 'group' && botId) {
    elements.push({ type: 'At', target: botId, display: options.botName || '' });
  }

  switch (msgType) {
    case 'text':
    case 'markdown': {
      const content = stripBotMention(
        str(obj(body.text), 'content') || str(obj(body.markdown), 'content'),
        options.botName,
      );
      if (content) elements.push({ type: 'Plain', text: content });
      break;
    }
    case 'image': {
      const image = mediaElement('Image', body.image);
      if (image) elements.push(image);
      break;
    }
    case 'mixed': {
      // 图文混排：一串 text / image 子项。
      const items = Array.isArray(obj(body.mixed).msg_item)
        ? (obj(body.mixed).msg_item as unknown[])
        : [];
      for (const item of items) {
        const it = obj(item);
        const itemType = str(it, 'msgtype');
        if (itemType === 'image') {
          const image = mediaElement('Image', it.image);
          if (image) elements.push(image);
        } else {
          const content = str(obj(it.text), 'content');
          if (content) elements.push({ type: 'Plain', text: content });
        }
      }
      break;
    }
    case 'file': {
      const file = mediaElement('File', body.file);
      if (file) elements.push(file);
      break;
    }
    case 'voice': {
      const voice = mediaElement('Voice', body.voice);
      if (voice) elements.push(voice);
      break;
    }
    case 'video': {
      // LangBot 把视频映射成 File（带文件名）。
      const video = mediaElement('File', body.video, 'video');
      if (video) elements.push(video);
      break;
    }
    default:
      break;
  }

  // 引用（对齐 LangBot 的 _append_quote：有 origin 才追加 Quote 组件）。
  const quote = obj(body.quote);
  if (Object.keys(quote).length) {
    const origin = quoteOrigin(quote);
    if (origin.length) elements.push({ type: 'Quote', origin });
  }

  // 除 Source / At 外没有任何可见组件 → Unknown（对齐 LangBot 的兜底文案）。
  const visible = elements.filter((e) => e.type !== 'Source' && e.type !== 'At');
  if (!visible.length) {
    elements.push({ type: 'Unknown', text: `[unsupported wecombot msgtype: ${msgType || 'unknown'}]` });
  }
  return elements;
}
