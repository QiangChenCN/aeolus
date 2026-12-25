import { AuthStoreService } from './auth-store.service.js';

/**
 * 「登录审计」页的老数据兼容：
 * 审计表在拆分 role / reason 之前只有一个 role 列，失败原因被写进了 role。
 * 读取时必须把这类历史行还原，否则页面上「角色」列会显示 "bad password"。
 */
describe('登录审计老数据归一', () => {
  function makeStore(rows: Array<Record<string, unknown>>) {
    const pg = { isEnabled: true, query: jest.fn(async () => rows) };
    return new AuthStoreService(pg as any);
  }

  it('老行：失败原因写在 role 列 → 还原成「说明」，角色置空', async () => {
    const store = makeStore([
      { id: 1, ts: '2026-12-20 08:17:10', action: 'login', ok: false, username: 'op2', ip: '-', role: 'bad password', method: '', path: '', reason: '' },
    ]);
    const rows = await store.queryLoginAudit({ limit: 10 });
    expect(rows[0]).toMatchObject({ role: '-', reason: 'bad password' });
  });

  it('老行：no such user / locked / disabled 同样还原', async () => {
    const store = makeStore([
      { id: 1, action: 'login', ok: false, role: 'no such user', reason: '' },
      { id: 2, action: 'login', ok: false, role: 'locked', reason: '' },
      { id: 3, action: 'login', ok: false, role: 'disabled', reason: '' },
    ]);
    const rows = await store.queryLoginAudit({ limit: 10 });
    expect(rows.map((r) => [r.role, r.reason])).toEqual([
      ['-', 'no such user'],
      ['-', 'locked'],
      ['-', 'disabled'],
    ]);
  });

  it('老行：locked after N attempts 也能还原', async () => {
    const store = makeStore([
      { id: 1, action: 'login', ok: false, role: 'locked after 3 attempts', reason: '' },
    ]);
    const rows = await store.queryLoginAudit({ limit: 10 });
    expect(rows[0]).toMatchObject({ role: '-', reason: 'locked after 3 attempts' });
  });

  it('真实角色名不被误当成原因', async () => {
    const store = makeStore([
      { id: 1, action: 'login', ok: true, role: 'admin', reason: '' },
      { id: 2, action: 'login', ok: true, role: 'viewer', reason: '' },
      { id: 3, action: 'user:add', ok: true, role: 'operator', reason: '' },
    ]);
    const rows = await store.queryLoginAudit({ limit: 10 });
    expect(rows.map((r) => [r.role, r.reason])).toEqual([
      ['admin', ''],
      ['viewer', ''],
      ['operator', ''],
    ]);
  });

  it('新行（role 与 reason 分列）原样返回', async () => {
    const store = makeStore([
      { id: 1, action: 'login', ok: false, role: 'admin', reason: 'mfa required' },
    ]);
    const rows = await store.queryLoginAudit({ limit: 10 });
    expect(rows[0]).toMatchObject({ role: 'admin', reason: 'mfa required' });
  });
});
