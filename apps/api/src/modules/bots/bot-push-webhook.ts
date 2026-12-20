/**
 * 会话推送 webhook（对齐 LangBot 的 session_push_webhooks + PushIngress）。
 *
 * 语义：外部系统往一个带 token 的公开地址 POST 一条消息，机器人把它投递到
 * 指定的人或群里。LangBot 的实现要点：
 *  - token 是 32 位 URL-safe 随机串，出现在路径里；
 *  - 可选 secret：请求体里带 timestamp + sign（飞书式 HMAC-SHA256 签名）；
 *  - 关键词过滤：配置了 keywords 就必须命中其一；
 *  - 限流：60 秒内最多 100 次，且最近 1 秒内不超过 5 次；
 *  - 请求体 ≤ 1 MiB，必须是 JSON 对象。
 *
 * 与上游的差别：本项目没有「主动向会话发消息」的通道（网关只处理入站消息），
 * 所以投递环节把推送内容当作一条入站消息交给机器人处理，由处理器回复。
 */
import { createHmac, randomBytes, timingSafeEqual } from 'crypto';

/** 推送目标类型：个人或群组。 */
export type PushTargetType = 'person' | 'group';

/** 一个推送 webhook（对齐 LangBot 的 session_push_webhooks 行）。 */
export interface SessionPushWebhook {
  uuid: string;
  name: string;
  target_type: PushTargetType;
  target_id: string;
  /** 关联会话（可空；为空时用 target_type_target_id 兜底）。 */
  session_id?: string;
  /** 入站地址里的 token（32 位 URL-safe）。 */
  token: string;
  /** 签名密钥；为空表示不校验签名。 */
  secret?: string;
  /** 关键词过滤；为空表示不过滤。 */
  keywords: string[];
  enabled: boolean;
  last_used_at?: string;
  last_error?: string;
  created_at: string;
  updated_at: string;
}

/** 推送相关的错误码（与 LangBot 的 PushError code 对齐）。 */
export const PUSH_ERROR_CODES = {
  /** 请求体不合法 / 消息类型不支持。 */
  INVALID_BODY: 9499,
  /** 机器人已停用。 */
  BOT_DISABLED: 11105,
  /** 触发限流。 */
  RATE_LIMITED: 11232,
  /** token 无效或已停用。 */
  INVALID_TOKEN: 19001,
  /** 签名无效或时间戳过期。 */
  INVALID_SIGNATURE: 19021,
  /** 关键词没命中。 */
  KEYWORD_NOT_FOUND: 19024,
} as const;

/** 带错误码的推送异常（对齐 LangBot 的 PushError）。 */
export class PushError extends Error {
  constructor(readonly code: number, message: string) {
    super(message);
    this.name = 'PushError';
  }
}

/** 生成 32 位 URL-safe token（LangBot 的 secrets.token_urlsafe(24)）。 */
export function newToken(): string {
  return randomBytes(24).toString('base64url');
}

/** 生成签名密钥（同上，24 字节 → 32 字符）。 */
export function newSecret(): string {
  return randomBytes(24).toString('base64url');
}

/** token 的合法格式（对齐 LangBot 的 [A-Za-z0-9_-]{32}）。 */
export const TOKEN_PATTERN = /^[A-Za-z0-9_-]{32}$/;

function safeEqual(a: string, b: string): boolean {
  const bufA = Buffer.from(a, 'utf8');
  const bufB = Buffer.from(b, 'utf8');
  if (bufA.length !== bufB.length) return false;
  return timingSafeEqual(bufA, bufB);
}

/**
 * 校验请求签名（对齐 LangBot 的 check_signature）。
 *
 * 签名规则：key = `${timestamp}\n${secret}`，消息为空串，HMAC-SHA256 后 base64；
 * timestamp 必须是 12 位以内的数字，且与当前时间相差不超过 3600 秒。
 */
export function checkSignature(body: Record<string, unknown>, secret: string): void {
  const timestamp = String(body?.timestamp ?? '');
  const sign = body?.sign;
  if (/^[0-9]{1,12}$/.test(timestamp)) {
    const now = Math.floor(Date.now() / 1000);
    if (Math.abs(now - Number(timestamp)) <= 3600) {
      const digest = createHmac('sha256', `${timestamp}\n${secret}`).update('').digest();
      const expected = digest.toString('base64');
      if (typeof sign === 'string' && safeEqual(expected, sign)) return;
    }
  }
  throw new PushError(PUSH_ERROR_CODES.INVALID_SIGNATURE, 'Invalid signature or expired timestamp');
}

/** 推送消息里的一段内容。 */
export interface PushMessagePart {
  /** plain = 普通文本；at_all = @所有人。 */
  type: 'plain' | 'at_all';
  text?: string;
}

/** 解析后的推送消息。 */
export interface PushMessage {
  parts: PushMessagePart[];
  /** 供关键词过滤用的纯文本（@所有人 记作 @all）。 */
  text: string;
}

function textOf(value: unknown): string {
  return typeof value === 'string' ? value : '';
}

/** 从飞书卡片节点里抽纯文本（对齐 LangBot 的 _card_text）。 */
function cardText(node: unknown): string {
  if (Array.isArray(node)) return node.map(cardText).filter(Boolean).join('\n');
  if (!node || typeof node !== 'object') return '';
  const obj = node as Record<string, unknown>;
  const tag = obj.tag;
  if (tag === 'plain_text' || tag === 'lark_md' || tag === 'markdown') {
    return textOf(obj.content);
  }
  if (tag === 'button') {
    const label = cardText(obj.text);
    const url = textOf(obj.url) || textOf((obj.multi_url as Record<string, unknown> | undefined)?.url);
    return url ? `${label}: ${url}` : label;
  }
  return ['text', 'fields', 'elements', 'columns', 'actions']
    .map((key) => cardText(obj[key]))
    .filter(Boolean)
    .join('\n');
}

/** 从富文本 post 里抽纯文本（对齐 LangBot 的 _post_text 的简化版）。 */
function postText(post: unknown): string {
  if (!post || typeof post !== 'object') return '';
  const obj = post as Record<string, unknown>;
  const language = (obj.zh_cn || obj.en_us || Object.values(obj)[0] || {}) as Record<string, unknown>;
  const title = textOf(language.title);
  const content = Array.isArray(language.content) ? language.content : [];
  const lines = content.map((line) => {
    if (!Array.isArray(line)) return '';
    return line
      .map((item) => {
        if (!item || typeof item !== 'object') return '';
        const it = item as Record<string, unknown>;
        switch (it.tag) {
          case 'text': return textOf(it.text);
          case 'a': return `${textOf(it.text)}(${textOf(it.href)})`;
          case 'at': return `@${textOf(it.user_name) || textOf(it.user_id)}`;
          default: return '';
        }
      })
      .join('');
  }).filter(Boolean);
  return [title, ...lines].filter(Boolean).join('\n');
}

/**
 * 把请求体解析成推送消息（对齐 LangBot 的 convert_feishu_message）。
 *
 * 支持：langbot（原生消息链）、text、post（富文本抽文本）、interactive（卡片抽文本）；
 * 其余类型（如 image）明确报错，不猜内容。
 */
export function convertPushMessage(body: Record<string, unknown>): PushMessage {
  const content = (body?.content || {}) as Record<string, unknown>;
  let text = '';
  switch (body?.msg_type) {
    case 'langbot': {
      const chain = content.message_chain;
      if (!Array.isArray(chain) || !chain.length) {
        throw new PushError(PUSH_ERROR_CODES.INVALID_BODY, 'Expected a non-empty message_chain');
      }
      const parts: PushMessagePart[] = [];
      for (const item of chain) {
        if (!item || typeof item !== 'object') {
          throw new PushError(PUSH_ERROR_CODES.INVALID_BODY, 'Invalid message_chain component');
        }
        const it = item as Record<string, unknown>;
        if (it.type === 'Plain' && typeof it.text === 'string' && it.text.trim()) {
          parts.push({ type: 'plain', text: it.text });
        } else if (it.type === 'AtAll') {
          parts.push({ type: 'at_all' });
        } else {
          throw new PushError(
            PUSH_ERROR_CODES.INVALID_BODY,
            `Invalid or unsupported message_chain component: ${String(it.type ?? '')}`,
          );
        }
      }
      return { parts, text: parts.map((p) => (p.type === 'at_all' ? '@all' : p.text || '')).join('') };
    }
    case 'text':
      text = textOf(content.text);
      break;
    case 'post':
      text = postText(content.post);
      break;
    case 'interactive': {
      const card = (body.card || content.card || {}) as Record<string, unknown>;
      const header = (card.header || {}) as Record<string, unknown>;
      const title = cardText(header.title);
      const body2 = (card.body || card) as Record<string, unknown>;
      const elements = cardText(body2.elements);
      text = [title, elements].filter(Boolean).join('\n');
      break;
    }
    case 'image':
      throw new PushError(PUSH_ERROR_CODES.INVALID_BODY, 'Feishu image_key cannot be resolved outside Feishu');
    default:
      throw new PushError(PUSH_ERROR_CODES.INVALID_BODY, 'Unsupported msg_type');
  }
  if (!text || !text.trim()) {
    throw new PushError(PUSH_ERROR_CODES.INVALID_BODY, 'Missing or invalid message content');
  }
  return { parts: [{ type: 'plain', text }], text };
}

/**
 * 限流准入（对齐 LangBot 的 PushAdmission）。
 *
 * 60 秒窗口内最多 100 次；最近 1 秒内不得超过 5 次。
 */
export class PushAdmission {
  private readonly windows = new Map<string, number[]>();

  admit(token: string): void {
    const now = Date.now() / 1000;
    const window = this.windows.get(token) || [];
    const kept = window.filter((t) => t > now - 60);
    if (kept.length >= 100 || (kept.length >= 5 && kept[kept.length - 5] > now - 1)) {
      this.windows.set(token, kept);
      throw new PushError(PUSH_ERROR_CODES.RATE_LIMITED, 'Rate limit exceeded');
    }
    kept.push(now);
    this.windows.set(token, kept);
  }
}
