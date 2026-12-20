/**
 * 扫码登录的公共类型（对齐 LangBot 的 qr-code-login 字段与各适配器扫码协议）。
 *
 * LangBot 侧形如：start 拉起后台长轮询任务 + WebUI 轮询 status；本项目改为
 * 「WebUI 轮询 status 时，后端同步查一次上游」——省掉后台任务与状态机，
 * 行为对用户一致（前端拿二维码 → 轮询 → 成功后回填凭据）。
 *
 * 凭据键名约定：后端直接把上游返回翻译成本项目渠道清单的字段键
 * （clientId / secret / token / base_url / account_id），
 * 前端只需按 manifest 声明的字段回填，无需再维护平台映射表。
 */

/** 已接入扫码登录的平台（与 manifest 里 loginPlatform 的取值一致）。 */
export const QR_LOGIN_PLATFORMS = [
  'weixin',
  'feishu',
  'dingtalk',
  'wecombot',
  'qqofficial',
  'zalo',
] as const;

export type QrLoginPlatform = (typeof QR_LOGIN_PLATFORMS)[number];

export type QrLoginStatus =
  | 'waiting'    // 等待扫码
  | 'scanned'    // 已扫码，待手机端确认
  | 'need_verify_code' // 手机上出现数字，需人工输入回传（仅微信）
  | 'verifying'  // 验证码已提交，等待下游轮询确认（LangBot 的 verifying 态）
  | 'success'    // 授权成功，凭据已回传
  | 'expired'    // 二维码过期
  | 'error';     // 失败（网络/上游/验证码被拒）

/** 扫码成功后回传的凭据；键名与渠道清单的 credentialFields.key 对齐。 */
export interface QrLoginCredentials {
  /** 内置槽位：应用 ID / AppKey / BotID。 */
  clientId?: string;
  /** 内置槽位：应用密钥 / AppSecret / Secret。 */
  secret?: string;
  /** 动态字段（写入 adapter_config.extra）：token / base_url / account_id 等。 */
  [key: string]: string | undefined;
}

export interface QrLoginStartResult {
  ok: true;
  sessionId: string;
  platform: QrLoginPlatform;
  /** 二维码内容（URL），前端本地渲染成图片。 */
  qrUrl: string;
  /** 二维码有效期（秒）。 */
  expiresIn: number;
  /** 上游建议的轮询间隔（毫秒），前端按此节奏查状态。 */
  pollIntervalMs?: number;
}

export interface QrLoginStatusResult {
  ok: true;
  status: QrLoginStatus;
  platform: QrLoginPlatform;
  /** need_verify_code 时为 true：前端需弹出输入框让用户填手机上的数字。 */
  verifyRequired?: boolean;
  /** 提交过验证码后再次需要输入时为 true：号码不匹配，LangBot 的 verify_code_retry。 */
  verify_code_retry?: boolean;
  /** success 时回传凭据，前端据此回填表单。 */
  credentials?: QrLoginCredentials;
  message?: string;
}

/** 独立 verify 端点的结果（对齐 LangBot weixin_verify 返回 {'status':'verifying'}）。 */
export interface QrLoginVerifyResult {
  ok: true;
  status: 'verifying';
  platform: QrLoginPlatform;
}

/** 平台侧会话状态：各适配器自用（device_code / scode / task_id / zbsk …）。 */
export type QrLoginState = Record<string, unknown>;

/** provider 拉起扫码的结果。 */
export interface QrLoginProviderStart {
  /** 二维码内容（URL）。 */
  qrUrl: string;
  /** 二维码有效期（秒）。 */
  expiresIn: number;
  /** 会话存活时长（毫秒）：超过即视为会话过期。 */
  ttlMs: number;
  /** 平台侧会话状态，原样带回 poll。 */
  state: QrLoginState;
  /** 建议的轮询间隔（毫秒）：上游要求的最快轮询频率。 */
  pollIntervalMs: number;
}

/** provider 轮询一次的结果。 */
export interface QrLoginProviderPoll {
  status: QrLoginStatus;
  credentials?: QrLoginCredentials;
  message?: string;
  /** 需要合并进会话的状态（如飞书切换国际域名、微信换轮询主机）。 */
  state?: QrLoginState;
  /** 覆盖轮询间隔（如飞书 slow_down 需要降速）。 */
  pollIntervalMs?: number;
}

/**
 * 扫码登录平台适配器：一个平台一份协议实现。
 * 上游协议见各自文件顶部的注释（均取自 LangBot 的对应实现）。
 */
export interface QrLoginProvider {
  readonly platform: QrLoginPlatform;
  /**
   * 授权成功后本 provider 可能产出的凭据键，与渠道清单 credentialFields.key 对齐。
   * 前端按清单回填时只认清单声明过的键，所以这里必须与清单完全一致；
   * 契约测试（qr-login.contract.spec.ts）会锁住这条约束，防止两边悄悄漂移。
   */
  readonly credentialKeys: readonly string[];
  /** 拉起扫码，返回二维码内容与平台侧会话状态。 */
  start(): Promise<QrLoginProviderStart>;
  /** 同步查一次上游状态。 */
  poll(state: QrLoginState, opts: { verifyCode?: string }): Promise<QrLoginProviderPoll>;
}
