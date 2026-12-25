/**
 * Zalo 私人机器人扫码连接。
 *
 * 上游协议（LangBot pkg/platform/adapters/zalo/login.py）：
 *   GET https://bot.zaloplatforms.com/agent/request-login
 *       → { result: { loginUrl, zbsk } }
 *   GET https://bot.zaloplatforms.com/agent/get-login-status?zbsk=...
 *       HTTP 202 → 等待中；HTTP 498 → 已过期
 *       HTTP 200 → { result: { isLogin, botToken } }
 *
 * 轮询密钥 zbsk 只保存在服务端会话里，不下发前端。
 * 凭据映射：botToken → token（机器人令牌）。
 */
import { QrLoginProvider, QrLoginProviderPoll, QrLoginProviderStart, QrLoginState } from './types.js';
import { fetchUpstream, obj, str } from './upstream.js';

const ZALO_BASE_URL = 'https://bot.zaloplatforms.com/agent';
/** 登录链接有效期 5 分钟（LangBot zalo_login.TTL）。 */
const QR_TTL_SEC = 300;
const SESSION_TTL_MS = 5 * 60 * 1000;
const POLL_INTERVAL_MS = 2000;

export const zaloProvider: QrLoginProvider = {
  platform: 'zalo',
  credentialKeys: ['token'],

  async start(): Promise<QrLoginProviderStart> {
    const res = await fetchUpstream(`${ZALO_BASE_URL}/request-login`, { what: '发起 Zalo 扫码' });
    if (!res.ok || !res.json) {
      throw new Error(`发起 Zalo 扫码失败：HTTP ${res.status} ${res.text.slice(0, 120)}`);
    }
    const payload = obj(res.json, 'result') || res.json;
    const loginUrl = str(payload, 'loginUrl');
    const zbsk = str(payload, 'zbsk');
    if (!loginUrl || !zbsk) {
      throw new Error('上游未返回登录信息');
    }
    // 只允许官方 zalo.me 域名，避免上游异常时把用户引到别处。
    if (!loginUrl.startsWith('https://zalo.me/')) {
      throw new Error('上游返回的登录地址不合法');
    }
    return {
      qrUrl: loginUrl,
      expiresIn: QR_TTL_SEC,
      ttlMs: SESSION_TTL_MS,
      state: { zbsk },
      pollIntervalMs: POLL_INTERVAL_MS,
    };
  },

  async poll(state: QrLoginState): Promise<QrLoginProviderPoll> {
    const res = await fetchUpstream(
      `${ZALO_BASE_URL}/get-login-status?zbsk=${encodeURIComponent(String(state.zbsk || ''))}`,
      { what: '查询 Zalo 扫码状态' },
    );
    if (res.status === 202) {
      return { status: 'waiting' };
    }
    if (res.status === 498) {
      return { status: 'expired', message: '二维码已过期，请重新获取' };
    }
    if (!res.ok || !res.json) {
      return { status: 'error', message: `查询 Zalo 扫码状态失败：HTTP ${res.status}` };
    }
    const payload = obj(res.json, 'result') || res.json;
    const code = Number(res.json.error_code || payload.code || 0);
    if (code === 498) {
      return { status: 'expired', message: '二维码已过期，请重新获取' };
    }
    if (code === 202) {
      return { status: 'waiting' };
    }
    if (payload.isLogin === true) {
      const token = str(payload, 'botToken').trim();
      if (!token) {
        return { status: 'error', message: '扫码成功但未返回令牌' };
      }
      return { status: 'success', credentials: { token } };
    }
    if (payload.isLogin === false) {
      return { status: 'waiting' };
    }
    return { status: 'error', message: 'Zalo 扫码失败，请重试' };
  },
};
