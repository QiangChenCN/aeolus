import { MessageElement } from '../bot.interface.js';
import { ITEM_TYPE, WeixinRawItem, WeixinRawMessage } from './weixin-client.js';

/**
 * 微信入站消息 → 本项目统一消息模型。
 *
 * 对齐 LangBot 的 OpenClawWeixinEventConverter.target2yiri：
 * 一条微信消息由若干 item 组成（文本/图片/语音/文件/视频），
 * 这里逐个转成消息组件（MessageElement），纯函数便于单测。
 */

/** 解析后的入站消息。 */
export interface WeixinInbound {
  /** 纯文本（所有文本 item 拼接），供策略/路由做文本匹配。 */
  rawText: string;
  /** 消息组件链（富渲染用）。 */
  elements: MessageElement[];
  /** 会话 id：群聊用 group_id，单聊用 from_user_id。 */
  conversationId: string;
  /** 发送者 id。 */
  senderId: string;
  /** 消息 id（用于 ack / 去重）。 */
  msgId: string;
  /** 回复时必须带回的会话令牌（微信侧要求）。 */
  contextToken: string;
  /** '2' 群聊，'1' 单聊。 */
  conversationType: string;
  /** 消息类型（1=用户 2=机器人）。 */
  messageType: number;
}

/** 单个 item → 消息组件。 */
export function elementOfItem(item: WeixinRawItem): MessageElement | null {
  switch (item?.type) {
    case ITEM_TYPE.TEXT: {
      const text = String(item.text_item?.text ?? '');
      return text ? { type: 'Plain', text } : null;
    }
    case ITEM_TYPE.IMAGE: {
      const url = item.image_item?.url;
      return url ? { type: 'Image', url } : null;
    }
    case ITEM_TYPE.VOICE: {
      const el: MessageElement = { type: 'Voice' };
      if (item.voice_item?.playtime) el.length = Number(item.voice_item.playtime);
      if (item.voice_item?.text) el.text = String(item.voice_item.text);
      return el;
    }
    case ITEM_TYPE.FILE: {
      return { type: 'File', name: item.file_item?.file_name || '文件' };
    }
    case ITEM_TYPE.VIDEO: {
      return { type: 'Unknown', text: '[视频]' };
    }
    default:
      return null;
  }
}

/**
 * 解析一条微信入站消息。
 *
 * 只处理用户消息（message_type=1）；机器人自己发的消息直接忽略，
 * 否则会把回复当成新的提问，形成自问自答。
 */
export function parseInbound(msg: WeixinRawMessage): WeixinInbound | null {
  if (!msg) return null;
  if (msg.message_type !== undefined && msg.message_type !== 1) return null;

  const elements: MessageElement[] = [];
  for (const item of msg.item_list || []) {
    const el = elementOfItem(item);
    if (el) elements.push(el);
  }
  if (!elements.length) return null;

  const rawText = elements
    .filter((e) => e.type === 'Plain')
    .map((e) => e.text ?? '')
    .join('');

  const fromUserId = String(msg.from_user_id ?? '');
  const groupId = msg.group_id ? String(msg.group_id) : '';
  const isGroup = !!groupId;

  return {
    rawText,
    elements,
    conversationId: isGroup ? groupId : fromUserId,
    senderId: fromUserId,
    msgId: String(msg.message_id ?? msg.client_id ?? msg.seq ?? ''),
    contextToken: String(msg.context_token ?? ''),
    conversationType: isGroup ? '2' : '1',
    messageType: Number(msg.message_type ?? 1),
  };
}
