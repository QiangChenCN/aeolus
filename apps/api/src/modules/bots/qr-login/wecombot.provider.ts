/**
 * 企业微信智能机器人一键创建（扫码创建机器人并下发 BotID / Secret）。
 *
 * 上游协议（LangBot credential_setup.wecombot_start）：
 *   GET https://work.weixin.qq.com/ai/qc/generate?source=<来源>&plat=0
 *       → { data: { scode, auth_url } }
 *   GET https://work.weixin.qq.com/ai/qc/query_result?scode=...
 *       → { data: { status: 'init' | 'success' | ..., bot_info: { botid, secret } } }
 *
 * 凭据映射：botid → clientId（BotID）、secret → secret（Secret）。
 */
import { QrLoginProvider, QrLoginProviderPoll, QrLoginProviderStart, QrLoginState } from './types.js';
import { fetchUpstreamJson, obj, str } from './upstream.js';

const WECOM_GENERATE_URL = 'https://work.weixin.qq.com/ai/qc/generate';
const WECOM_QUERY_URL = 'https://work.weixin.qq.com/ai/qc/query_result';
/** 二维码有效期 5 分钟（对齐 LangBot 的 _WECOMBOT_SESSION_TTL）。 */
const QR_TTL_SEC = 300;
const SESSION_TTL_MS = 5 * 60 * 1000;
/** 上游建议的轮询间隔 3 秒（LangBot 轮询循环里的 sleep(3)）。 */
const POLL_INTERVAL_MS = 3000;

export const wecombotProvider: QrLoginProvider = {
  platform: 'wecombot',
  credentialKeys: ['clientId', 'secret'],

  async start(): Promise<QrLoginProviderStart> {
    const data = await fetchUpstreamJson(`${WECOM_GENERATE_URL}?source=aeolus&plat=0`, {
      what: '生成企业微信二维码',
    });
    const payload = obj(data, 'data');
    const scode = str(payload, 'scode');
    const authUrl = str(payload, 'auth_url');
    if (!scode || !authUrl) {
      throw new Error('上游未返回二维码信息');
    }
    return {
      qrUrl: authUrl,
      expiresIn: QR_TTL_SEC,
      ttlMs: SESSION_TTL_MS,
      state: { scode },
      pollIntervalMs: POLL_INTERVAL_MS,
    };
  },

  async poll(state: QrLoginState): Promise<QrLoginProviderPoll> {
    const data = await fetchUpstreamJson(`${WECOM_QUERY_URL}?scode=${encodeURIComponent(String(state.scode || ''))}`, {
      what: '查询企业微信扫码状态',
    });
    const payload = obj(data, 'data');
    const status = str(payload, 'status');
    if (status === 'success') {
      const botInfo = obj(payload, 'bot_info');
      const botId = str(botInfo, 'botid');
      const secret = str(botInfo, 'secret');
      if (!botId || !secret) {
        return { status: 'error', message: '扫码成功但机器人信息不完整' };
      }
      return { status: 'success', credentials: { clientId: botId, secret } };
    }
    if (status === 'expired' || status === 'timeout') {
      return { status: 'expired', message: '二维码已过期，请重新获取' };
    }
    return { status: 'waiting' };
  },
};
