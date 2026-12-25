import {
  BadRequestException, ConflictException, Injectable, Logger, NotFoundException,
} from '@nestjs/common';
import { randomUUID } from 'node:crypto';
import {
  QrLoginPlatform, QrLoginProviderStart, QrLoginState,
  QrLoginStatus, QrLoginStatusResult, QrLoginStartResult, QrLoginCredentials,
  QrLoginVerifyResult,
} from './qr-login/types.js';
import { QR_LOGIN_PROVIDERS, QR_LOGIN_UNSUPPORTED, findProvider } from './qr-login/index.js';

/**
 * 扫码登录服务（对齐 LangBot 的 qr-code-login 字段与各适配器扫码协议）。
 *
 * LangBot 侧形如：start 拉起后台长轮询任务 + WebUI 轮询 status；本项目改为
 * 「WebUI 轮询 status 时，后端同步查一次上游」——省掉后台任务与状态机，
 * 行为对用户一致（前端拿二维码 → 轮询 → 成功后回填凭据）。
 *
 * 已接入平台：weixin / feishu / dingtalk / wecombot / qqofficial / zalo，
 * 各自的协议实现见 qr-login/ 目录。
 *
 * 安全约定：凭据只在内存暂存，不落库；会话过期即释放。
 */
export { QR_LOGIN_PLATFORMS } from './qr-login/types.js';
export type { QrLoginPlatform, QrLoginStatus, QrLoginCredentials } from './qr-login/types.js';

interface QrLoginSession {
  id: string;
  platform: QrLoginPlatform;
  /** 平台侧会话状态（device_code / scode / task_id / zbsk / qrcode …）。 */
  state: QrLoginState;
  createdAt: number;
  /** 会话存活截止时间（毫秒时间戳）。 */
  expiresAt: number;
  /** 当前状态；success 为终态，重复查询直接回放。 */
  status: QrLoginStatus;
  credentials?: QrLoginCredentials;
  message?: string;
  /** 上游建议的轮询间隔（毫秒），用于限流保护。 */
  pollIntervalMs: number;
  /** 最近一次查询上游的时间戳。 */
  lastPolledAt: number;
  /** 最近一次已提交给上游的验证码（用于判断是否需要立即重查上游）。 */
  lastVerifyCode?: string;
  /** 是否已有上游轮询在飞：上游（微信）会长轮询挂住数十秒，避免前端高频轮询叠加请求。 */
  polling?: boolean;
}

@Injectable()
export class BotLoginService {
  private readonly logger = new Logger(BotLoginService.name);
  private readonly sessions = new Map<string, QrLoginSession>();

  /** 平台是否已接入扫码登录。 */
  supports(platform: string): platform is QrLoginPlatform {
    return !!findProvider(platform);
  }

  /** 拉起扫码：取二维码并建立会话。 */
  async start(platform: string): Promise<QrLoginStartResult> {
    const provider = findProvider(platform);
    if (!provider) {
      const reason = QR_LOGIN_UNSUPPORTED[platform];
      throw new Error(reason || `该平台暂未接入扫码登录（${platform}）`);
    }
    this.cleanup();

    const started: QrLoginProviderStart = await provider.start();
    const now = Date.now();
    const session: QrLoginSession = {
      id: randomUUID(),
      platform: provider.platform,
      state: started.state,
      createdAt: now,
      expiresAt: now + started.ttlMs,
      status: 'waiting',
      pollIntervalMs: started.pollIntervalMs,
      lastPolledAt: 0,
    };
    this.sessions.set(session.id, session);
    this.logger.log(`扫码登录会话 ${session.id.slice(0, 8)} 已创建（${provider.platform}）`);
    return {
      ok: true,
      sessionId: session.id,
      platform: provider.platform,
      qrUrl: started.qrUrl,
      expiresIn: started.expiresIn,
      pollIntervalMs: started.pollIntervalMs,
    };
  }

  /** 轮询扫码状态；verifyCode 用于微信「手机显示数字」这一步。 */
  async status(sessionId: string, verifyCodeArg?: string): Promise<QrLoginStatusResult> {
    this.cleanup();
    const session = this.sessions.get(sessionId);
    if (!session) {
      return {
        ok: true,
        status: 'error',
        platform: 'weixin',
        message: '扫码会话不存在或已过期，请重新发起扫码',
      };
    }
    // 已成功的会话直接回放结果：前端轮询可能重复到达同一会话。
    if (session.status === 'success') {
      return {
        ok: true,
        status: 'success',
        platform: session.platform,
        credentials: session.credentials,
      };
    }
    if (session.status === 'expired' || session.status === 'error') {
      return {
        ok: true,
        status: session.status,
        platform: session.platform,
        message: session.message,
      };
    }

    const provider = QR_LOGIN_PROVIDERS[session.platform];
    // 用户提交验证码时立即查上游：这是用户的一次明确交互，不该被节流挡住。
    const verifyCode = (verifyCodeArg || (session.state.verifyCode as string | undefined))?.trim() || undefined;
    if (verifyCode && verifyCode !== session.state.verifyCode) {
      session.state = { ...session.state, verifyCode };
    }
    // 上游要求的最快轮询频率：未到间隔就沿用当前状态，不打扰上游。
    const elapsed = Date.now() - session.lastPolledAt;
    const forced = !!verifyCode && verifyCode !== session.lastVerifyCode;
    if (!forced && session.lastPolledAt && elapsed < session.pollIntervalMs) {
      return {
        ok: true,
        status: session.status,
        platform: session.platform,
        verifyRequired: session.status === 'need_verify_code',
        verify_code_retry: session.status === 'need_verify_code' && !!session.lastVerifyCode,
        message: session.message,
      };
    }

    // 上游轮询在飞时直接回当前状态：避免并发请求打爆上游（微信是长轮询，可挂 30 秒以上）。
    if (session.polling) {
      return {
        ok: true,
        status: session.status,
        platform: session.platform,
        verifyRequired: session.status === 'need_verify_code',
        verify_code_retry: session.status === 'need_verify_code' && !!session.lastVerifyCode,
        message: session.message,
      };
    }

    let result;
    try {
      session.polling = true;
      result = await provider.poll(session.state, { verifyCode });
    } catch (e) {
      const message = (e as Error).message;
      // 上游超时/网络抖动按「仍在等待」处理：二维码有效期长，前端继续轮询即可。
      if (/超时|timeout|aborted/i.test(message)) {
        return { ok: true, status: 'waiting', platform: session.platform };
      }
      session.status = 'error';
      session.message = message;
      return { ok: true, status: 'error', platform: session.platform, message };
    } finally {
      session.polling = false;
    }

    session.lastPolledAt = Date.now();
    session.lastVerifyCode = verifyCode;
    if (result.state) {
      session.state = { ...session.state, ...result.state };
    }
    if (result.pollIntervalMs) {
      session.pollIntervalMs = result.pollIntervalMs;
    }
    session.status = result.status;
    if (result.message) {
      session.message = result.message;
    }
    if (result.status === 'success') {
      session.credentials = result.credentials;
      this.logger.log(`扫码登录会话 ${session.id.slice(0, 8)} 授权成功（${session.platform}）`);
    }
    return {
      ok: true,
      status: result.status,
      platform: session.platform,
      verifyRequired: result.status === 'need_verify_code',
      verify_code_retry: result.status === 'need_verify_code' && !!verifyCode,
      credentials: result.credentials,
      message: result.message || session.message,
    };
  }

  /**
   * 提交手机显示的数字（对齐 LangBot 的 weixin_verify）。
   *
   * 只确认验证码并把会话切到 verifying；不在这里查上游，真正的校验结果
   * 由下一次 status 轮询携带该验证码查询得到。
   */
  verify(sessionId: string, verifyCode: string): QrLoginVerifyResult {
    this.cleanup();
    const session = this.sessions.get(sessionId);
    if (!session) throw new NotFoundException('Session not found');

    const code = (verifyCode || '').trim();
    if (!/^\d{1,12}$/.test(code)) throw new BadRequestException('invalid_verify_code');
    if (session.status !== 'need_verify_code') {
      throw new ConflictException('verify_code_not_requested');
    }

    session.state = { ...session.state, verifyCode: code };
    session.status = 'verifying';
    return { ok: true, status: 'verifying', platform: session.platform };
  }

  /** 取消扫码：丢弃会话（凭据不落库，内存即刻释放）。 */
  cancel(sessionId: string): { ok: true } {
    this.sessions.delete(sessionId);
    return { ok: true };
  }

  /** 清理过期会话，避免长期占用内存。 */
  private cleanup() {
    const now = Date.now();
    for (const [id, s] of this.sessions) {
      if (now > s.expiresAt) this.sessions.delete(id);
    }
  }
}
