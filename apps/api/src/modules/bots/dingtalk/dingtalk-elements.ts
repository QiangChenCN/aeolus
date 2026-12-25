import { MessageElement } from '../bot.interface.js';

/** 钉钉机器人回调下行的字段（入站消息与组件链还原所需）。 */
export interface RobotMessageShape {
  msgId?: string;
  conversationId?: string;
  conversationType?: string;
  senderId?: string;
  senderCorpId?: string;
  senderNick?: string;
  senderStaffId?: string;
  sessionWebhook?: string;
  robotCode?: string;
  msgtype?: string;
  text?: { content?: string };
  /** 图片消息的图片下载地址。 */
  pictureDownloadUrl?: string;
  /** 相册消息（photo）的大图地址。 */
  photoURL?: string;
  /** 文件消息。 */
  file?: { downloadUrl?: string; fileName?: string; fileSize?: number };
  /** 语音消息。 */
  audio?: { downloadUrl?: string; duration?: number };
  /** 富文本消息。 */
  richText?: { richText?: string; text?: string; emoji?: string };
  /** @ 消息里被 @ 的人。 */
  atUsers?: Array<{ dingtalkId?: string; staffId?: string }>;
  markdown?: { title?: string; text?: string };
}

/**
 * 把钉钉回调负载还原成消息组件链（对齐 LangBot 的 MessageChain）。
 *
 * 各 msgtype 的载荷形态：
 *   text  → Plain
 *   image → Image（pictureDownloadUrl）
 *   photo → Image（photoURL）
 *   file  → File（downloadUrl + fileName）
 *   audio → Voice（downloadUrl + duration）
 *   at    → At（atUsers）+ Plain（剩余文本）
 *   richText → Plain
 *
 * 组件链与 rawText 并存：rawText 供策略/路由做文本匹配，组件链供会话监控
 * 还原原始消息形态（这正是之前「日志只有一段拍平的文本」的根因）。
 */
export function buildDingtalkElements(data: RobotMessageShape): MessageElement[] {
  const elements: MessageElement[] = [];
  const type = data.msgtype || 'text';

  if (type === 'at') {
    for (const u of data.atUsers || []) {
      const target = u.dingtalkId || u.staffId || '';
      if (!target) continue;
      elements.push({ type: 'At', target, display: '' });
    }
    const rest = String(data.text?.content || '').trim();
    if (rest) elements.push({ type: 'Plain', text: rest });
    return elements;
  }

  if (type === 'image' || type === 'photo') {
    const url = type === 'image' ? data.pictureDownloadUrl : data.photoURL;
    if (url) elements.push({ type: 'Image', url });
    return elements;
  }

  if (type === 'file') {
    const url = data.file?.downloadUrl;
    if (url) {
      elements.push({
        type: 'File',
        url,
        name: data.file?.fileName || '文件',
      });
    }
    return elements;
  }

  if (type === 'audio') {
    const url = data.audio?.downloadUrl;
    if (url) {
      elements.push({
        type: 'Voice',
        url,
        length: Number(data.audio?.duration || 0),
      });
    }
    return elements;
  }

  const text =
    type === 'richText'
      ? String(data.richText?.text || data.richText?.richText || '')
      : type === 'markdown'
        ? String(data.markdown?.text || '')
        : String(data.text?.content || '');
  if (text) elements.push({ type: 'Plain', text });
  return elements;
}
