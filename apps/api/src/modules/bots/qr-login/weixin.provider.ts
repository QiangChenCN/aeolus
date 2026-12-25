/**
 * 个人微信（OpenClaw 官方助手）扫码登录。
 *
 * 上游协议（LangBot libs/openclaw_weixin_api）：
 *   GET /ilink/bot/get_bot_qrcode?bot_type=3
 *       → { qrcode, qrcode_img_content }（后者是扫码内容 URL，不是图片）
 *   GET /ilink/bot/get_qrcode_status?qrcode=... [&verify_code=...]
 *   头：iLink-App-ClientVersion: 1
 *       → { status, bot_token, ilink_bot_id, baseurl, ilink_user_id, redirect_host }
 *
 * 状态语义（LangBot types.py）：
 *   wait | scaned | confirmed | expired | scaned_but_redirect | need_verifycode
 *   | confirmed_but_need_verifycode | verify_code_blocked | binded_redirect
 */
import { QrLoginProvider, QrLoginProviderPoll, QrLoginProviderStart, QrLoginState } from './types.js';
import { fetchUpstreamJson } from './upstream.js';

const DEFAULT_BASE_URL = 'https://ilinkai.weixin.qq.com';
const DEFAULT_BOT_TYPE = '3';
/** 二维码自身有效期 3 分钟。 */
const QR_TTL_SEC = 180;
/** 会话存活 10 分钟（对齐 LangBot：3 次重试 × 3 分钟二维码有效期）。 */
const SESSION_TTL_MS = 10 * 60 * 1000;
/**
 * 状态查询是上游长轮询：未扫码时挂住约 30 秒才返回 wait
 * （实测 upstream 返回 {"ret":0,"status":"wait"}）。
 * 这里的超时窗口必须小于前端调后端的超时（前端 20s、后端默认 15s），
 * 否则后端响应会先被前端掐断、界面弹出「请求超时」。
 * 超时按「仍在等待」处理，用户扫码后的状态由下一轮长轮询取回。
 */
const STATUS_POLL_TIMEOUT_MS = 12_000;

export const weixinProvider: QrLoginProvider = {
  platform: 'weixin',
  credentialKeys: ['token', 'base_url', 'account_id'],

  async start(): Promise<QrLoginProviderStart> {
    const url = `${DEFAULT_BASE_URL}/ilink/bot/get_bot_qrcode?bot_type=${DEFAULT_BOT_TYPE}`;
    const data = await fetchUpstreamJson(url, {
      headers: { 'iLink-App-ClientVersion': '1' },
      what: '获取二维码',
    });
    const qrcode = data.qrcode as string | undefined;
    const qrUrl = (data.qrcode_img_content as string | undefined) || '';
    if (!qrcode || !qrUrl) {
      throw new Error('上游未返回二维码');
    }
    return {
      qrUrl,
      expiresIn: QR_TTL_SEC,
      ttlMs: SESSION_TTL_MS,
      state: { qrcode, baseUrl: DEFAULT_BASE_URL },
      pollIntervalMs: 2000,
    };
  },

  async poll(state: QrLoginState, opts: { verifyCode?: string }): Promise<QrLoginProviderPoll> {
    const qs = new URLSearchParams({ qrcode: String(state.qrcode || '') });
    // 已提交的验证码需要在后续轮询中继续带上（上游可能二次校验）。
    const verifyCode = opts.verifyCode || (state.verifyCode as string | undefined);
    if (verifyCode) qs.set('verify_code', verifyCode);
    const baseUrl = String(state.baseUrl || DEFAULT_BASE_URL);
    const url = `${baseUrl}/ilink/bot/get_qrcode_status?${qs.toString()}`;

    let data: Record<string, unknown>;
    try {
      data = await fetchUpstreamJson(url, {
        headers: { 'iLink-App-ClientVersion': '1' },
        what: '查询扫码状态',
        timeoutMs: STATUS_POLL_TIMEOUT_MS,
      });
    } catch (e) {
      // 上游长轮询超时＝还没人扫，按「仍在等待」处理（对齐 LangBot 的 TimeoutError → wait）。
      if (/超时|timeout|aborted/i.test((e as Error).message)) {
        return { status: 'waiting' };
      }
      throw e;
    }

    const upstream = (data.status as string | undefined) || 'wait';
    switch (upstream) {
      case 'confirmed': {
        const token = data.bot_token as string | undefined;
        if (!token) {
          return { status: 'error', message: '上游未返回令牌' };
        }
        const baseUrl2 = (data.baseurl as string | undefined) || baseUrl;
        return {
          status: 'success',
          credentials: {
            token,
            base_url: baseUrl2,
            account_id: (data.ilink_bot_id as string | undefined) || undefined,
          },
          state: { baseUrl: baseUrl2 },
        };
      }
      case 'need_verifycode':
      case 'confirmed_but_need_verifycode':
        return {
          status: 'need_verify_code',
          message: '请输入手机上显示的验证码',
        };
      case 'scaned':
        return { status: 'scanned' };
      case 'expired':
        return { status: 'expired', message: '二维码已过期，请重新获取' };
      case 'scaned_but_redirect': {
        // 上游要求换主机继续轮询（redirect_host 是域名，需补协议）。
        const host = data.redirect_host as string | undefined;
        return {
          status: 'waiting',
          state: host ? { baseUrl: `https://${host.replace(/^https?:\/\//, '')}` } : undefined,
        };
      }
      case 'verify_code_blocked':
        return { status: 'error', message: '验证码被拒绝，请重新扫码' };
      case 'binded_redirect':
        // 已绑定但需要重定向：继续轮询，等待上游给出最终状态。
        return { status: 'waiting' };
      default:
        return { status: 'waiting' };
    }
  },
};
