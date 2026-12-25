import { ForbiddenException, UnauthorizedException } from '@nestjs/common';
import { AccessGuard } from './access.guard.js';

/**
 * AccessGuard 的 API Key 路径隔离。
 *
 * 背景：BI 开放平台发放的 API Key 会注册成 kind='apikey' 的会话，
 * 它的能力边界是「只能访问 /api/v1/bi/** 开放接口」。这条限制必须盖住
 * 机器令牌豁免名单里的 @RequirePerm('self') 端点（/api/auth/me、/api/auth/profile、
 * /api/auth/dingtalk/unbind 等），否则 API Key 能读管理员资料、改个人资料、解绑钉钉。
 */
describe('AccessGuard · API Key 路径隔离', () => {
  const apiKeySession = {
    user: 'admin',
    role: 'admin',
    ip: 'bi-api-key',
    exp: Math.floor(Date.now() / 1000) + 3600,
    max_exp: Math.floor(Date.now() / 1000) + 7200,
    ttl: 3600,
    fp: 'caf1fdd5f78a',
    issued_at: Math.floor(Date.now() / 1000),
    kind: 'apikey' as const,
  };

  function makeGuard(session: unknown, perm = 'self') {
    const auth = {
      getSession: jest.fn(() => session ?? null),
      getUser: jest.fn(() => ({ username: 'admin', disabled: false, must_change: false })),
      hasPerm: jest.fn(() => true),
      auditDecision: jest.fn(),
    };
    const reflector = { get: jest.fn(() => perm) };
    const guard = new AccessGuard({ get: jest.fn(() => undefined) } as any, auth as any, reflector as any, {} as any);
    return { guard, auth };
  }

  function ctxFor(url: string, headers: Record<string, string> = {}) {
    const req: any = { url, path: url, headers, query: {}, ip: '127.0.0.1' };
    return {
      switchToHttp: () => ({ getRequest: () => req }),
      getHandler: () => () => undefined,
    } as any;
  }

  const apiKeyHeaders = { authorization: 'Bearer bi_testtoken' };

  it('API Key 访问 /api/auth/me 被拒（豁免名单内也要拦）', () => {
    const { guard, auth } = makeGuard(apiKeySession);
    expect(() => guard.canActivate(ctxFor('/api/auth/me', apiKeyHeaders))).toThrow(ForbiddenException);
    expect(auth.auditDecision).toHaveBeenCalledWith(
      'self',
      false,
      expect.stringContaining('apikey'),
      'admin',
      '127.0.0.1',
      'admin',
      'GET',
      '/api/auth/me',
    );
  });

  it('API Key 访问 /api/auth/profile 被拒（可改个人资料）', () => {
    const { guard } = makeGuard(apiKeySession);
    expect(() => guard.canActivate(ctxFor('/api/auth/profile', apiKeyHeaders))).toThrow(ForbiddenException);
  });

  it('API Key 访问 /api/auth/dingtalk/unbind 被拒（可解绑钉钉）', () => {
    const { guard } = makeGuard(apiKeySession);
    expect(() => guard.canActivate(ctxFor('/api/auth/dingtalk/unbind', apiKeyHeaders))).toThrow(ForbiddenException);
  });

  it('API Key 访问 /api/admin/sessions 被拒（管理端接口）', () => {
    const { guard } = makeGuard(apiKeySession, 'admin');
    expect(() => guard.canActivate(ctxFor('/api/admin/sessions', apiKeyHeaders))).toThrow(ForbiddenException);
  });

  it('API Key 访问 /api/v1/bi/** 开放接口放行', () => {
    const { guard } = makeGuard(apiKeySession, 'view');
    expect(guard.canActivate(ctxFor('/api/v1/bi/datasets', apiKeyHeaders))).toBe(true);
  });

  it('普通账号会话不受影响：/api/auth/me 放行', () => {
    const { guard } = makeGuard({ ...apiKeySession, kind: 'user' as const });
    expect(guard.canActivate(ctxFor('/api/auth/me', apiKeyHeaders))).toBe(true);
  });

  it('未登录访问受保护接口仍是 401，不被 API Key 分支误吞', () => {
    const { guard } = makeGuard(null);
    expect(() => guard.canActivate(ctxFor('/api/admin/sessions'))).toThrow(UnauthorizedException);
  });
});
