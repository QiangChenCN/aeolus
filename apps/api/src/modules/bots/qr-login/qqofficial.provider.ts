/**
 * QQ 官方开放平台扫码绑定（扫码后自动创建机器人并下发 AppID / 密钥）。
 *
 * 上游协议（LangBot credential_setup.qqofficial_start）：
 *   1. 本地生成 32 字节 AES-256 密钥，以 base64 提交给上游（密钥不出进程）
 *   2. POST https://q.qq.com/lite/create_bind_task { key }        → { retcode, data: { task_id } }
 *   3. 二维码内容 = https://q.qq.com/qqbot/openclaw/connect.html?task_id=...&_wv=2&source=<来源>
 *   4. POST https://q.qq.com/lite/poll_bind_result { task_id }    → { retcode, data: { status,
 *        bot_appid, bot_encrypt_secret, user_openid } }
 *      status: 0/1 等待、2 成功、3 过期
 *
 * 密钥解密：base64 载荷布局为 nonce(12B) | ciphertext | tag(16B)，
 * 用创建绑定任务时生成的同一把密钥做 AES-256-GCM 解密。
 *
 * 凭据映射：bot_appid → clientId（应用 ID）、解密结果 → secret（密钥）。
 */
import { createDecipheriv, randomBytes } from 'node:crypto';
import { QrLoginProvider, QrLoginProviderPoll, QrLoginProviderStart, QrLoginState } from './types.js';
import { fetchUpstreamJson, obj, str } from './upstream.js';

const QQ_BASE_URL = 'https://q.qq.com';
/** 二维码有效期 5 分钟（对齐 LangBot 的 _QQOFFICIAL_SESSION_TTL）。 */
const QR_TTL_SEC = 300;
const SESSION_TTL_MS = 5 * 60 * 1000;
/** 上游建议的轮询间隔 2 秒（LangBot 轮询循环里的 sleep(interval)）。 */
const POLL_INTERVAL_MS = 2000;

export const qqofficialProvider: QrLoginProvider = {
  platform: 'qqofficial',
  credentialKeys: ['clientId', 'secret'],

  async start(): Promise<QrLoginProviderStart> {
    // 密钥只在本地生成并保留在会话里（不落库、不外发原文）。
    const keyBytes = randomBytes(32);
    const create = await fetchUpstreamJson(`${QQ_BASE_URL}/lite/create_bind_task`, {
      method: 'POST',
      json: { key: keyBytes.toString('base64') },
      what: '创建 QQ 绑定任务',
    });
    if (Number(create.retcode) !== 0) {
      throw new Error(str(create, 'msg') || str(create, 'message') || '创建 QQ 绑定任务失败');
    }
    const taskId = str(obj(create, 'data'), 'task_id');
    if (!taskId) {
      throw new Error('上游未返回 task_id');
    }
    return {
      qrUrl: `${QQ_BASE_URL}/qqbot/openclaw/connect.html?task_id=${encodeURIComponent(taskId)}&_wv=2&source=aeolus`,
      expiresIn: QR_TTL_SEC,
      ttlMs: SESSION_TTL_MS,
      state: { taskId, key: keyBytes.toString('base64') },
      pollIntervalMs: POLL_INTERVAL_MS,
    };
  },

  async poll(state: QrLoginState): Promise<QrLoginProviderPoll> {
    const data = await fetchUpstreamJson(`${QQ_BASE_URL}/lite/poll_bind_result`, {
      method: 'POST',
      json: { task_id: String(state.taskId || '') },
      what: '查询 QQ 扫码状态',
    });
    if (Number(data.retcode) !== 0) {
      return { status: 'error', message: str(data, 'msg') || str(data, 'message') || '查询 QQ 扫码状态失败' };
    }
    const payload = obj(data, 'data');
    const status = Number(payload?.status);
    if (status === 2) {
      const appId = str(payload, 'bot_appid');
      const encrypted = str(payload, 'bot_encrypt_secret');
      if (!appId || !encrypted) {
        return { status: 'error', message: '扫码成功但凭据不完整' };
      }
      try {
        const secret = decryptSecret(encrypted, String(state.key || ''));
        return { status: 'success', credentials: { clientId: appId, secret } };
      } catch (e) {
        return { status: 'error', message: (e as Error).message };
      }
    }
    if (status === 3) {
      return { status: 'expired', message: '二维码已过期，请重新获取' };
    }
    return { status: 'waiting' };
  },
};

/**
 * 解密 QQ 返回的密钥：base64 载荷布局 nonce(12B) | ciphertext | tag(16B)。
 */
function decryptSecret(encryptedB64: string, keyB64: string): string {
  const key = Buffer.from(keyB64, 'base64');
  if (key.length !== 32) {
    throw new Error('绑定密钥无效');
  }
  const raw = Buffer.from(encryptedB64, 'base64');
  if (raw.length <= 28) {
    throw new Error('加密凭据格式异常');
  }
  const nonce = raw.subarray(0, 12);
  const tag = raw.subarray(raw.length - 16);
  const ciphertext = raw.subarray(12, raw.length - 16);
  try {
    const decipher = createDecipheriv('aes-256-gcm', key, nonce);
    decipher.setAuthTag(tag);
    return Buffer.concat([decipher.update(ciphertext), decipher.final()]).toString('utf8');
  } catch {
    throw new Error('凭据解密失败');
  }
}
