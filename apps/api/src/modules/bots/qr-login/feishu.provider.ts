/**
 * 飞书 / Lark 一键创建应用（扫码授权后自动创建应用并下发凭据）。
 *
 * 上游协议（LangBot 走 lark_oapi.scene.registration，本项目按同一协议直连）：
 *   POST https://accounts.feishu.cn/oauth/v1/app/registration   （form-urlencoded）
 *     action=init  → { supported_auth_methods: ['client_secret', ...] }
 *     action=begin → { device_code, user_code, verification_uri_complete, expires_in, interval }
 *                    archetype=PersonalAgent & auth_method=client_secret & request_user_info=open_id
 *     action=poll  → { client_id, client_secret } | { error: 'authorization_pending' | 'slow_down'
 *                                                       | 'access_denied' | 'expired_token', ... }
 *
 * 二维码内容 = verification_uri_complete + from=sdk & tp=sdk & source=<本项目标识>（上游用于来源归因）。
 * 若用户所属租户是国际版 Lark（user_info.tenant_brand == 'lark'），需切换到 accounts.larksuite.com 继续轮询。
 *
 * 凭据映射：client_id → clientId（App ID）、client_secret → secret（App Secret）。
 */
import { QrLoginProvider, QrLoginProviderPoll, QrLoginProviderStart, QrLoginState } from './types.js';
import { fetchUpstreamJson, obj, str } from './upstream.js';

const FEISHU_BASE_URL = 'https://accounts.feishu.cn';
const LARK_BASE_URL = 'https://accounts.larksuite.com';
const REGISTRATION_PATH = '/oauth/v1/app/registration';
/** 二维码有效期：上游给 1 小时，这里按 LangBot 口径收敛到 10 分钟。 */
const QR_TTL_SEC = 600;
/** 会话存活 15 分钟（对齐 LangBot 的 _SESSION_TTL）。 */
const SESSION_TTL_MS = 15 * 60 * 1000;

export const feishuProvider: QrLoginProvider = {
  platform: 'feishu',
  credentialKeys: ['clientId', 'secret'],

  async start(): Promise<QrLoginProviderStart> {
    const init = await fetchUpstreamJson(`${FEISHU_BASE_URL}${REGISTRATION_PATH}`, {
      method: 'POST',
      form: { action: 'init' },
      what: '初始化飞书扫码',
    });
    const methods = Array.isArray(init.supported_auth_methods) ? init.supported_auth_methods : [];
    if (!methods.includes('client_secret')) {
      throw new Error('当前飞书账号不支持一键创建应用（缺少 client_secret 授权方式）');
    }

    const begin = await fetchUpstreamJson(`${FEISHU_BASE_URL}${REGISTRATION_PATH}`, {
      method: 'POST',
      form: {
        action: 'begin',
        archetype: 'PersonalAgent',
        auth_method: 'client_secret',
        request_user_info: 'open_id',
      },
      what: '发起飞书扫码',
    });

    const deviceCode = str(begin, 'device_code');
    const verificationUri = str(begin, 'verification_uri_complete');
    if (!deviceCode || !verificationUri) {
      throw new Error('上游未返回设备码或扫码地址');
    }

    return {
      qrUrl: buildQrUrl(verificationUri),
      expiresIn: QR_TTL_SEC,
      ttlMs: SESSION_TTL_MS,
      state: { deviceCode, baseUrl: FEISHU_BASE_URL, larkSwitched: false, interval: Number(begin.interval) || 5 },
      pollIntervalMs: (Number(begin.interval) || 5) * 1000,
    };
  },

  async poll(state: QrLoginState): Promise<QrLoginProviderPoll> {
    const deviceCode = String(state.deviceCode || '');
    const baseUrl = String(state.baseUrl || FEISHU_BASE_URL);
    // 上游用 HTTP 400 承载业务状态（authorization_pending / expired_token 等），
    // 这里按 JSON 解析后按 error 字段分支。
    const data = await fetchUpstreamJson(`${baseUrl}${REGISTRATION_PATH}`, {
      method: 'POST',
      form: { action: 'poll', device_code: deviceCode },
      what: '查询飞书扫码状态',
      allowHttpErrorJson: true,
    });

    // 成功：上游直接下发新应用的凭据。
    const clientId = str(data, 'client_id');
    const clientSecret = str(data, 'client_secret');
    if (clientId && clientSecret) {
      return { status: 'success', credentials: { clientId, secret: clientSecret } };
    }

    // 国际版 Lark：切到国际域名继续轮询（对齐 lark_oapi 的 domain_switched）。
    const userInfo = obj(data, 'user_info');
    if (userInfo && userInfo.tenant_brand === 'lark' && !state.larkSwitched) {
      return {
        status: 'waiting',
        state: { baseUrl: LARK_BASE_URL, larkSwitched: true },
        message: '检测到国际版 Lark，正在切换域名',
      };
    }

    switch (str(data, 'error')) {
      case 'authorization_pending':
        return { status: 'waiting' };
      case 'slow_down': {
        // 上游要求降速：拉长轮询间隔后继续等待。
        const interval = (Number(state.interval) || 5) + 5;
        return { status: 'waiting', state: { interval }, pollIntervalMs: interval * 1000 };
      }
      case 'access_denied':
        return { status: 'error', message: '用户拒绝了授权' };
      case 'expired_token':
        return { status: 'expired', message: '二维码已过期，请重新获取' };
      case 'invalid_grant':
        // device_code 失效（过期或已被消费）：需要重新发起扫码。
        return { status: 'expired', message: '扫码会话已失效，请重新获取二维码' };
      case '':
        return { status: 'waiting' };
      default:
        return { status: 'error', message: str(data, 'error_description') || '飞书扫码失败' };
    }
  },
};

/** 扫码地址附加来源归因参数（上游据此统计三方接入来源）。 */
function buildQrUrl(verificationUri: string): string {
  const url = new URL(verificationUri);
  url.searchParams.set('from', 'sdk');
  url.searchParams.set('tp', 'sdk');
  url.searchParams.set('source', 'aeolus');
  return url.toString();
}
