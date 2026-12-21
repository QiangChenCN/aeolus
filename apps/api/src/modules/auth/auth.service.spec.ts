import { AuthService } from './auth.service';
import { AuthController } from './auth.controller';
import { ALL_PERMS } from './permissions';
import { ACTION_PERMS, MENU_CATALOG, MENU_LEAVES } from './menu-catalog';

describe('菜单按钮权限项', () => {
  it('所有 action.perm 都指向存在的权限码', () => {
    for (const perm of ACTION_PERMS) expect(ALL_PERMS.has(perm)).toBe(true);
  });

  it('按钮目录覆盖全部权限码，角色弹窗可移除独立权限点页签', () => {
    expect([...ACTION_PERMS].sort()).toEqual([...ALL_PERMS].sort());
  });

  it('服务质量菜单含查看/刷新/自动刷新三项，且自动刷新为独立权限码', () => {
    const sq = MENU_LEAVES.find((n) => n.key === 'dash:serviceQuality')!;
    expect(sq.actions?.map((a) => a.perm).sort()).toEqual(['data:auto-refresh', 'data:refresh', 'view']);
  });

  it('按钮权限项只挂在叶子菜单上', () => {
    for (const n of MENU_CATALOG) {
      if (n.children?.length) expect(n.actions).toBeUndefined();
    }
  });

  it('本次补齐的刷新/清空/管理按钮已进入目录', () => {
    const byKey = new Map(MENU_LEAVES.map((n) => [n.key, n]));
    expect(byKey.get('dash:attendPeriod')?.actions?.some((a) => a.perm === 'data:refresh')).toBe(true);
    expect(byKey.get('work:history')?.actions?.some((a) => a.key === 'clear' && a.perm === 'task:run')).toBe(true);
    expect(byKey.get('sys:rbac-users')?.actions?.some((a) => a.perm === 'admin:users')).toBe(true);
    expect(byKey.get('sys:integrations')?.actions?.some((a) => a.perm === 'admin:bot')).toBe(true);
    expect(byKey.get('work:history')?.actions?.some((a) => a.perm === 'file:read')).toBe(true);
    expect(byKey.get('tools:groups')?.actions?.some((a) => a.perm === 'groups:write')).toBe(true);
    expect(byKey.get('hr:org')?.actions?.some((a) => a.perm === 'admin:data-perm')).toBe(true);
    for (const key of ['hr:riders', 'hr:staff', 'hr:positions']) {
      expect(byKey.get(key)?.actions?.some((a) => a.perm === 'config:write')).toBe(true);
    }
  });
});

describe('内置角色初始化与继承迁移', () => {
  function makeService(loadRoles = async () => null) {
    const store = {
      loadUsers: jest.fn(async () => []),
      loadRoles: jest.fn(loadRoles),
      loadPolicy: jest.fn(async () => null),
      saveUsers: jest.fn(async () => {}),
      saveRoles: jest.fn(async () => {}),
      savePolicy: jest.fn(async () => {}),
      deleteSession: jest.fn(async () => {}),
    };
    const config = { get: jest.fn(() => undefined) };
    return { service: new AuthService(config as any, store as any), store };
  }

  it('只有 admin 是内置角色，operator/viewer 作为普通种子角色可编辑', async () => {
    const { service } = makeService();
    await (service as any).ensureBootstrap();
    const roles = service.listRoles();
    expect(roles.filter((r) => r.builtin).map((r) => r.name)).toEqual(['admin']);
    expect(roles.find((r) => r.name === 'operator')).toMatchObject({ builtin: false, locked: false });
  });

  it('all 角色在角色列表里仍下发全部生效权限，显式权限保持为空', async () => {
    const { service } = makeService();
    await (service as any).ensureBootstrap();
    const admin = service.listRoles().find((r) => r.name === 'admin')!;
    expect(admin.perms).toEqual([...ALL_PERMS].sort());
    expect(admin.explicit_perms).toEqual([]);
  });

  it('旧继承数据启动时展开为自身权限/菜单，并清除 parents 与内置标记', async () => {
    const { service, store } = makeService(async () => ({
      admin: { perms: [], builtin: true, locked: true, all: true },
      operator: { perms: ['task:run'], parents: ['viewer'], builtin: true, menus: ['dash:timeout'] },
      viewer: { perms: ['view'], builtin: true, menus: ['home'] },
    }));
    await (service as any).ensureBootstrap();

    const roles = (service as any).roles;
    expect(roles.operator.perms.sort()).toEqual(['task:run', 'view']);
    expect(roles.operator.menus.sort()).toEqual(['dash:timeout', 'home']);
    expect(roles.operator.parents).toBeUndefined();
    expect(roles.viewer.parents).toBeUndefined();
    expect(roles.operator.builtin).toBe(false);
    expect(roles.viewer.builtin).toBe(false);
    expect(store.saveRoles).toHaveBeenCalledTimes(1);
  });

  it('未配置 menus 的角色迁移后仍保持“跟随权限点”，不写成显式全集', async () => {
    const { service } = makeService(async () => ({
      viewer: { perms: ['view'], parents: [] },
    }));
    await (service as any).ensureBootstrap();
    expect(service.listRoles().find((r) => r.name === 'viewer')?.explicit_menus).toBeNull();
  });

  it('删除普通角色后 loadRoles 不会重新补齐', async () => {
    const { service } = makeService();
    await (service as any).ensureBootstrap();
    service.deleteRole('viewer');
    expect(service.loadRoles().viewer).toBeUndefined();
  });
});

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
    setRoles(service, { viewer: { perms: ['view'], builtin: true } });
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
        menus: ['dash:timeout', 'sys:rbac', 'bi'],
      },
    });
    const keys = service.visibleMenuKeys('custom');
    expect(keys).toEqual(['dash:timeout']);
  });

  it('显式空菜单表示全部隐藏，与未配置的旧角色语义不同', () => {
    const service = makeService();
    setRoles(service, { custom: { perms: ['view'], menus: [] } });
    expect(service.visibleMenuKeys('custom')).toEqual([]);
  });

  it('运行期菜单只取自身配置，不再按 parents 合并', () => {
    const service = makeService();
    setRoles(service, {
      parent: { perms: ['view'], menus: ['dash:timeout'] },
      custom: { perms: ['view'], parents: ['parent'], menus: ['dash:delivery'] },
    });
    expect(service.visibleMenuKeys('custom')).toEqual(['dash:delivery']);
  });

  it('updateRole(menus=null) 清除菜单配置，回到跟随权限点（区别于 [] 全隐藏）', () => {
    const service = makeService();
    setRoles(service, { custom: { perms: ['view'], menus: ['dash:timeout'] } });
    expect(service.visibleMenuKeys('custom')).toEqual(['dash:timeout']);

    service.updateRole('custom', undefined, null);
    expect((service as any).roles.custom.menus).toBeUndefined();
    // 回到未配置后，菜单由权限码收敛：view 角色可见 view 相关菜单，不再只有 dash:timeout
    const keys = service.visibleMenuKeys('custom');
    expect(keys).toContain('sys:sources');
    expect(keys.length).toBeGreaterThan(1);

    // 显式 [] 仍表示全隐藏
    service.updateRole('custom', undefined, []);
    expect(service.visibleMenuKeys('custom')).toEqual([]);
  });

  it('admin 角色始终可见全部菜单，且权限签名随菜单配置变化', () => {
    const service = makeService();
    setRoles(service, { custom: { perms: ['view'], menus: ['home'] } });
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



describe('密码策略规则（validatePassword / setPolicy / 过期 / 锁定 / 防复用）', () => {
  function makeService(opts: { users?: any[]; policy?: any } = {}) {
    const store = {
      loadUsers: jest.fn(async () => []),
      loadRoles: jest.fn(async () => null),
      loadPolicy: jest.fn(async () => opts.policy || null),
      saveUsers: jest.fn(async () => {}),
      saveRoles: jest.fn(async () => {}),
      savePolicy: jest.fn(async () => {}),
      saveSessions: jest.fn(async () => {}),
      deleteSession: jest.fn(async () => {}),
      appendAudit: jest.fn(async () => {}),
    };
    const config = { get: jest.fn(() => undefined) };
    const service = new AuthService(config as any, store as any);
    (service as any).users = opts.users ? [...opts.users] : [];
    return { service, store };
  }

  it('validatePassword 覆盖长度/大小写/数字/符号', () => {
    const { service } = makeService();
    service.setPolicy({
      min_length: 8, max_length: 16, require_upper: true, require_lower: true,
      require_digit: true, require_symbol: true, breach_check: false,
    });
    expect(service.validatePassword('Abc1!xyz')[0]).toBe(true);
    expect(service.validatePassword('abc1!xyz')[0]).toBe(false); // 缺大写
    expect(service.validatePassword('ABC1!XYZ')[0]).toBe(false); // 缺小写
    expect(service.validatePassword('Abcde!xyz')[0]).toBe(false); // 缺数字
    expect(service.validatePassword('Abc12345')[0]).toBe(false);  // 缺符号
    expect(service.validatePassword('Abc1!')[0]).toBe(false);     // 过短
    expect(service.validatePassword('Abc1!xyzABCDEFGHIJ')[0]).toBe(false); // 过长
  });

  it('validatePassword 拦截常见弱口令', () => {
    const { service } = makeService();
    service.setPolicy({ min_length: 6, require_digit: false, require_symbol: false, breach_check: true });
    expect(service.validatePassword('123456')[0]).toBe(false);
    expect(service.validatePassword('Abcd12')[0]).toBe(true);
  });

  it('setPolicy 拒绝未知字段、归一化数值、校验 min<=max', () => {
    const { service, store } = makeService();
    expect(() => service.setPolicy({ unknown_field: 1 })).toThrow('未知策略字段');
    expect(() => service.setPolicy({ min_length: 20, max_length: 10 })).toThrow('最小长度不能大于最大长度');
    const p = service.setPolicy({ min_length: 12, lockout_attempts: 3, max_age_days: 30 });
    expect(p.min_length).toBe(12);
    expect(p.lockout_attempts).toBe(3);
    expect(p.max_age_days).toBe(30);
    expect(store.savePolicy).toHaveBeenCalled();
  });

  it('登录连续失败达到阈值后锁定账号', () => {
    const hash = 'dummy'; // 锁定判定发生在校验密码前，用伪造哈希即可
    const { service } = makeService({ users: [{ username: 'u', pw_hash: hash, role: 'viewer', created_at: '2026-01-01 00:00:00' }] });
    service.setPolicy({ lockout_attempts: 2, lockout_minutes: 15 });
    expect(service.login('u', 'wrong1', '127.0.0.1')).toBeNull();
    expect(service.login('u', 'wrong2', '127.0.0.1')).toBeNull();
    // 第三次即使密码正确也因锁定失败
    const { service: s2 } = makeService({ users: [{ username: 'u', pw_hash: (service as any).hashPw('correct123'), role: 'viewer', locked_until: Date.now() / 1000 + 600 }] });
    expect(s2.login('u', 'correct123', '127.0.0.1')).toBeNull();
  });

  it('max_age_days 到期后登录标记 mustChange，改密后清除', () => {
    const old = new Date(Date.now() - 40 * 86400000).toISOString().slice(0, 19).replace('T', ' ');
    const hash = 'dummy';
    const { service } = makeService({ users: [{ username: 'u', pw_hash: hash, role: 'viewer', created_at: old, pw_changed_at: old }] });
    service.setPolicy({ max_age_days: 30, min_length: 6, require_digit: false, require_symbol: false, breach_check: false });
    // 直接把 pw_hash 换成正确密码的哈希以走通密码校验
    (service as any).users[0].pw_hash = (service as any).hashPw('oldpass1');
    const r = service.login('u', 'oldpass1', '127.0.0.1')!;
    expect(r.mustChange).toBe(true);
    service.resetPassword('u', 'newpass2');
    expect((service as any).users[0].must_change).toBe(false);
  });

  it('prevent_reuse 阻止复用最近 N 次密码', () => {
    const { service } = makeService();
    const h1 = (service as any).hashPw('pass1111');
    const h2 = (service as any).hashPw('pass2222');
    (service as any).users = [{ username: 'u', pw_hash: h2, role: 'viewer', pw_history: [h1, h2] }];
    service.setPolicy({ min_length: 6, require_digit: false, require_symbol: false, breach_check: false, prevent_reuse: 3 });
    expect(() => service.resetPassword('u', 'pass1111')).toThrow('最近 3 次');
    expect(() => service.resetPassword('u', 'pass3333')).not.toThrow();
  });

  it('getPolicy 暴露 allow_paste 供自助改密页禁用粘贴', () => {
    const { service } = makeService();
    service.setPolicy({ allow_paste: false });
    expect(service.getPolicy().allow_paste).toBe(false);
  });
});

describe('BI API Key 会话隔离与撤销', () => {
  function makeService() {
    const store = {
      loadUsers: jest.fn(async () => []),
      loadRoles: jest.fn(async () => null),
      loadPolicy: jest.fn(async () => null),
      saveUsers: jest.fn(async () => {}),
      saveRoles: jest.fn(async () => {}),
      savePolicy: jest.fn(async () => {}),
      saveSessions: jest.fn(async () => {}),
      deleteSession: jest.fn(async () => {}),
      appendAudit: jest.fn(async () => {}),
    };
    const config = { get: jest.fn(() => undefined) };
    const service = new AuthService(config as any, store as any);
    (service as any).users = [{ username: 'owner', pw_hash: 'x', role: 'admin' }];
    return { service, store };
  }

  it('API Key 会话标记 kind=apikey，便于网关按路径隔离', () => {
    const { service } = makeService();
    service.issueApiKeySession('bi_abc', 'owner', 'admin', 3600);
    const s = service.getSession('bi_abc')!;
    expect(s.kind).toBe('apikey');
    expect(s.role).toBe('admin');
  });

  it('按完整 key_hash 撤销能命中只存 12 位指纹的会话', () => {
    const { service } = makeService();
    const token = 'bi_abc';
    service.issueApiKeySession(token, 'owner', 'admin', 3600);
    const full = require('node:crypto').createHash('sha256').update(token).digest('hex');
    expect(full.length).toBe(64);
    service.revokeSessionByFingerprint(full);
    expect(service.getSession(token)).toBeNull();
  });

  it('撤销不误伤其它会话', () => {
    const { service } = makeService();
    service.issueApiKeySession('bi_abc', 'owner', 'admin', 3600);
    service.issueApiKeySession('bi_xyz', 'owner', 'admin', 3600);
    const full = require('node:crypto').createHash('sha256').update('bi_abc').digest('hex');
    service.revokeSessionByFingerprint(full);
    expect(service.getSession('bi_abc')).toBeNull();
    expect(service.getSession('bi_xyz')).not.toBeNull();
  });
});

describe('登录审计记录客户端 IP', () => {
  it('登录成功 / 失败都把 IP 写入 rbac_audit', () => {
    const store = {
      loadUsers: jest.fn(async () => []),
      loadRoles: jest.fn(async () => null),
      loadPolicy: jest.fn(async () => null),
      saveUsers: jest.fn(async () => {}),
      saveRoles: jest.fn(async () => {}),
      savePolicy: jest.fn(async () => {}),
      saveSessions: jest.fn(async () => {}),
      deleteSession: jest.fn(async () => {}),
      appendAudit: jest.fn(async () => {}),
    };
    const config = { get: jest.fn(() => undefined) };
    const service = new AuthService(config as any, store as any);
    (service as any).users = [{ username: 'u', pw_hash: (service as any).hashPw('pass1234'), role: 'viewer' }];

    service.login('u', 'wrong', '10.0.0.7', false);
    const failed = store.appendAudit.mock.calls.find((c: any[]) => c[0].action === 'login' && !c[0].ok);
    expect(failed).toBeDefined();
    expect(failed[0].ip).toBe('10.0.0.7');

    store.appendAudit.mockClear();
    service.login('u', 'pass1234', '10.0.0.9', false);
    const ok = store.appendAudit.mock.calls.find((c: any[]) => c[0].action === 'login' && c[0].ok);
    expect(ok).toBeDefined();
    expect(ok[0].ip).toBe('10.0.0.9');
  });
});

describe('登录审计区分角色与原因', () => {
  it('失败写角色+原因，成功写角色', () => {
    const store = {
      loadUsers: jest.fn(async () => []),
      loadRoles: jest.fn(async () => null),
      loadPolicy: jest.fn(async () => null),
      saveUsers: jest.fn(async () => {}),
      saveRoles: jest.fn(async () => {}),
      savePolicy: jest.fn(async () => {}),
      saveSessions: jest.fn(async () => {}),
      deleteSession: jest.fn(async () => {}),
      appendAudit: jest.fn(async () => {}),
    };
    const config = { get: jest.fn(() => undefined) };
    const service = new AuthService(config as any, store as any);
    (service as any).users = [{ username: 'u', pw_hash: (service as any).hashPw('pass1234'), role: 'viewer' }];

    service.login('u', 'wrong', '10.0.0.7', false);
    const failed = store.appendAudit.mock.calls.find((c: any[]) => c[0].action === 'login' && !c[0].ok);
    expect(failed).toBeDefined();
    // role 列是角色、reason 列是失败原因：两者分开，审计页才能各自成列
    expect(failed[0].role).toBe('viewer');
    expect(failed[0].reason).toBe('bad password');

    store.appendAudit.mockClear();
    service.login('u', 'pass1234', '10.0.0.9', false);
    const ok = store.appendAudit.mock.calls.find((c: any[]) => c[0].action === 'login' && c[0].ok);
    expect(ok[0].role).toBe('viewer');
    expect(ok[0].reason).toBe('');
  });
});

describe('在线会话列表与强制下线', () => {
  function makeService() {
    const store = { deleteSession: jest.fn(async () => {}), saveSessions: jest.fn(async () => {}) };
    const config = { get: jest.fn(() => undefined) };
    const service = new AuthService(config as any, store as any);
    jest.spyOn(service as any, 'loadUsers').mockReturnValue([
      { username: 'u', pw_hash: 'dummy', role: 'viewer', disabled: false },
    ]);
    jest.spyOn(service as any, 'verifyPw').mockReturnValue(true);
    jest.spyOn(service as any, 'saveUsers').mockImplementation(() => {});
    jest.spyOn(service as any, 'audit').mockImplementation(() => {});
    jest.spyOn(service as any, 'persistSessions').mockImplementation(async () => {});
    // getSession 会回查账号是否被禁用/删除，依赖内存里的 users 缓存
    (service as any).users = [{ username: 'u', pw_hash: 'dummy', role: 'viewer', disabled: false }];
    return { service, store };
  }

  afterEach(() => jest.restoreAllMocks());

  it('列表只回元信息，绝不下发令牌', () => {
    const { service } = makeService();
    const r = service.login('u', 'p', '10.0.0.1', false)!;
    const list = service.listSessions();
    expect(list.length).toBe(1);
    expect(list[0].user).toBe('u');
    expect(list[0].kind).toBe('user');
    expect(list[0].ip).toBe('10.0.0.1');
    expect(String(list[0].token_tail || '')).toHaveLength(6);
    // 完整令牌不得出现在列表里
    expect(JSON.stringify(list)).not.toContain(r.token);
  });

  it('按指纹强制下线只吊销目标会话', () => {
    const { service } = makeService();
    const a = service.login('u', 'p', '10.0.0.1', false)!;
    const b = service.login('u', 'p', '10.0.0.2', false)!;
    const target = service.listSessions().find((s) => s.ip === '10.0.0.1')!;
    expect(service.revokeSessionByFp(String(target.fp))).toBe(true);
    expect(service.getSession(a.token)).toBeNull();
    expect(service.getSession(b.token)).not.toBeNull();
  });
});
