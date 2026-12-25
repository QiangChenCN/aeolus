import { redactSensitive } from './operation-log.middleware.js';

describe('操作日志敏感字段脱敏', () => {
  it('登录 / 改密 / 重置密码的明文口令不落库', () => {
    const r = redactSensitive({
      username: 'admin',
      password: 'Plain@Pass1',
      old_password: 'Old@Pass1',
      new_password: 'New@Pass1',
    }) as Record<string, unknown>;
    expect(r.username).toBe('admin');
    expect(r.password).toBe('***');
    expect(r.old_password).toBe('***');
    expect(r.new_password).toBe('***');
    expect(JSON.stringify(r)).not.toContain('Plain@Pass1');
    expect(JSON.stringify(r)).not.toContain('Old@Pass1');
    expect(JSON.stringify(r)).not.toContain('New@Pass1');
  });

  it('AppSecret / API Key / 令牌 / 绑定票据同样脱敏', () => {
    const r = redactSensitive({
      appSecret: 's1',
      app_secret: 's2',
      apiKey: 'k1',
      api_key: 'k2',
      token: 't1',
      access_token: 't2',
      bindToken: 't3',
      auth_token: 't4',
      private_key: 'p1',
    }) as Record<string, unknown>;
    for (const v of Object.values(r)) expect(v).toBe('***');
  });

  it('嵌套对象与数组逐层脱敏', () => {
    const r = redactSensitive({
      config: { appSecret: 'x', keep: 'ok' },
      items: [{ password: 'y' }, { plain: 'z' }],
    }) as any;
    expect(r.config.appSecret).toBe('***');
    expect(r.config.keep).toBe('ok');
    expect(r.items[0].password).toBe('***');
    expect(r.items[1].plain).toBe('z');
  });

  it('不修改原始对象', () => {
    const src = { password: 'secret' };
    redactSensitive(src);
    expect(src.password).toBe('secret');
  });

  it('非对象原样返回', () => {
    expect(redactSensitive('x')).toBe('x');
    expect(redactSensitive(null)).toBeNull();
    expect(redactSensitive(7)).toBe(7);
  });
});
