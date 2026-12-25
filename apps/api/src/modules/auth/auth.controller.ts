import { RequirePerm } from '../../common/decorators/require-perm.decorator.js';
import { Body, Controller, Get, HttpCode, Post, Query, Req, Res, UnauthorizedException } from '@nestjs/common';
import type { Request, Response } from 'express';
import { AuthService } from './auth.service.js';
import { CaptchaService } from './captcha.service.js';
import { PERM_CATALOG } from './permissions.js';
import { DingtalkSsoService } from './dingtalk-sso.service.js';
import { extractToken, getCookie } from '../../common/token.util.js';
import { randomBytes } from 'crypto';

// 注意：此前把 auth/* 路由挂在 @Controller('api') 下作为 /api 路由表的嵌套子路径时，
// Express5 / path-to-regexp v8 在 auth/ 静态子树下出现诡异 bug：auth/logout 这种特定静态
// POST 能匹配，而 auth/login/signin 等其它 auth/X POST 全部 404（与词/位置/方法名无关，
// xyz 这类全新路径也 404）。将其整体改到 @Controller('api/auth')（独立路由表挂到 /api/auth）
// 后问题消失。URL 路径保持 /api/auth/* 不变。详见重构记录。
@Controller('api/auth')
export class AuthController {
  constructor(
    private readonly auth: AuthService,
    private readonly ding: DingtalkSsoService,
    private readonly captchaService: CaptchaService,
  ) {}

  // 登录成功返回 200：Nest 的 @Post 默认 201，而前端 api.js login() 严格校验 200，
  // 返回 201 会让浏览器判定「登录失败」。显式改回 200（与旧 server.py 一致）。
  // 会话令牌不再由前端存取，而是后端种 HttpOnly Cookie（同源自动携带、XSS 不可读）；
  // 统一为浏览器会话 Cookie（不带 Max-Age）：关闭浏览器即失效，避免持久 Cookie 与
  // 服务端滑动窗口寿命错配（此前「记住我」Cookie 固定 7d、会话却能活到 30d）。
  // 「记住我」现在只影响服务端空闲窗口与绝对上限。
  @RequirePerm('self')
  @Post('signin')
  @HttpCode(200)
  signin(
    @Body() b: {
      username?: string;
      password?: string;
      remember?: boolean;
      captchaId?: string;
      captchaCode?: string;
    },
    @Req() req: Request,
    @Res({ passthrough: true }) res: Response,
  ) {
    const r = this.auth.loginWithFactors(
      b.username || '',
      b.password || '',
      this.ip(req),
      b.remember === true,
      { captchaId: b.captchaId, captchaCode: b.captchaCode },
    );
    // 需要图形验证码：让前端补一张码再提交（密码还没被接受）。
    if (r.status === 'captcha_required') {
      return { ok: false, error: '请输入图形验证码', captcha_required: true };
    }
    // 需要第二因子：只回票据，不种会话 Cookie。
    if (r.status === 'mfa_required') {
      return { ok: false, error: '请输入动态验证码', mfa_required: true, mfa_token: r.mfaToken };
    }
    // 管理员强制 MFA 但账号未绑定：引导去个人中心绑定。
    if (r.status === 'mfa_setup_required') {
      return { ok: false, error: '管理员要求启用双因子认证，请先完成绑定', mfa_setup_required: true };
    }
    if (r.status !== 'ok') return { ok: false, error: '用户名或密码错误' };
    this.setSessionCookie(res, r.token, req.secure);
    this.clearDshCookies(req, res);
    return {
      ok: true,
      token: r.token,
      user: b.username,
      role: r.role,
      avatar: this.auth.getUser(b.username || '')?.avatar ?? null,
      name: this.auth.getUser(b.username || '')?.name ?? null,
      phone: this.auth.getUser(b.username || '')?.phone ?? null,
      email: this.auth.getUser(b.username || '')?.email ?? null,
      expires_in: r.expiresIn,
      must_change: r.mustChange,
    };
  }

  @RequirePerm('self')
  @Post('logout')
  logout(@Req() req: Request, @Res({ passthrough: true }) res: Response) {
    this.auth.logout(extractToken(req));
    this.clearSessionCookie(res, req.secure);
    this.clearDshCookies(req, res);
    return { ok: true };
  }

  /**
   * 领取图形验证码（未登录可访问）。
   * 连续失败达到策略阈值后，登录接口会要求带上这张码（一次性、2 分钟有效）。
   */
  @RequirePerm('public')
  @Get('captcha')
  captcha(@Req() req: Request) {
    const c = this.captchaService.issue(this.ip(req));
    return { ok: true, id: c.id, svg: c.svg, expires_at: c.expiresAt };
  }

  /**
   * 登录第二阶段：把 MFA 票据 + 动态口令（或一次性恢复码）换成真正的会话。
   * 与 signin 同口径返回会话字段，前端登录流程可以无缝接续。
   */
  @RequirePerm('public')
  @Post('signin/mfa')
  @HttpCode(200)
  signinMfa(
    @Body() b: { mfa_token?: string; code?: string; remember?: boolean },
    @Req() req: Request,
    @Res({ passthrough: true }) res: Response,
  ) {
    const r = this.auth.completeMfaLogin(
      b.mfa_token || '',
      b.code || '',
      this.ip(req),
      b.remember === true,
    );
    if (r.status !== 'ok') {
      return { ok: false, error: r.status === 'failed' ? '动态验证码不正确或已失效' : '请重新登录' };
    }
    this.setSessionCookie(res, r.token, req.secure);
    this.clearDshCookies(req, res);
    const u = this.auth.getUser(r.user || '');
    return {
      ok: true,
      token: r.token,
      user: r.user,
      role: r.role,
      avatar: u?.avatar ?? null,
      name: u?.name ?? null,
      phone: u?.phone ?? null,
      email: u?.email ?? null,
      expires_in: r.expiresIn,
      must_change: r.mustChange,
    };
  }

  /** 双因子状态（仅本人）：是否已启用、是否被管理员强制、剩余恢复码数量。 */
  @RequirePerm('self')
  @Get('mfa/status')
  mfaStatus(@Req() req: Request) {
    const s = this.auth.getSession(extractToken(req));
    if (!s) throw new UnauthorizedException('请先登录');
    return { ok: true, ...this.auth.mfaStatus(s.user) };
  }

  /** 生成绑定用的 TOTP 密钥与 otpauth URI（前端渲染二维码）。 */
  @RequirePerm('self')
  @Post('mfa/setup')
  @HttpCode(200)
  mfaSetup(@Req() req: Request) {
    const s = this.auth.getSession(extractToken(req));
    if (!s) throw new UnauthorizedException('请先登录');
    try {
      return { ok: true, ...this.auth.mfaSetup(s.user) };
    } catch (e) {
      return { ok: false, error: (e as Error).message };
    }
  }

  /** 校验动态口令并启用双因子：返回一次性恢复码（明文仅此一次）。 */
  @RequirePerm('self')
  @Post('mfa/enable')
  @HttpCode(200)
  mfaEnable(@Body() b: { code?: string }, @Req() req: Request) {
    const s = this.auth.getSession(extractToken(req));
    if (!s) throw new UnauthorizedException('请先登录');
    try {
      const r = this.auth.mfaEnable(s.user, b.code || '');
      return { ok: true, recovery_codes: r.recoveryCodes };
    } catch (e) {
      return { ok: false, error: (e as Error).message };
    }
  }

  /** 关闭双因子：需提供动态口令（或恢复码）确认本人操作。 */
  @RequirePerm('self')
  @Post('mfa/disable')
  @HttpCode(200)
  mfaDisable(@Body() b: { code?: string }, @Req() req: Request) {
    const s = this.auth.getSession(extractToken(req));
    if (!s) throw new UnauthorizedException('请先登录');
    try {
      this.auth.mfaDisable(s.user, b.code || '');
      return { ok: true };
    } catch (e) {
      return { ok: false, error: (e as Error).message };
    }
  }

  /** 重新生成恢复码（旧码作废）：需动态口令确认。 */
  @RequirePerm('self')
  @Post('mfa/recovery-codes')
  @HttpCode(200)
  mfaRecoveryCodes(@Body() b: { code?: string }, @Req() req: Request) {
    const s = this.auth.getSession(extractToken(req));
    if (!s) throw new UnauthorizedException('请先登录');
    try {
      const r = this.auth.mfaRegenerateRecoveryCodes(s.user, b.code || '');
      return { ok: true, recovery_codes: r.recoveryCodes };
    } catch (e) {
      return { ok: false, error: (e as Error).message };
    }
  }

  /** 无会话也可访问（前端据此决定是否跳登录页）；返回当前有效权限点。 */
  @RequirePerm('self')
  @Get('me')
  me(@Req() req: Request) {
    const s = this.auth.getSession(extractToken(req));
    if (!s) return { authenticated: false, error: 'unauthorized' };
    return {
      authenticated: true,
      user: s.user,
      role: s.role,
      avatar: this.auth.getUser(s.user)?.avatar ?? null,
      name: this.auth.getUser(s.user)?.name ?? null,
      phone: this.auth.getUser(s.user)?.phone ?? null,
      email: this.auth.getUser(s.user)?.email ?? null,
      dingtalk_bound: !!this.auth.getUser(s.user)?.dingtalk_unionid,
      perms: [...this.auth.effectivePerms(s.role)],
      // 菜单级可见性结果（已与权限码取交集），前端只据此收敛侧栏/路由，不做安全判断
      menus: this.auth.visibleMenuKeys(s.role),
      perms_sig: this.auth.permsSignature(s.role),
      catalog: PERM_CATALOG,
      must_change: !!this.auth.getUser(s.user)?.must_change,
    };
  }

  /** 前端探测：钉钉登录是否启用 + corpId + OAuth 授权地址（公开，用于决定是否渲染钉钉登录）。 */
  @RequirePerm('self')
  @Get('dingtalk/config')
  dingtalkConfig(@Query('view') view: string, @Req() req: Request, @Res({ passthrough: true }) res: Response) {
    // 每次取授权地址都生成一次性 state 并写 HttpOnly Cookie，回调时比对，防登录 CSRF
    const state = randomBytes(16).toString('hex');
    const parts = [
      `wb_dtstate=${state}`, 'Path=/', 'HttpOnly', 'SameSite=Lax', 'Max-Age=600',
    ];
    if (req.secure) parts.push('Secure');
    // 记录发起端：浏览器 OAuth 回调后跳回对应前端（桌面端 /m/ 之外的根路径，或移动端 /m/）。
    // 仅接受白名单值，避免该 Cookie 被当成开放重定向参数。
    const viewParts = [
      `wb_dtview=${view === 'mobile' ? 'mobile' : 'desktop'}`, 'Path=/', 'SameSite=Lax', 'Max-Age=600',
    ];
    if (req.secure) viewParts.push('Secure');
    res.setHeader('Set-Cookie', [parts.join('; '), viewParts.join('; ')]);
    return this.ding.getPublicConfig(state, req);
  }

  /**
   * 个人中心「绑定钉钉」入口：与登录扫码复用同一个 OAuth 回调地址（不改钉钉后台配置），
   * 但要求已登录会话，并用 wb_dtbindmode=profile 标记这次授权是「给当前账号绑钉钉」，
   * 而非「钉钉登录」。回调据此把 unionid 直接绑到当前会话用户并跳回个人中心。
   */
  @RequirePerm('self')
  @Get('dingtalk/bind-url')
  dingtalkBindUrl(@Query('view') view: string, @Req() req: Request, @Res({ passthrough: true }) res: Response) {
    if (!this.ding.isEnabled()) return { ok: false, error: '钉钉登录未启用' };
    if (!this.auth.getSession(extractToken(req))) throw new UnauthorizedException('请先登录');
    const state = randomBytes(16).toString('hex');
    // 与登录一致：记录发起端，回调据此把结果送回桌面个人中心或移动端「我」页。
    const fromMobile = view === 'mobile';
    const base = ['Path=/', 'HttpOnly', 'SameSite=Lax', 'Max-Age=600'];
    const viewBase = ['Path=/', 'SameSite=Lax', 'Max-Age=600'];
    const secure = req.secure ? ['Secure'] : [];
    res.setHeader('Set-Cookie', [
      [`wb_dtstate=${state}`, ...base, ...secure].join('; '),
      [`wb_dtbindmode=profile`, ...base, ...secure].join('; '),
      [`wb_dtview=${fromMobile ? 'mobile' : 'desktop'}`, ...viewBase, ...secure].join('; '),
    ]);
    return { ok: true, authorizeUrl: this.ding.getPublicConfig(state, req).authorizeUrl };
  }

  /** 设置页读取钉钉 SSO 配置（脱敏；appSecret 不返回明文）。需 admin:sso。 */
  @RequirePerm('admin:sso')
  @Get('dingtalk/sso-config')
  dingtalkSsoConfig(@Req() req: Request) {
    return { ok: true, config: this.ding.getSettingsConfig(req) };
  }

  /** 设置页保存钉钉 SSO 配置（持久化到 apps/api/runtime/.dingtalk_sso.json）。需 admin:sso。 */
  @RequirePerm('admin:sso')
  @Post('dingtalk/sso-config')
  @HttpCode(200)
  dingtalkSsoSave(@Body() b: Record<string, any>) {
    try {
      this.ding.saveSettingsConfig({
        enabled: b?.enabled === undefined ? undefined : b.enabled === true || b.enabled === 'true' || b.enabled === '1',
        appKey: String(b?.appKey ?? ''),
        appSecret: String(b?.appSecret ?? ''),
        corpId: String(b?.corpId ?? ''),
        frontendUrl: String(b?.frontendUrl ?? ''),
      });
      return { ok: true };
    } catch (e) {
      return { ok: false, error: (e as Error).message };
    }
  }

  /**
   * 钉钉工作台内 JSAPI 免登：前端 `dd.getAuthCode` 取 authCode 后调用。
   * 成功返回 token（前端改用 X-Token 头携带，绕开 iframe 第三方 Cookie 限制）；
   * 同源也顺手种上 Cookie 作为兜底。未绑定返回 needBind（带 unionid 供管理员绑定）。
   */
  @RequirePerm('self')
  @Post('dingtalk/jsapi')
  @HttpCode(200)
  async dingtalkJsapi(
    @Body() b: { authCode?: string },
    @Req() req: Request,
    @Res({ passthrough: true }) res: Response,
  ) {
    if (!this.ding.isEnabled()) return { ok: false, error: '钉钉登录未启用' };
    if (!b.authCode) return { ok: false, error: '缺少 authCode' };
    try {
      const id = await this.ding.exchangeJsapiCode(b.authCode);
      const r = this.auth.resolveDingtalkUser(id.unionid, id.name || '', this.ip(req), false);
      if ('needBind' in r) {
        // 只下发一次性绑定凭证，绝不把 unionid 交给前端作为绑定依据
        const bindToken = this.auth.createDingtalkBind(r.unionid, r.name);
        return { ok: false, needBind: true, bindToken, name: r.name };
      }
      this.setSessionCookie(res, r.token, req.secure);
      this.clearDshCookies(req, res);
      return { ok: true, token: r.token, user: r.user, role: r.role, avatar: this.auth.getUser(r.user)?.avatar ?? null, expires_in: r.expiresIn };
    } catch (e) {
      return { ok: false, error: (e as Error).message };
    }
  }

  /**
   * 浏览器独立访问的钉钉 OAuth2 回跳：钉钉授权后带 code 跳转至此。
   * 换取身份 → 解析本地账号 → 种会话 Cookie → 跳转前端首页（cookie 同源自动携带）。
   * 未绑定则跳转登录页并带 unionid 提示。
   */
  @RequirePerm('self')
  @Get('dingtalk/oauth-callback')
  async dingtalkOauthCallback(
    @Query('code') code: string,
    @Query('state') state: string,
    @Req() req: Request,
    @Res() res: Response,
  ) {
    // state 校验：必须与我们签发并写入 HttpOnly Cookie 的值一致
    const expectedState = getCookie(req, 'wb_dtstate');
    const fromMobile = getCookie(req, 'wb_dtview') === 'mobile';
    // 个人中心「绑定钉钉」发起的授权：回调后把钉钉身份绑到当前会话账号，而不是走登录。
    const bindMode = getCookie(req, 'wb_dtbindmode') === 'profile';
    res.setHeader('Set-Cookie', [
      'wb_dtstate=; Path=/; HttpOnly; SameSite=Lax; Max-Age=0',
      'wb_dtview=; Path=/; SameSite=Lax; Max-Age=0',
      'wb_dtbindmode=; Path=/; HttpOnly; SameSite=Lax; Max-Age=0',
    ]);
    this.clearDshCookies(req, res);
    // 失败 / 未绑定回到发起端的登录页：桌面端 /login，移动端 uni-app（H5 已改 history 路由）。
    const loginUrl = (kind: string, extra = '') => {
      const q = 'dingtalk=' + encodeURIComponent(kind) + (extra ? '&' + extra : '');
      return fromMobile ? `/m/pages/login/index?${q}` : `/login?${q}`;
    };
    // 绑定模式回到个人中心（绑定成功/失败都在这里提示，不经过登录页）。
    // 用 frontendUrl 拼绝对地址：回调落在 API 域名（8787），需明确跳回前端站点。
    // 移动端 uni-app H5 的「我」页是 /m/pages/me/index。
    const profileUrl = (kind: string, extra = '') => {
      const q = 'dtbind=' + encodeURIComponent(kind) + (extra ? '&' + extra : '');
      const base = this.ding.frontendUrl(req).replace(/\/+$/, '');
      const path = fromMobile ? '/m/pages/me/index' : '/settings/profile';
      return (base ? base : '') + path + '?' + q;
    };
    const session = this.auth.getSession(extractToken(req));
    if (!expectedState || !state || state !== expectedState) {
      res.redirect(bindMode ? profileUrl('error', 'msg=' + encodeURIComponent('授权状态校验失败，请重试')) : loginUrl('error', 'msg=' + encodeURIComponent('授权状态校验失败，请重新发起登录')));
      return;
    }
    if (!this.ding.isEnabled()) {
      res.redirect(bindMode ? profileUrl('error', 'msg=' + encodeURIComponent('钉钉登录未启用')) : loginUrl('disabled'));
      return;
    }
    if (!code) {
      res.redirect(bindMode ? profileUrl('error') : loginUrl('error'));
      return;
    }
    try {
      const id = await this.ding.exchangeOauthCode(code);
      if (bindMode) {
        if (!session) {
          res.redirect(loginUrl('error', 'msg=' + encodeURIComponent('登录已失效，请重新登录后再绑定')));
          return;
        }
        // 直接绑到当前会话账号；unionid 被别人占用时 bindDingtalk 会抛错，落到下面的 catch。
        this.auth.bindDingtalk(session.user, id.unionid);
        res.redirect(profileUrl('success'));
        return;
      }
      const r = this.auth.resolveDingtalkUser(id.unionid, id.name || '', this.ip(req), false);
      if ('needBind' in r) {
        const bindToken = this.auth.createDingtalkBind(r.unionid, r.name);
        res.redirect(loginUrl('needbind', 'bindToken=' + encodeURIComponent(bindToken)));
        return;
      }
      this.setSessionCookie(res, r.token, req.secure);
      const base = this.ding.frontendUrl(req).replace(/\/+$/, '');
      const home = fromMobile ? '/m/' : '/';
      res.redirect(base ? base + home : home);
    } catch (e) {
      const msg = 'msg=' + encodeURIComponent((e as Error).message);
      res.redirect(bindMode ? profileUrl('error', msg) : loginUrl('error', msg));
    }
  }

  /**
   * 绑定钉钉身份到本地账号：要求已登录会话。
   * 管理员（admin:users）可绑定任意 username；普通用户只能绑定自己（忽略传入 username）。
   */
  @RequirePerm('self')
  @Post('dingtalk/bind')
  @HttpCode(200)
  dingtalkBind(@Body() b: { username?: string; bindToken?: string }, @Req() req: Request) {
    const s = this.auth.getSession(extractToken(req));
    if (!s) throw new UnauthorizedException('请先登录');
    // unionid 只能来自服务端经钉钉验证后签发的一次性凭证，不接受客户端自报
    const identity = this.auth.consumeDingtalkBind(b.bindToken);
    if (!identity) return { ok: false, error: '绑定凭证无效或已过期，请重新通过钉钉登录发起绑定' };
    const username = this.auth.hasPerm(s.role, 'admin:users') ? b.username || s.user : s.user;
    this.auth.bindDingtalk(username, identity.unionid);
    return { ok: true };
  }

  /**
   * 自助解绑：仅解除「当前会话用户自己」的钉钉绑定，忽略任何传入 username，
   * 避免普通用户借机解绑他人。管理员的强制解绑仍走 admin/user/dingtalk-unbind。
   */
  @RequirePerm('self')
  @Post('dingtalk/unbind')
  @HttpCode(200)
  dingtalkUnbindSelf(@Req() req: Request) {
    const s = this.auth.getSession(extractToken(req));
    if (!s) throw new UnauthorizedException('请先登录');
    this.auth.bindDingtalk(s.user, '');
    return { ok: true };
  }

  /**
   * 修改个人头像：仅允许修改「当前登录用户自己」的头像（用户名取自会话，不接受外部传入）。
   * 头像以 data URI 形式提交，由 AuthService.updateAvatar 校验格式与体积。
   */
  @RequirePerm('self')
  @Post('avatar')
  @HttpCode(200)
  setAvatar(@Body() b: { avatar?: string }, @Req() req: Request) {
    const s = this.auth.getSession(extractToken(req));
    if (!s) throw new UnauthorizedException('请先登录');
    try {
      const avatar = this.auth.updateAvatar(s.user, b.avatar || '');
      return { ok: true, avatar };
    } catch (e) {
      return { ok: false, error: (e as Error).message };
    }
  }

  /**
   * 更新个人资料（姓名 / 手机号 / 邮箱）：仅允许修改「当前登录用户自己」，用户名取自会话。
   * 手机号经 AuthService.assertPhone 校验、邮箱经 assertEmail 校验；
   * 角色、禁用等管理字段不可在此修改。
   */
  @RequirePerm('self')
  @Post('profile')
  @HttpCode(200)
  setProfile(@Body() b: { name?: string; phone?: string; email?: string }, @Req() req: Request) {
    const s = this.auth.getSession(extractToken(req));
    if (!s) throw new UnauthorizedException('请先登录');
    try {
      this.auth.updateProfile(s.user, b.name, b.phone, b.email);
      const u = this.auth.getUser(s.user);
      return { ok: true, name: u?.name ?? null, phone: u?.phone ?? null, email: u?.email ?? null };
    } catch (e) {
      return { ok: false, error: (e as Error).message };
    }
  }

  private ip(req: Request): string {
    // 反向代理场景下 X-Forwarded-For 首段才是真实客户端 IP；与 admin.controller 的取法保持一致。
    const fwd = String(req.headers['x-forwarded-for'] || '').split(',')[0].trim();
    return fwd || (req.ip as string) || req.socket?.remoteAddress || '';
  }

  private setSessionCookie(res: Response, token: string, secure: boolean) {
    // 不设 Max-Age / Expires：会话 Cookie 随浏览器关闭而清除；「记住我」只影响
    // 服务端空闲窗口（见 AuthService），不再承诺跨浏览器重启保留登录。
    const parts = [`wb_token=${encodeURIComponent(token)}`, 'Path=/', 'HttpOnly', 'SameSite=Lax'];
    if (secure) parts.push('Secure');
    // append 而非 setHeader：OAuth 回调需要同时清除一次性 state / view Cookie，
    // 用 setHeader 会把已设置的清除头覆盖掉。
    res.append('Set-Cookie', parts.join('; '));
  }

  private clearSessionCookie(res: Response, secure: boolean) {
    const parts = ['wb_token=', 'Path=/', 'HttpOnly', 'SameSite=Lax', 'Max-Age=0'];
    if (secure) parts.push('Secure');
    // append 而非 setHeader：与 clearDshCookies / setSessionCookie 共存时不能互相覆盖。
    res.append('Set-Cookie', parts.join('; '));
  }

  /**
   * DSH WebUI 的签名 cookie 经代理改写为 Path=/ai-official/，有效期 30 天。
   * Aeolus 不清理它时，同一浏览器换账号会直接继承上一个账号的 DSH 会话。
   * 登录/登出时按前缀清掉，让每个账号拿到独立的 DSH 会话（文件与插件配置仍共享）。
   */
  private clearDshCookies(req: Request, res: Response): void {
    const raw = req.headers.cookie || '';
    for (const part of raw.split(';')) {
      const idx = part.indexOf('=');
      if (idx < 0) continue;
      const name = part.slice(0, idx).trim();
      if (!/^dsh-auth-[A-Za-z0-9_-]+$/.test(name)) continue;
      const cleared = [
        `${name}=`,
        'Path=/ai-official/',
        'HttpOnly',
        'SameSite=Strict',
        'Max-Age=0',
      ];
      if (req.secure) cleared.push('Secure');
      res.append('Set-Cookie', cleared.join('; '));
    }
  }
}
