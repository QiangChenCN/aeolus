import { describe, it, expect, vi, beforeEach } from 'vitest';
import { mount, flushPromises } from '@vue/test-utils';

// 登录页的三段流程：账号密码 → 图形验证码 → 动态口令（MFA）。
// 后端契约（signin 响应）：
//   { captcha_required: true }                连续失败达阈值，要求图形验证码
//   { mfa_required: true, mfa_token }         密码已通过，等待动态口令
//   { mfa_setup_required: true }              管理员强制双因子但未绑定
//   { token, ... }                            登录成功

const authMock = {
  signin: vi.fn(),
  completeMfaSignin: vi.fn(),
  mustChange: false,
};
const captchaMock = vi.fn(async () => ({ id: 'cap-1', svg: '<svg></svg>' }));
const replaceMock = vi.fn();
const bindAfterSignin = vi.fn(async () => null);

vi.mock('vue-router', () => ({
  useRoute: () => ({ query: {} }),
  useRouter: () => ({ replace: replaceMock }),
}));
vi.mock('@shared/stores/auth.js', () => ({
  useAuthStore: () => authMock,
}));
vi.mock('@shared/api/auth.js', () => ({
  fetchCaptcha: () => captchaMock(),
}));
vi.mock('@shared/composables/useDingtalkLogin.js', () => ({
  useDingtalkLogin: () => ({
    dtStatus: '', dtEnabled: false, inDingtalk: false, dtMessage: '',
    openOauth: vi.fn(), bindAfterSignin,
  }),
}));

import LoginView from '../../src/features/login/LoginView.vue';

function mountLogin() {
  return mount(LoginView, { global: { directives: { perm: {} } } });
}

describe('登录页 · 验证码与双因子流程', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    authMock.mustChange = false;
  });

  it('普通登录成功：直接跳转首页', async () => {
    authMock.signin.mockResolvedValue({ token: 't', user: 'u', role: 'admin' });
    const w = mountLogin();
    await flushPromises();
    await w.find('input[placeholder="请输入用户名"]').setValue('u');
    await w.find('input[placeholder="请输入密码"]').setValue('p');
    await w.findAll('button').find((b) => b.text().includes('登录')).trigger('click');
    await flushPromises();
    expect(authMock.signin).toHaveBeenCalled();
    expect(replaceMock).toHaveBeenCalledWith('/');
  });

  it('普通登录失败：不预取验证码，输入框不提前出现', async () => {
    authMock.signin.mockRejectedValue(new Error('用户名或密码错误'));
    const w = mountLogin();
    await flushPromises();
    await w.find('input[placeholder="请输入用户名"]').setValue('u');
    await w.find('input[placeholder="请输入密码"]').setValue('p');
    await w.findAll('button').find((b) => b.text().includes('登录')).trigger('click');
    await flushPromises();
    expect(captchaMock).not.toHaveBeenCalled();
    expect(w.find('input[placeholder="请输入图片中的数字"]').exists()).toBe(false);
  });

  it('后端要求验证码时：取一张码并显示验证码输入框', async () => {
    authMock.signin.mockResolvedValue({ captcha_required: true });
    const w = mountLogin();
    await flushPromises();
    await w.find('input[placeholder="请输入用户名"]').setValue('u');
    await w.find('input[placeholder="请输入密码"]').setValue('p');
    await w.findAll('button').find((b) => b.text().includes('登录')).trigger('click');
    await flushPromises();
    expect(captchaMock).toHaveBeenCalled();
    expect(w.find('input[placeholder="请输入图片中的数字"]').exists()).toBe(true);
  });

  it('后端要求双因子时：切到动态口令步骤并带上票据', async () => {
    authMock.signin.mockResolvedValue({ mfa_required: true, mfa_token: 'tok-1' });
    const w = mountLogin();
    await flushPromises();
    await w.find('input[placeholder="请输入用户名"]').setValue('u');
    await w.find('input[placeholder="请输入密码"]').setValue('p');
    await w.findAll('button').find((b) => b.text().includes('登录')).trigger('click');
    await flushPromises();
    expect(w.text()).toContain('动态验证码');
    expect(w.find('input[placeholder="请输入验证器 App 的 6 位动态码"]').exists()).toBe(true);
    // 提交动态口令：走第二阶段接口
    authMock.completeMfaSignin.mockResolvedValue({ token: 't2' });
    await w.find('input[placeholder="请输入验证器 App 的 6 位动态码"]').setValue('123456');
    await w.findAll('button').find((b) => b.text().includes('验证并登录')).trigger('click');
    await flushPromises();
    expect(authMock.completeMfaSignin).toHaveBeenCalledWith('tok-1', '123456', false);
    expect(replaceMock).toHaveBeenCalledWith('/');
  });

  it('管理员强制双因子但未绑定：提示去个人中心且不放行', async () => {
    authMock.signin.mockResolvedValue({ mfa_setup_required: true });
    const w = mountLogin();
    await flushPromises();
    await w.find('input[placeholder="请输入用户名"]').setValue('u');
    await w.find('input[placeholder="请输入密码"]').setValue('p');
    await w.findAll('button').find((b) => b.text().includes('登录')).trigger('click');
    await flushPromises();
    expect(w.text()).toContain('个人中心');
    expect(replaceMock).not.toHaveBeenCalled();
  });

  it('动态口令错误：提示错误且不跳转', async () => {
    authMock.signin.mockResolvedValue({ mfa_required: true, mfa_token: 'tok-1' });
    authMock.completeMfaSignin.mockRejectedValue(new Error('动态验证码不正确'));
    const w = mountLogin();
    await flushPromises();
    await w.find('input[placeholder="请输入用户名"]').setValue('u');
    await w.find('input[placeholder="请输入密码"]').setValue('p');
    await w.findAll('button').find((b) => b.text().includes('登录')).trigger('click');
    await flushPromises();
    await w.find('input[placeholder="请输入验证器 App 的 6 位动态码"]').setValue('000000');
    await w.findAll('button').find((b) => b.text().includes('验证并登录')).trigger('click');
    await flushPromises();
    expect(w.text()).toContain('动态验证码不正确');
    expect(replaceMock).not.toHaveBeenCalled();
  });
});
