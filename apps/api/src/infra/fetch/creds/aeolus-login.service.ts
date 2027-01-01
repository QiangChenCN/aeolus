import { Injectable, Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { AeolusCredentialsService } from './aeolus-credentials.service.js';
import { randomUUID } from 'crypto';
import { describeNetError } from '../../../common/net-error.js';

/**
 * 风神（Aeolus）SSO 登录协议 —— 原 Python `aeolus_sdk/login.py` 的 Nest 移植。
 *
 * 为什么整体搬到 Node 而不是继续 spawn Python：登录是「取数」的前置能力，而取数已全部归
 * NestJS；留一个 `python -m aeolus_sdk.login` 会让 Nest 依赖 Python 运行时才能取数，
 * 与「Python 只做大计算」的边界相冲突。
 *
 * 协议（与 mozi-login.alibaba-inc.com 登录页所用 JS RSA 库逐字对齐）：
 *   [1] GET 登录页 → 若落到 preLogin2.htm 预登录页，自动 POST PreLoginAction 表单换
 *       preLoginKey 并跟随到 ssoLogin.htm → 正则取 rsaPublicKey / _sso_csrftoken_ / umidTokenId（同一会话）
 *   [2] RSA 加密账号密码：encodeURIComponent → UTF-8 字节 → 分块小端整数 → pow(m, 0x10001, n) → hex
 *   [3] POST doLogin.json → `content.type === 'redirect'` 才算成功
 *   [4] 跟随 redirectURL 完成 SSO 票据交接（同会话，状态码可能非 200）
 *   [5] 若上游要求 MFA 二次验证（落到 /mfa/mfaAuthn.htm）：挂起同一 SsoSession，
 *       由「风神设置」弹窗输入验证码后 POST rpc/mfa/doSecondAuthn.json 继续交接
 *   [6] 访问 aeolus.ele.me 取 `AEOLUS_MOZI_TOKEN`
 *
 * 与 Python 的两处**有意不同**（都更严格）：
 *   · 凭据改为**惰性读取**。Python 在 import 期就 `_load_credentials()`，凭据缺失会让
 *     「只是 import 一下」也直接抛错；这里只在真正登录时才要凭据。
 *   · 不支持 `AEOLUS_INSECURE_TLS`。Node 全局 `fetch` 无法按请求关证书校验（需要 undici
 *     Agent 依赖），且线上一直是通过校验的（探针与本服务的取数都在校验下成功）。
 */

// ───────────── 常量（与 Python 逐字一致）─────────────
const APP_NAME = 'LOGISTICS_COMPANY';
const TPL = 'mknnjrtsvw9cj96u';
const BACK_URL = `https://aeolus.ele.me?_tplCode=${TPL}`;
const PAGE_URL = `https://mozi-login.alibaba-inc.com/?APP_NAME=${APP_NAME}&BACK_URL=${encodeURIComponent(
  BACK_URL,
)}&moziAppType=${APP_NAME}`;
const LOGIN_URL = `https://mozi-login.alibaba-inc.com/rpc/login/doLogin.json?APP_NAME=${APP_NAME}&BACK_URL=${encodeURIComponent(
  BACK_URL,
)}&moziAppType=${APP_NAME}`;
const CHECK_URL = 'https://httpizza.ele.me/lpd.meepo.session/aeolus/validToken';

const UA =
  'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 ' +
  '(KHTML, like Gecko) Chrome/151.0.0.0 Safari/537.36 Edg/151.0.0.0';

const HEADERS: Record<string, string> = {
  Accept: 'application/json, text/plain, */*',
  'Accept-Language': 'zh-CN,zh;q=0.9,en;q=0.8,en-US;q=0.7',
  'Content-Type': 'application/x-www-form-urlencoded;charset=UTF-8',
  Origin: 'https://mozi-login.alibaba-inc.com',
  Referer: PAGE_URL,
  'User-Agent': UA,
  'sec-ch-ua': '"Not=A?Brand";v="99", "Microsoft Edge";v="151", "Chromium";v="151"',
  'sec-ch-ua-mobile': '?0',
  'sec-ch-ua-platform': '"Windows"',
};

/** 登录态探针请求头（与 Python `_CHECK_HEADERS` 一致）。 */
const CHECK_HEADERS: Record<string, string> = {
  Accept: 'application/json, text/plain, */*',
  Origin: 'https://aeolus.ele.me',
  Referer: 'https://aeolus.ele.me/',
  'User-Agent': UA,
};

const REQ_TIMEOUT_MS = 30_000;
const CHECK_TIMEOUT_MS = 20_000;
const MAX_REDIRECT_HOPS = 10;
/** 挂起的 MFA 会话有效期：管理员需在设置页弹窗里完成验证码输入。 */
const MFA_SESSION_TTL_MS = 10 * 60_000;
const MFA_PAGE_MARK = '/mfa/mfaAuthn.htm';
const MFA_AUTHN_URL = 'https://mozi-login.alibaba-inc.com/rpc/mfa/doSecondAuthn.json';
const MFA_REQUIRED_MSG =
  '风神登录需要 MFA 二次验证，请到「系统设置 → 风神设置」点击「验证登录」并在弹窗中输入验证码';

/** 等价于 JS `encodeURIComponent` / Python `quote(s, safe="!~*'()-._")`。 */
export function encodeURIComponentLoose(s: string): string {
  const unreserved = /[A-Za-z0-9_.\-~]/;
  const safe = "!~*'()-._";
  let out = '';
  for (const ch of s) {
    if (unreserved.test(ch) || safe.includes(ch)) {
      out += ch;
    } else {
      for (const b of Buffer.from(ch, 'utf8')) {
        out += '%' + b.toString(16).toUpperCase().padStart(2, '0');
      }
    }
  }
  return out;
}

/** 模幂（平方-乘法）。 */
function modPow(base: bigint, exp: bigint, mod: bigint): bigint {
  let r = 1n;
  let b = base % mod;
  let e = exp;
  while (e > 0n) {
    if (e & 1n) r = (r * b) % mod;
    b = (b * b) % mod;
    e >>= 1n;
  }
  return r;
}

/**
 * 复刻 JS RSA 库（Dave Koelle 版）的**无填充分块**加密 —— 不是标准 PKCS#1。
 *
 * 明文按 `chunk = 2*(numDigits-1)` 字节分块（小端整数），每块 `pow(m, e, n)`，
 * 输出 hex 左补零到 `numDigits*4` 位后拼接。任何一步偏差都会导致「服务端返回账号密码错误」，
 * 而错误信息不会告诉你原因 —— 故本函数有与 Python 的逐向量等价测试。
 */
export function rsaEncryptJs(
  plaintext: string,
  modulusHex: string,
  exponentHex = '10001',
): string {
  const e = BigInt('0x' + exponentHex);
  const n = BigInt('0x' + modulusHex);
  const nbits = n.toString(2).length;
  const numDigits = Math.floor((nbits + 15) / 16);
  const biHigh = numDigits - 1;
  const chunk = 2 * biHigh; // 每块字节数
  const blockHexLen = (biHigh + 1) * 4; // 每块输出 hex 长度

  let buf = Buffer.from(plaintext, 'utf8');
  while (buf.length % chunk !== 0) {
    buf = Buffer.concat([buf, Buffer.from([0])]);
  }

  const out: string[] = [];
  for (let i = 0; i < buf.length; i += chunk) {
    let m = 0n;
    for (let j = chunk - 1; j >= 0; j--) {
      m = (m << 8n) | BigInt(buf[i + j]);
    }
    out.push(modPow(m, e, n).toString(16).padStart(blockHexLen, '0'));
  }
  return out.join('');
}

/** 从 <input ...> 标签中按 name 取 value（属性顺序不固定）。 */
function parseInputValue(html: string, name: string): string | undefined {
  const tags = html.match(/<input\b[^>]*>/gi) ?? [];
  for (const tag of tags) {
    if (!new RegExp(`\\bname=["']${name}["']`).test(tag)) continue;
    const m = /\bvalue=["']([^"']+)["']/.exec(tag);
    if (m?.[1]) return m[1];
  }
  return undefined;
}

export interface LoginPageInfo {
  rsaPublicKey?: string;
  csrf?: string;
  umid?: string;
  /** preLogin2.htm 表单里的 umidTokenId，预登录阶段用于提交 PreLoginAction。 */
  preLoginUmid?: string;
}

/** 解析登录页（ssoLogin.htm）或预登录页（preLogin2.htm）里的协议参数。 */
export function parseLoginPage(html: string): LoginPageInfo {
  return {
    rsaPublicKey: /'rsaPublicKey'\s*:\s*'([0-9a-fA-F]+)'/.exec(html)?.[1],
    csrf: /'_sso_csrftoken_'\s*:\s*'([0-9A-Za-z]+)'/.exec(html)?.[1],
    umid: /'umidTokenId'\s*:\s*'([0-9A-Za-z]+)'/.exec(html)?.[1],
    preLoginUmid: parseInputValue(html, 'umidTokenId'),
  };
}

/** 浏览器在 preLogin2.htm 自动提交的表单（action="" 即当前页）。 */
export function buildPreLoginBody(umid: string): string {
  const fields: Record<string, string> = {
    action: 'PreLoginAction',
    event_submit_do_PreLogin: 'false',
    deviceIp: '',
    trustEnvToken: '',
    trustEnvTokenErrorInfo: '',
    caLoginKey: '',
    umidTokenId: umid,
    disableCert: 'true',
    alipayFaceMetaInfo: '',
    awscUmidToken: '',
  };
  return Object.entries(fields)
    .map(([k, v]) => `${k}=${encodeURIComponent(v)}`)
    .join('&');
}

export interface MfaPageInfo {
  authnTypes: string[];
  queryString: string;
  csrf: string;
  phone: string;
  email: string;
}

/** 解析 mfaAuthn.htm 的 window.ssoConfig（与前端 mfa_login.js 的 doSecondAuthn 调用一致）。 */
export function parseMfaPage(html: string, pageUrl = ''): MfaPageInfo {
  let search = '';
  try {
    if (pageUrl.startsWith('http')) search = new URL(pageUrl).search.replace(/^\?/, '');
  } catch {
    /* 忽略非法 URL，回退从 HTML 取 */
  }
  const typesMatch = /['"]mfaAuthnTypes['"]\s*:\s*(\[[^\]]*\]|['"]([^'"]+)['"])/.exec(html);
  let authnTypes: string[] = [];
  if (typesMatch) {
    authnTypes = typesMatch[1].startsWith('[')
      ? Array.from(typesMatch[1].matchAll(/['"]([A-Za-z0-9_]+)['"]/g), (m) => m[1])
      : [typesMatch[2]];
  }
  if (!authnTypes.length && search) {
    authnTypes = new URLSearchParams(search).get('mfaAuthnTypes')?.split(',').filter(Boolean) ?? [];
  }
  const queryString =
    search ||
    (/['"]queryString['"]\s*:\s*['"]([^'"]+)['"]/.exec(html)?.[1] ?? '').replace(/&amp;/g, '&');
  return {
    authnTypes,
    queryString,
    csrf: /['"]_sso_csrftoken_['"]\s*:\s*['"]([0-9A-Za-z]+)['"]/.exec(html)?.[1] ?? '',
    phone: /['"]phone['"]\s*:\s*['"]([^'"]+)['"]/.exec(html)?.[1] ?? '',
    email: /['"]email['"]\s*:\s*['"]([^'"]+)['"]/.exec(html)?.[1] ?? '',
  };
}

function mfaHint(info: MfaPageInfo): string {
  const mask = (s: string) => (s.length > 7 ? `${s.slice(0, 3)}****${s.slice(-4)}` : '****');
  if (info.phone) return `验证码已发送至绑定手机 ${mask(info.phone)}`;
  if (info.email) return `验证码已发送至绑定邮箱 ${mask(info.email)}`;
  return '请输入已发送至绑定手机/邮箱的验证码';
}

export type AeolusLoginStart =
  | { status: 'ok'; cookie: string }
  | { status: 'mfa'; sessionId: string; authnTypes: string[]; hint: string };

interface PendingMfa {
  session: SsoSession;
  csrf: string;
  queryString: string;
  authnTypes: string[];
  hint: string;
  createdAt: number;
}

/** 进程内挂起的 MFA 会话（保留同一 SsoSession 的 cookie jar，验证码提交后继续交接）。 */
const pendingMfa = new Map<string, PendingMfa>();

function prunePendingMfa(): void {
  const now = Date.now();
  for (const [id, p] of pendingMfa) {
    if (now - p.createdAt > MFA_SESSION_TTL_MS) pendingMfa.delete(id);
  }
}

interface JarEntry {
  value: string;
  domain: string;
}

/**
 * 简易 cookie jar + 手工跳转跟随。
 *
 * 为什么不用 `fetch` 的 `redirect: 'follow'`：SSO 的票据交接全靠**每一跳**的 `Set-Cookie`
 * （登录页 JSESSIONID → doLogin → 交接 → aeolus），而 follow 模式拿不到中间响应的头。
 * Python 侧用的是 `urllib` 的 CookieProcessor + 自动跳转，等价能力只能这样补。
 */
class SsoSession {
  private jar = new Map<string, JarEntry>();
  /** 已请求过的 URL（每跳），用于识别是否落到 MFA 二次验证页。 */
  readonly hops: string[] = [];
  /** MFA 页 HTML（若经过），供解析 window.ssoConfig。 */
  mfaPageHtml: string | undefined;

  private absorb(res: Response): void {
    const raw = (res.headers as unknown as { getSetCookie?: () => string[] }).getSetCookie?.() ?? [];
    for (const line of raw) {
      const parts = line.split(';');
      const pair = parts[0];
      const idx = pair.indexOf('=');
      if (idx <= 0) continue;
      const name = pair.slice(0, idx).trim();
      const value = pair.slice(idx + 1).trim();
      let domain = '';
      for (const attr of parts.slice(1)) {
        const eq = attr.indexOf('=');
        if (eq < 0) continue;
        if (attr.slice(0, eq).trim().toLowerCase() === 'domain') {
          domain = attr.slice(eq + 1).trim().replace(/^\./, '');
        }
      }
      if (!name) continue;
      if (value === '') continue; // 空值 = 服务端要求删除
      this.jar.set(name, { value, domain });
    }
  }

  private headerFor(url: string): string {
    const host = new URL(url).hostname;
    const out: string[] = [];
    for (const [name, e] of this.jar) {
      if (e.domain && host !== e.domain && !host.endsWith('.' + e.domain)) continue;
      out.push(`${name}=${e.value}`);
    }
    return out.join('; ');
  }

  /** 发一次请求并**手工跟随跳转**，每一跳都收 cookie。 */
  async open(url: string, init: { method?: string; body?: string } = {}): Promise<Response> {
    let current = url;
    let method = init.method ?? 'GET';
    let body = init.body;
    for (let hop = 0; hop < MAX_REDIRECT_HOPS; hop++) {
      this.hops.push(current);
      const cookie = this.headerFor(current);
      const ctrl = new AbortController();
      const timer = setTimeout(() => ctrl.abort(), REQ_TIMEOUT_MS);
      let res: Response;
      try {
        res = await fetch(current, {
          method,
          body,
          headers: { ...HEADERS, ...(cookie ? { cookie } : {}) },
          redirect: 'manual',
          signal: ctrl.signal,
        });
      } finally {
        clearTimeout(timer);
      }
      this.absorb(res);
      if (current.includes(MFA_PAGE_MARK) && res.status === 200 && !this.mfaPageHtml) {
        this.mfaPageHtml = await res.clone().text();
      }
      const loc = res.headers.get('location');
      if (res.status >= 300 && res.status < 400 && loc) {
        current = new URL(loc, current).toString();
        // 301/302/303 按浏览器语义转 GET 并丢弃 body；否则预登录 POST 的跳转会带着旧表单打到 ssoLogin.htm
        if ((res.status === 301 || res.status === 302 || res.status === 303) && method !== 'GET') {
          method = 'GET';
          body = undefined;
        }
        continue;
      }
      return res;
    }
    throw new Error(`跳转次数超过 ${MAX_REDIRECT_HOPS} 次（起始 ${url}）`);
  }

  async page(
    url: string,
    init: { method?: string; body?: string } = {},
  ): Promise<{ html: string; url: string; status: number }> {
    const res = await this.open(url, init);
    return { html: await res.text(), url: res.url || url, status: res.status };
  }

  /** 最终 cookie 头：只保留 ele.me / alibaba 域且有值的（与 Python 的过滤逐字一致）。 */
  finalCookieString(): string {
    const pairs: string[] = [];
    for (const [name, e] of this.jar) {
      if (!(e.domain.includes('ele.me') || e.domain.includes('alibaba'))) continue;
      if (e.value === '' || e.value === 'null') continue;
      pairs.push(`${name}=${e.value}`);
    }
    return pairs.join('; ');
  }

  hasCookie(name: string): boolean {
    return this.jar.has(name);
  }
}

@Injectable()
export class AeolusLoginService {
  private readonly logger = new Logger(AeolusLoginService.name);
  constructor(
    private readonly config: ConfigService,
    private readonly creds: AeolusCredentialsService,
  ) {}

  /**
   * 登录凭据：仅由「系统设置 → 风神设置」UI 维护到
   * `apps/api/runtime/aeolus_sdk/credentials.json`（已被 .gitignore 排除）。
   * 不读取任何环境变量 —— 风神账号密码只存在该文件，不落 .env。
   */
  credentials(): { account: string; password: string } {
    const d = this.creds.read();
    if (d?.account && d?.password) return d;
    throw new Error(
      '未找到风神登录凭据。请在「系统设置 → 风神设置」中保存账号密码（落盘到 ' +
        'apps/api/runtime/aeolus_sdk/credentials.json，已被 .gitignore 排除）。',
    );
  }

  /**
   * 完整 SSO 登录，返回 cookie 头字符串；若上游要求 MFA 二次认证，则抛出明确提示，
   * 由管理员在「系统设置 → 风神设置」的弹窗里完成验证（`beginLogin` + `finishMfa`）。
   */
  async login(): Promise<string> {
    // 已有待人工处理的 MFA 挑战时不再重复登录，避免后台定时重登反复触发上游短信验证码。
    prunePendingMfa();
    if (pendingMfa.size > 0) {
      throw new Error(MFA_REQUIRED_MSG);
    }
    const r = await this.beginLogin();
    if (r.status === 'mfa') {
      throw new Error(MFA_REQUIRED_MSG);
    }
    return r.cookie;
  }

  /**
   * 分段登录第一步：跑到票据交接或 MFA 挑战为止。
   *
   * `input` 是**临时凭据覆盖**（仅验证入口试登用）；账号密码都传则用它登录，否则读已保存凭据。
   * 遇到 MFA 时保留同一 `SsoSession` 到 `pendingMfa`，供 `finishMfa()` 继续交接。
   */
  async beginLogin(input?: { account?: string; password?: string }): Promise<AeolusLoginStart> {
    const override =
      input?.account && input?.password
        ? { account: input.account, password: input.password }
        : undefined;
    const { account, password } = override ?? this.credentials();
    const s = new SsoSession();

    // [1] 登录页（同一会话拿 rsaPublicKey + JSESSIONID）
    // 上游新增 preLogin2.htm 预登录：入口 302 到预登录页，浏览器自动 POST PreLoginAction
    // 表单拿到 preLoginKey 后再 302 到 ssoLogin.htm；rsaPublicKey 只在后者里。
    let page: { html: string; url: string; status: number };
    try {
      page = await s.page(PAGE_URL);
    } catch (ex) {
      throw describeNetError('登录页请求失败', ex);
    }
    let info = parseLoginPage(page.html);
    if (!info.rsaPublicKey && info.preLoginUmid) {
      try {
        // form action="" → 提交到预登录页自身；302 后自动转 GET 跟随到 ssoLogin.htm
        page = await s.page(page.url, {
          method: 'POST',
          body: buildPreLoginBody(info.preLoginUmid),
        });
      } catch (ex) {
        throw describeNetError('预登录请求失败', ex);
      }
      info = parseLoginPage(page.html);
    }
    const pub = info.rsaPublicKey;
    if (!pub) {
      throw new Error(
        `未从登录页解析到 rsaPublicKey（url=${page.url}, status=${page.status}, ` +
          `html=${page.html.slice(0, 200).replace(/\s+/g, ' ')}）`,
      );
    }
    const csrf = info.csrf ?? '';
    const umid = info.umid ?? '';

    // [2] RSA 加密账号 / 密码
    const ea = rsaEncryptJs(encodeURIComponentLoose(account), pub);
    const ep = rsaEncryptJs(encodeURIComponentLoose(password), pub);

    const body =
      `_sso_csrftoken_=${csrf}&account=${ea}&password=${ep}&loginType=ACCOUNT&namespace=buc` +
      `&isRsaPwd=true&login_maintain=true&keepLogged=false&umidTokenId=${umid}&phoneNumToken=`;

    // [3] POST doLogin.json
    let txt: string;
    try {
      const res = await s.open(LOGIN_URL, { method: 'POST', body });
      txt = await res.text();
      if (res.status >= 400) {
        throw new Error(`doLogin HTTPError ${res.status}: ${txt.slice(0, 300)}`);
      }
    } catch (ex) {
      // HTTPError 是业务语义（自行构造），原样抛出；其余为网络层错误，展开 cause 再抛。
      const m = (ex as Error).message;
      throw m.startsWith('doLogin HTTPError') ? ex : describeNetError('doLogin 请求异常', ex);
    }

    let content: Record<string, any>;
    try {
      const j = JSON.parse(txt);
      content = (j?.content ?? {}) as Record<string, any>;
    } catch {
      throw new Error('doLogin 响应解析失败: ' + txt.slice(0, 200));
    }
    if (content.type !== 'redirect' || !content?.extInfo?.redirectURL) {
      throw new Error('登录失败: ' + String(content.msg ?? txt.slice(0, 200)));
    }

    // [4] 跟随 doLogin 重定向，完成 SSO 票据交接（同会话）
    const rurl = String(content.extInfo.redirectURL);
    const rurlAbs = rurl.startsWith('http')
      ? rurl
      : 'https://mozi-login.alibaba-inc.com' + rurl;
    try {
      await s.open(rurlAbs);
    } catch (ex) {
      // 交接页状态码可能非 200，但 cookie 已在 jar 中建立；这里只可能是网络层失败，记日志备查。
      this.logger.warn(String(describeNetError('SSO 票据交接请求异常（已忽略）', ex).message));
    }

    // [5] 上游要求 MFA：挂起会话，等管理员在设置页弹窗输入验证码
    const mfaUrl = s.hops.find((u) => u.includes(MFA_PAGE_MARK));
    if (mfaUrl) {
      prunePendingMfa();
      // 重新登录会顶号旧会话，旧的 MFA 挑战一并作废。
      for (const [id, p] of pendingMfa) {
        if (p.session === s || p.createdAt < Date.now() - MFA_SESSION_TTL_MS) pendingMfa.delete(id);
      }
      const mfaInfo = parseMfaPage(s.mfaPageHtml ?? '', mfaUrl);
      const sessionId = randomUUID();
      const authnTypes = mfaInfo.authnTypes.length ? mfaInfo.authnTypes : ['SMS'];
      const hint = mfaHint(mfaInfo);
      pendingMfa.set(sessionId, {
        session: s,
        csrf: mfaInfo.csrf || csrf,
        queryString: mfaInfo.queryString,
        authnTypes,
        hint,
        createdAt: Date.now(),
      });
      this.logger.log(`风神登录触发 MFA 二次验证（session=${sessionId}, types=${authnTypes.join(',')}）`);
      return { status: 'mfa', sessionId, authnTypes, hint };
    }

    // [6] 访问 aeolus 拿 AEOLUS_MOZI_TOKEN
    try {
      await s.open(BACK_URL);
    } catch (ex) {
      // 同上：取 MOZI_TOKEN 这一跳失败会直接反映为「拿不到 token」，此处留痕便于分清网络与会话原因。
      this.logger.warn(String(describeNetError('取 AEOLUS_MOZI_TOKEN 请求异常（已忽略）', ex).message));
    }

    const cookieStr = this.assertMoziToken(s, override);
    return { status: 'ok', cookie: cookieStr };
  }

  /**
   * 触发上游发送 MFA 验证码（对应 mfa_login.js 的「获取验证码」按钮）：
   * POST rpc/sms/send_mfa_sms_code.json 或 rpc/email/send_mfa_email_code.json，
   * body 仅需 `_sso_csrftoken_`，成功标志为响应 `success === true`。
   */
  async sendMfaCode(
    sessionId: string,
    authnTypeInput?: unknown,
  ): Promise<{ ok: boolean; message?: string }> {
    prunePendingMfa();
    const pending = pendingMfa.get(sessionId);
    if (!pending) throw new Error('MFA 会话不存在或已过期，请重新点击「验证登录」');
    const authnType = (
      typeof authnTypeInput === 'string' && authnTypeInput.trim()
        ? authnTypeInput.trim()
        : pending.authnTypes[0] || 'SMS'
    ).toUpperCase();
    if (authnType === 'TOTP') return { ok: true, message: 'TOTP 动态口令无需发送验证码' };

    const endpoint =
      authnType === 'EMAIL'
        ? 'https://mozi-login.alibaba-inc.com/rpc/email/send_mfa_email_code.json'
        : 'https://mozi-login.alibaba-inc.com/rpc/sms/send_mfa_sms_code.json';
    const body = `_sso_csrftoken_=${encodeURIComponent(pending.csrf)}`;
    let txt: string;
    try {
      const res = await pending.session.open(endpoint, { method: 'POST', body });
      txt = await res.text();
      if (res.status >= 400) {
        throw new Error(`发送验证码 HTTPError ${res.status}: ${txt.slice(0, 200)}`);
      }
    } catch (ex) {
      const m = (ex as Error).message;
      throw m.startsWith('发送验证码 HTTPError') ? ex : describeNetError('发送 MFA 验证码请求异常', ex);
    }
    let j: Record<string, any>;
    try {
      j = JSON.parse(txt);
    } catch {
      throw new Error('发送验证码响应解析失败: ' + txt.slice(0, 200));
    }
    if (j?.success !== true && j?.content?.success !== true) {
      throw new Error(
        `发送验证码失败: ${String(j?.errorMsg ?? j?.msg ?? j?.content?.msg ?? txt.slice(0, 200))}`,
      );
    }
    return { ok: true };
  }

  /**
   * 分段登录第二步：用管理员输入的验证码完成 MFA，并沿 redirectURL 继续票据交接。
   * 协议与上游 `mfa_login.js` 的 `Cn()` 一致：POST rpc/mfa/doSecondAuthn.json?<queryString>
   * body `_sso_csrftoken_=&authnType=&verifyCode=`。
   */
  async finishMfa(
    sessionId: string,
    input: { verifyCode?: unknown; authnType?: unknown },
  ): Promise<string> {
    prunePendingMfa();
    const pending = pendingMfa.get(sessionId);
    if (!pending) {
      throw new Error('MFA 会话不存在或已过期，请重新点击「验证登录」');
    }
    const code = typeof input?.verifyCode === 'string' ? input.verifyCode.trim() : '';
    if (!code) throw new Error('请输入验证码');
    const authnType = (
      typeof input?.authnType === 'string' && input.authnType.trim()
        ? input.authnType.trim()
        : pending.authnTypes[0] || 'SMS'
    ).toUpperCase();

    const mfaUrl = `${MFA_AUTHN_URL}${pending.queryString ? '?' + pending.queryString : ''}`;
    const form =
      `_sso_csrftoken_=${encodeURIComponent(pending.csrf)}` +
      `&authnType=${encodeURIComponent(authnType)}` +
      `&verifyCode=${encodeURIComponent(code)}`;
    let txt: string;
    try {
      const res = await pending.session.open(mfaUrl, { method: 'POST', body: form });
      txt = await res.text();
      if (res.status >= 400) {
        throw new Error(`MFA HTTPError ${res.status}: ${txt.slice(0, 200)}`);
      }
    } catch (ex) {
      const m = (ex as Error).message;
      throw m.startsWith('MFA HTTPError') ? ex : describeNetError('MFA 认证请求异常', ex);
    }

    let content: Record<string, any>;
    try {
      const j = JSON.parse(txt);
      content = (j?.content ?? j ?? {}) as Record<string, any>;
    } catch {
      throw new Error('MFA 响应解析失败: ' + txt.slice(0, 200));
    }
    const rurl = content?.extInfo?.redirectURL;
    if (content.type !== 'redirect' || !rurl) {
      throw new Error('MFA 验证失败: ' + String(content.msg ?? txt.slice(0, 200)));
    }
    const rurlAbs = String(rurl).startsWith('http')
      ? String(rurl)
      : 'https://mozi-login.alibaba-inc.com' + String(rurl);
    try {
      await pending.session.open(rurlAbs);
    } catch (ex) {
      this.logger.warn(String(describeNetError('MFA 后票据交接请求异常（已忽略）', ex).message));
    }
    try {
      await pending.session.open(BACK_URL);
    } catch (ex) {
      this.logger.warn(String(describeNetError('MFA 后取 AEOLUS_MOZI_TOKEN 请求异常（已忽略）', ex).message));
    }
    const cookie = this.assertMoziToken(pending.session, undefined);
    pendingMfa.delete(sessionId);
    return cookie;
  }

  /** 校验最终会话确实拿到 AEOLUS_MOZI_TOKEN，否则给出可定位的报错。 */
  private assertMoziToken(s: SsoSession, override?: { account: string; password: string }): string {
    const cookieStr = s.finalCookieString();
    if (!s.hasCookie('AEOLUS_MOZI_TOKEN')) {
      throw new Error(
        `登录完成但未拿到 AEOLUS_MOZI_TOKEN（cookie=${cookieStr.slice(0, 120)}；` +
          `hops=${s.hops.map((u) => new URL(u).pathname).join(' → ')}）`,
      );
    }
    this.logger.log(
      `SSO 登录成功（凭据来源：${override ? '临时输入' : '已保存文件'}），cookie 长度 ${cookieStr.length}`,
    );
    return cookieStr;
  }

  /**
   * 登录态探针：validToken 接口。
   *   生效（HTTP 200）→ true；失效/被顶号（401）或网络异常 → false。
   */
  async checkLogin(cookie: string): Promise<boolean> {
    if (!cookie) return false;
    const ctrl = new AbortController();
    const timer = setTimeout(() => ctrl.abort(), CHECK_TIMEOUT_MS);
    try {
      const res = await fetch(CHECK_URL, {
        headers: { ...CHECK_HEADERS, cookie: cookie.trim() },
        signal: ctrl.signal,
      });
      return res.status === 200;
    } catch {
      // 网络异常：保守按失效处理，上层 ensure() 会走重登自愈
      return false;
    } finally {
      clearTimeout(timer);
    }
  }
}
