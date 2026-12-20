import { randomBytes, randomUUID } from 'crypto';

/** 协议版本（对齐 LangBot openclaw_weixin_api 的 CHANNEL_VERSION）。 */
export const CHANNEL_VERSION = '1.0.0';
/** 常规请求超时（秒）。 */
export const DEFAULT_API_TIMEOUT_MS = 15_000;
/** 长轮询超时（秒）。 */
export const DEFAULT_LONG_POLL_TIMEOUT_MS = 40_000;
/** 会话过期错误码：触发重新扫码登录。 */
export const SESSION_EXPIRED_ERRCODE = -14;
/** 单条文本的最大长度，超出分片发送。 */
export const MAX_TEXT_CHUNK_SIZE = 2000;

/** 消息项类型（对齐 LangBot 的 MessageItem 常量）。 */
export const ITEM_TYPE = {
  NONE: 0,
  TEXT: 1,
  IMAGE: 2,
  VOICE: 3,
  FILE: 4,
  VIDEO: 5,
} as const;

/** 消息类型：1=用户 2=机器人。 */
export const MESSAGE_TYPE_USER = 1;
export const MESSAGE_TYPE_BOT = 2;
/** 消息状态：0=新 1=生成中 2=完成。 */
export const MESSAGE_STATE_FINISH = 2;

/** getUpdates 返回的原始负载。 */
export interface WeixinUpdatesResponse {
  ret?: number;
  errcode?: number;
  errmsg?: string;
  get_updates_buf?: string;
  longpolling_timeout_ms?: number;
  msgs?: WeixinRawMessage[];
}

/** 上游一条原始消息。 */
export interface WeixinRawMessage {
  seq?: number;
  message_id?: number | string;
  from_user_id?: string;
  to_user_id?: string;
  client_id?: string;
  create_time_ms?: number;
  session_id?: string;
  group_id?: string | number;
  message_type?: number;
  message_state?: number;
  context_token?: string;
  item_list?: WeixinRawItem[];
}

/** 消息内容项。 */
export interface WeixinRawItem {
  type?: number;
  msg_id?: string;
  is_completed?: boolean;
  text_item?: { text?: string };
  image_item?: { url?: string; aeskey?: string };
  voice_item?: { text?: string; playtime?: number; size?: number };
  file_item?: { file_name?: string; len?: number };
  video_item?: { video_size?: number; play_length?: number };
  ref_msg?: { title?: string; message_item?: WeixinRawItem };
}

/** 发送用的消息项。 */
export interface WeixinOutboundItem {
  type: number;
  text_item?: { text: string };
}

/**
 * X-WECHAT-UIN 请求头：随机 uint32 → 十进制串 → base64（对齐 LangBot 的实现）。
 */
function randomWechatUin(): string {
  const buf = randomBytes(4);
  const value = buf.readUInt32BE(0);
  return Buffer.from(String(value), 'utf-8').toString('base64');
}

/** 长文本分片（对齐 LangBot 的 _chunk_text）。 */
export function chunkText(text: string, maxSize = MAX_TEXT_CHUNK_SIZE): string[] {
  const raw = String(text ?? '');
  if (raw.length <= maxSize) return raw ? [raw] : [];
  const chunks: string[] = [];
  for (let i = 0; i < raw.length; i += maxSize) chunks.push(raw.slice(i, i + maxSize));
  return chunks;
}

/**
 * 个人微信（OpenClaw 官方助手）协议客户端。
 *
 * 上游接口（对齐 LangBot libs/openclaw_weixin_api/client.py）：
 *   POST {base_url}/ilink/bot/getupdates   长轮询取新消息
 *   POST {base_url}/ilink/bot/sendmessage   发消息
 *   POST {base_url}/ilink/bot/getconfig     取配置（含 typing_ticket）
 *
 * 扫码登录已经在本项目的 qr-login/weixin.provider.ts 里实现，
 * 这里只负责登录之后的「消息运行时」。
 */
export class WeixinClient {
  private readonly baseUrl: string;
  private readonly token: string;

  constructor(baseUrl: string, token: string) {
    this.baseUrl = String(baseUrl || '').replace(/\/+$/, '');
    this.token = String(token || '');
  }

  private headers(): Record<string, string> {
    const headers: Record<string, string> = {
      'Content-Type': 'application/json',
      AuthorizationType: 'ilink_bot_token',
      'X-WECHAT-UIN': randomWechatUin(),
    };
    if (this.token) headers.Authorization = `Bearer ${this.token}`;
    return headers;
  }

  /** 统一的 POST 请求；返回解析后的 JSON。 */
  private async post(
    endpoint: string,
    payload: Record<string, unknown>,
    timeoutMs: number,
  ): Promise<Record<string, unknown>> {
    const ctrl = new AbortController();
    const timer = setTimeout(() => ctrl.abort(), timeoutMs);
    try {
      const res = await fetch(`${this.baseUrl}/${endpoint}`, {
        method: 'POST',
        headers: this.headers(),
        body: JSON.stringify({ ...payload, base_info: { channel_version: CHANNEL_VERSION } }),
        signal: ctrl.signal,
      });
      const text = await res.text().catch(() => '');
      if (!res.ok) {
        throw new Error(`微信接口 ${endpoint} 返回 ${res.status}: ${text.slice(0, 300)}`);
      }
      try {
        return (JSON.parse(text) || {}) as Record<string, unknown>;
      } catch {
        throw new Error(`微信接口 ${endpoint} 返回的不是 JSON：${text.slice(0, 200)}`);
      }
    } finally {
      clearTimeout(timer);
    }
  }

  /**
   * 长轮询取新消息。
   *
   * 超时不算错误（上游本来就挂住到长轮询超时），返回空结果继续下一轮。
   */
  async getUpdates(
    getUpdatesBuf = '',
    timeoutMs = DEFAULT_LONG_POLL_TIMEOUT_MS,
  ): Promise<WeixinUpdatesResponse> {
    let data: Record<string, unknown>;
    try {
      data = await this.post('ilink/bot/getupdates', { get_updates_buf: getUpdatesBuf }, timeoutMs);
    } catch (e) {
      const msg = (e as Error).message || '';
      if (/timeout|aborted/i.test(msg)) return { ret: 0, msgs: [], get_updates_buf: getUpdatesBuf };
      throw e;
    }
    return data as WeixinUpdatesResponse;
  }

  /** 发消息（item 列表）。 */
  async sendMessage(
    toUserId: string,
    items: WeixinOutboundItem[],
    contextToken = '',
  ): Promise<void> {
    await this.post(
      'ilink/bot/sendmessage',
      {
        msg: {
          from_user_id: '',
          to_user_id: toUserId,
          client_id: `aeolus-${randomUUID().replace(/-/g, '').slice(0, 16)}`,
          message_type: MESSAGE_TYPE_BOT,
          message_state: MESSAGE_STATE_FINISH,
          item_list: items,
          context_token: contextToken || null,
        },
      },
      DEFAULT_API_TIMEOUT_MS,
    );
  }

  /** 发文本（自动分片）。 */
  async sendText(toUserId: string, text: string, contextToken = ''): Promise<void> {
    for (const chunk of chunkText(text)) {
      await this.sendMessage(
        toUserId,
        [{ type: ITEM_TYPE.TEXT, text_item: { text: chunk } }],
        contextToken,
      );
    }
  }

  /** 取配置（含 typing_ticket）。 */
  async getConfig(ilinkUserId: string, contextToken = ''): Promise<Record<string, unknown>> {
    return this.post(
      'ilink/bot/getconfig',
      { ilink_user_id: ilinkUserId, context_token: contextToken || null },
      DEFAULT_API_TIMEOUT_MS,
    );
  }
}
