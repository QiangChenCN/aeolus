/**
 * 钉钉一键创建应用（Device Flow 扫码授权）。
 *
 * 上游协议（LangBot credential_setup.dingtalk_start）：
 *   POST https://oapi.dingtalk.com/app/registration/init   { source }        → { nonce }
 *   POST https://oapi.dingtalk.com/app/registration/begin  { nonce }        → { device_code,
 *        verification_uri_complete, expires_in, interval }
 *   POST https://oapi.dingtalk.com/app/registration/poll   { device_code }  → { status: 'SUCCESS'
 *        | 'FAIL' | 'EXPIRED', client_id, client_secret, fail_reason }
 *
 * source 必须命中钉钉的接入方白名单，否则二维码页面会提示「当前组织无法使用此接入方」。
 * 默认用钉钉官方 OpenClaw 连接器的 source（与 LangBot 一致），可用环境变量覆盖。
 * 注意：source 同时是钉钉侧显示的客户端身份——连接成功后钉钉推送的欢迎语里会出现它
 * （形如「已成功连接到 DING_DWS_CLAW 桌面端」）。那是接入方标识，不是本项目的产品名；
 * 想显示自有名称需先在钉钉开放平台登记自有接入方，再改 DINGTALK_REGISTRATION_SOURCE。
 *
 * 凭据映射：client_id → clientId（AppKey）、client_secret → secret（AppSecret）。
 */
import { QrLoginProvider, QrLoginProviderPoll, QrLoginProviderStart, QrLoginState } from './types.js';
import { fetchUpstreamJson, str } from './upstream.js';

const DINGTALK_BASE_URL = 'https://oapi.dingtalk.com';
/** 钉钉官方 OpenClaw 连接器的接入方标识（钉钉侧白名单校验）。 */
const DEFAULT_SOURCE = 'DING_DWS_CLAW';
/** 二维码有效期：上游给 2 小时，这里收敛到 10 分钟。 */
const QR_TTL_SEC = 600;
/** 会话存活 10 分钟（对齐 LangBot 的 _DINGTALK_SESSION_TTL）。 */
const SESSION_TTL_MS = 10 * 60 * 1000;

function registrationSource(): string {
  const custom = (process.env.DINGTALK_REGISTRATION_SOURCE || '').trim();
  return custom || DEFAULT_SOURCE;
}

export const dingtalkProvider: QrLoginProvider = {
  platform: 'dingtalk',
  credentialKeys: ['clientId', 'secret'],

  async start(): Promise<QrLoginProviderStart> {
    const init = await fetchUpstreamJson(`${DINGTALK_BASE_URL}/app/registration/init`, {
      method: 'POST',
      json: { source: registrationSource() },
      what: '初始化钉钉扫码',
    });
    if (Number(init.errcode) !== 0) {
      throw new Error(str(init, 'errmsg') || '初始化钉钉扫码失败');
    }
    const nonce = str(init, 'nonce');
    if (!nonce) {
      throw new Error('上游未返回 nonce');
    }

    const begin = await fetchUpstreamJson(`${DINGTALK_BASE_URL}/app/registration/begin`, {
      method: 'POST',
      json: { nonce },
      what: '发起钉钉扫码',
    });
    if (Number(begin.errcode) !== 0) {
      throw new Error(str(begin, 'errmsg') || '发起钉钉扫码失败');
    }
    const deviceCode = str(begin, 'device_code');
    const verificationUri = str(begin, 'verification_uri_complete');
    if (!deviceCode || !verificationUri) {
      throw new Error('上游未返回设备码或扫码地址');
    }

    const interval = Number(begin.interval) || 2;
    return {
      qrUrl: verificationUri,
      expiresIn: QR_TTL_SEC,
      ttlMs: SESSION_TTL_MS,
      state: { deviceCode },
      pollIntervalMs: interval * 1000,
    };
  },

  async poll(state: QrLoginState): Promise<QrLoginProviderPoll> {
    const data = await fetchUpstreamJson(`${DINGTALK_BASE_URL}/app/registration/poll`, {
      method: 'POST',
      json: { device_code: String(state.deviceCode || '') },
      what: '查询钉钉扫码状态',
    });
    if (Number(data.errcode) !== 0) {
      return { status: 'error', message: str(data, 'errmsg') || '查询钉钉扫码状态失败' };
    }
    switch (str(data, 'status')) {
      case 'SUCCESS':
        return {
          status: 'success',
          credentials: { clientId: str(data, 'client_id'), secret: str(data, 'client_secret') },
        };
      case 'FAIL':
        return { status: 'error', message: str(data, 'fail_reason') || '授权失败' };
      case 'EXPIRED':
        return { status: 'expired', message: '二维码已过期，请重新获取' };
      default:
        return { status: 'waiting' };
    }
  },
};
