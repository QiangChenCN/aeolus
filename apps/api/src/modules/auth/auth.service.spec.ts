import { AuthService } from './auth.service';
import { AuthController } from './auth.controller';

describe('AuthService 会话寿命', () => {
  function makeService(capSeconds?: string, rememberCapSeconds?: string) {
    const config = {
      get: jest.fn((key: string) => {
        if (key === 'SESSION_CAP_SECONDS') return capSeconds;
        if (key === 'SESSION_CAP_REMEMBER_SECONDS') return rememberCapSeconds;
        return undefined;
      }),
    };
    const store = { deleteSession: jest.fn(async () => {}) };
    const service = new AuthService(config as any, store as any);
    jest.spyOn(service as any, 'loadUsers').mockReturnValue([
      { username: 'u', pw_hash: 'dummy', role: 'viewer', disabled: false },
    ]);
    jest.spyOn(service as any, 'verifyPw').mockReturnValue(true);
    jest.spyOn(service as any, 'saveUsers').mockImplementation(() => {});
    jest.spyOn(service as any, 'audit').mockImplementation(() => {});
    jest.spyOn(service as any, 'persistSessions').mockImplementation(async () => {});
    return { service, store };
  }

  afterEach(() => jest.restoreAllMocks());

  it('默认绝对上限 24h、空闲窗口 12h', () => {
    const { service } = makeService();
    const r = service.login('u', 'p', 'ip', false)!;
    const s = (service as any).sessions.get(r.token);
    expect(s.ttl).toBe(12 * 3600);
    expect(s.max_exp - s.exp).toBe(12 * 3600);
  });

  it('SESSION_CAP_SECONDS 可覆盖绝对上限', () => {
    const { service } = makeService('604800');
    const r = service.login('u', 'p', 'ip', false)!;
    const s = (service as any).sessions.get(r.token);
    expect(s.max_exp - s.exp).toBe(604800 - 12 * 3600);
  });

  it('记住我使用独立的绝对上限配置', () => {
    const { service } = makeService(undefined, '1209600');
    const r = service.login('u', 'p', 'ip', true)!;
    const s = (service as any).sessions.get(r.token);
    expect(s.ttl).toBe(7 * 24 * 3600);
    expect(s.max_exp - s.exp).toBe(1209600 - 7 * 24 * 3600);
  });

  it('滑动续期刷新空闲窗口但不越过绝对上限，越限即失效', () => {
    const { service, store } = makeService();
    const t0 = 1_000_000;
    jest.spyOn(Date, 'now').mockReturnValue(t0 * 1000);
    jest.spyOn(service as any, 'getUser').mockReturnValue({ username: 'u', role: 'viewer', disabled: false });
    (service as any).sessions.set('tok', {
      user: 'u', role: 'viewer', ip: 'ip',
      exp: t0 + 10, max_exp: t0 + 100, ttl: 50, fp: 'x',
    });

    (Date.now as jest.Mock).mockReturnValue((t0 + 5) * 1000);
    expect(service.getSession('tok')!.exp).toBe(t0 + 55);

    (Date.now as jest.Mock).mockReturnValue((t0 + 50) * 1000);
    expect(service.getSession('tok')!.exp).toBe(t0 + 100); // 被 max_exp 截住

    (Date.now as jest.Mock).mockReturnValue((t0 + 101) * 1000);
    expect(service.getSession('tok')).toBeNull();
    expect(store.deleteSession).toHaveBeenCalledWith('tok');
  });
});

describe('AuthService 菜单级可见性', () => {
  function makeService() {
    const config = { get: jest.fn(() => undefined) };
    const store = { deleteSession: jest.fn(async () => {}) };
    const service = new AuthService(config as any, store as any);
    jest.spyOn(service as any, 'saveRoles').mockImplementation(() => {});
    return service;
  }
  function setRoles(service: AuthService, roles: Record<string, any>) {
    (service as any).roles = roles;
  }

  it('旧角色未配置 menus 时保持既有行为：全部菜单按权限码收敛', () => {
    const service = makeService();
    setRoles(service, { viewer: { perms: ['view'], parents: [], builtin: true } });
    const keys = service.visibleMenuKeys('viewer');
    expect(keys).toContain('home');
    expect(keys).toContain('dash:timeout');
    expect(keys).toContain('sys:profile');
    expect(keys).toContain('sys:sources'); // perm: view
    expect(keys).not.toContain('bi'); // 需 bi:view
    expect(keys).not.toContain('sys:rbac'); // 需 admin:users
    expect(keys).not.toContain('aiAssistant'); // 需 task:run
  });

  it('显式绑定菜单后只显示已绑定且权限码满足的菜单（勾了没权限也不显示）', () => {
    const service = makeService();
    setRoles(service, {
      custom: {
        perms: ['view'],
        parents: [],
        menus: ['dash:timeout', 'sys:rbac', 'bi'],
      },
    });
    const keys = service.visibleMenuKeys('custom');
    expect(keys).toEqual(['dash:timeout']);
  });

  it('显式空菜单表示全部隐藏，与未配置的旧角色语义不同', () => {
    const service = makeService();
    setRoles(service, { custom: { perms: ['view'], parents: [], menus: [] } });
    expect(service.visibleMenuKeys('custom')).toEqual([]);
  });

  it('菜单绑定随角色继承合并', () => {
    const service = makeService();
    setRoles(service, {
      parent: { perms: ['view'], parents: [], menus: ['dash:timeout'] },
      custom: { perms: ['view'], parents: ['parent'], menus: ['dash:delivery'] },
    });
    expect(service.visibleMenuKeys('custom')).toEqual(['dash:delivery', 'dash:timeout']);
  });

  it('admin 角色始终可见全部菜单，且权限签名随菜单配置变化', () => {
    const service = makeService();
    setRoles(service, { custom: { perms: ['view'], parents: [], menus: ['home'] } });
    const sig1 = service.permsSignature('custom');
    expect(service.visibleMenuKeys('admin').length).toBeGreaterThan(10);

    (service as any).roles.custom.menus = ['home', 'dash:timeout'];
    expect(service.permsSignature('custom')).not.toBe(sig1);
  });
});

describe('AuthController 会话 Cookie', () => {
  it('signin 下发的 Cookie 不带 Max-Age / Expires', () => {
    const auth = {
      login: jest.fn(() => ({ token: 'tok', role: 'viewer', expiresIn: 43200, mustChange: false })),
      getUser: jest.fn(() => ({ avatar: null, name: null, phone: null, email: null })),
    };
    const controller = new AuthController(auth as any, {} as any);
    const res = { append: jest.fn(), setHeader: jest.fn() };

    controller.signin(
      { username: 'u', password: 'p', remember: true },
      { secure: false, headers: { cookie: '' } } as any,
      res as any,
    );

    const cookies = (res.append as jest.Mock).mock.calls.map((c: any[]) => String(c[1]));
    const session = cookies.find((c) => c.startsWith('wb_token='))!;
    expect(session).toContain('HttpOnly');
    expect(session).toContain('SameSite=Lax');
    expect(session).not.toMatch(/Max-Age|Expires/i);
  });

  it('logout 仍用 Max-Age=0 清除 Cookie', () => {
    const auth = { logout: jest.fn() };
    const controller = new AuthController(auth as any, {} as any);
    const res = { append: jest.fn(), setHeader: jest.fn() };

    controller.logout({ secure: false, headers: { cookie: '' } } as any, res as any);

    const cookies = (res.append as jest.Mock).mock.calls.map((c: any[]) => String(c[1]));
    expect(cookies.find((c) => c.startsWith('wb_token='))).toContain('Max-Age=0');
  });
});
