import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { mount, flushPromises } from '@vue/test-utils';
import { nextTick } from 'vue';
import QRCode from 'qrcode';
import QrCodeLoginDialog from '../../../src/features/bot-console/QrCodeLoginDialog.vue';
import { startBotQrLogin, fetchBotQrLoginStatus, cancelBotQrLogin } from '@shared/api/dashboards.js';
import { verifyBotQrLogin } from '../../../src/features/bot-console/bot-api.js';

// 扫码登录弹窗不依赖真实网络：接口全部 mock。
vi.mock('@shared/api/dashboards.js', () => ({
  startBotQrLogin: vi.fn(),
  fetchBotQrLoginStatus: vi.fn(),
  cancelBotQrLogin: vi.fn(),
}));
vi.mock('../../../src/features/bot-console/bot-api.js', () => ({
  verifyBotQrLogin: vi.fn(),
}));

/**
 * qrcode 在 vite 里解析到 node 版（lib/index.js → server.js → PngRenderer），
 * 用 pngjs 的 stream 输出 PNG，Promise 要等 stream 的 'end' 事件——这依赖真实事件循环轮转，
 * 在假定时器下不一定 settle，表现为组件永远停在「正在获取二维码…」，
 * 于是二维码、倒计时、轮询三者一起缺失（历史上正是这条用例偶发挂掉的原因）。
 * 单测只需覆盖「组件把 QRCode.toDataURL 的产物渲染成 <img src>」这一契约，故固定成同步可决的桩。
 */
const { QR_STUB } = vi.hoisted(() => ({ QR_STUB: 'data:image/png;base64,c3R1Yg==' }));
vi.mock('qrcode', () => ({
  default: { toDataURL: vi.fn(async () => QR_STUB) },
}));

const mounted = (platform = 'weixin') => {
  const w = mount(QrCodeLoginDialog, {
    props: { open: true, platform },
    attachTo: document.body,
  });
  return w;
};

/**
 * 推进挂起的异步，等弹窗进入「已就绪」状态：二维码渲染出来，或后端直接报错。
 * 只推进 0 毫秒（不消耗假时钟），倒计时文案才不会在断言前被扣掉。
 * 超过 20 轮仍未就绪就抛错，让失败信息直接指向根因，而不是后面一堆看不懂的断言失败。
 */
const settle = async () => {
  for (let i = 0; i < 20; i += 1) {
    await vi.advanceTimersByTimeAsync(0);
    await flushPromises();
    await nextTick();
    if (document.querySelector('.qr-img') || document.querySelector('.qr-err')) return;
  }
  throw new Error('扫码弹窗未就绪：二维码既没渲染出来也没报错（组件可能仍停在 connecting）');
};

/**
 * 推进定时器直到条件成立：轮询回调是 async 链，固定推进一次在全量负载下可能尚未跑完，
 * 故按「条件命中」收敛，避免用例会受同机其它测试的 CPU 占用影响而时快时慢。
 */
const settleUntil = async (predicate, maxRounds = 40) => {
  for (let i = 0; i < maxRounds; i += 1) {
    await vi.advanceTimersByTimeAsync(200);
    await flushPromises();
    if (predicate()) return true;
  }
  return false;
};

/**
 * 捕获组件注册的定时器：{ delay, at }，其中 at 是注册时刻的假时钟时间（Date 被假时钟接管）。
 * 轮询节奏断言据此换算「距离首次轮询还剩多少」，不依赖「settle 之后时钟恰好停在某个值」这类隐式前提。
 */
const captureIntervals = () => {
  const records = [];
  const nativeSetInterval = globalThis.setInterval;
  const spy = vi.spyOn(globalThis, 'setInterval').mockImplementation((fn, delay, ...rest) => {
    records.push({ delay, at: Date.now() });
    return nativeSetInterval(fn, delay, ...rest);
  });
  return { records, restore: () => spy.mockRestore() };
};

describe('QrCodeLoginDialog 扫码登录', () => {
  beforeEach(() => {
    vi.useFakeTimers();
    startBotQrLogin.mockReset();
    fetchBotQrLoginStatus.mockReset();
    cancelBotQrLogin.mockReset();
    verifyBotQrLogin.mockReset();
    verifyBotQrLogin.mockResolvedValue({ ok: true, status: 'verifying', platform: 'weixin' });
    QRCode.toDataURL.mockImplementation(async () => QR_STUB);
    startBotQrLogin.mockResolvedValue({
      ok: true, sessionId: 'sid-1', platform: 'weixin',
      qrUrl: 'https://liteapp.weixin.qq.com/q/abc', expiresIn: 180,
    });
    fetchBotQrLoginStatus.mockResolvedValue({ ok: true, status: 'waiting', platform: 'weixin' });
  });

  afterEach(() => {
    vi.useRealTimers();
    document.body.innerHTML = '';
  });

  it('打开即拉起扫码会话并把二维码内容渲染成图片', async () => {
    const w = mounted();
    await settle();

    expect(startBotQrLogin).toHaveBeenCalledWith('weixin');
    // 二维码由前端本地渲染（data:image/png），不依赖后端返回图片
    expect(QRCode.toDataURL).toHaveBeenCalledWith(
      'https://liteapp.weixin.qq.com/q/abc',
      { width: 224, margin: 2 },
    );
    const img = document.querySelector('.qr-img');
    expect(img).toBeTruthy();
    expect(img.getAttribute('src')).toBe(QR_STUB);
    expect(img.getAttribute('src')).toMatch(/^data:image\/png;base64,/);
    w.unmount();
  });

  it('轮询到成功后 1.5s 回抛凭据并自动关闭弹窗', async () => {
    fetchBotQrLoginStatus.mockResolvedValue({
      ok: true, status: 'success', platform: 'weixin',
      credentials: { token: 'tok-1', base_url: 'https://ilinkai.weixin.qq.com', account_id: 'wx-1' },
    });
    const w = mounted();
    await settle();
    const reached = await settleUntil(() => !!document.querySelector('.qr-success'));

    expect(reached).toBe(true);
    expect(w.emitted('success')).toBeFalsy();
    // 对齐 LangBot：成功态展示 1.5s 后才回调并关闭
    await vi.advanceTimersByTimeAsync(1500);
    await flushPromises();
    expect(w.emitted('success')).toBeTruthy();
    expect(w.emitted('success')[0][0]).toEqual({
      token: 'tok-1', base_url: 'https://ilinkai.weixin.qq.com', account_id: 'wx-1',
    });
    expect(w.emitted('update:open').at(-1)[0]).toBe(false);
    expect(document.querySelector('.qr-tip')?.textContent).toContain('授权成功');
    expect(document.querySelector('.qr-img')).toBeFalsy();
    expect(document.querySelector('.qr-countdown')).toBeFalsy();
    w.unmount();
  });

  it('钉钉成功后提示还需去开发者后台复制机器人代码', async () => {
    startBotQrLogin.mockResolvedValue({
      ok: true, sessionId: 'sid-dt', platform: 'dingtalk',
      qrUrl: 'https://open-dev.dingtalk.com/x', expiresIn: 600, pollIntervalMs: 2000,
    });
    fetchBotQrLoginStatus.mockResolvedValue({
      ok: true, status: 'success', platform: 'dingtalk',
      credentials: { clientId: 'dk-1', secret: 'ds-1' },
    });
    const w = mounted('dingtalk');
    await settle();
    const reached = await settleUntil(() => !!document.querySelector('.qr-success'));

    expect(reached).toBe(true);
    const note = document.querySelector('.qr-note')?.textContent || '';
    expect(note).toContain('机器人代码');
    expect(note).toContain('机器人配置');
    await vi.advanceTimersByTimeAsync(1500);
    await flushPromises();
    expect(w.emitted('success')[0][0]).toEqual({ clientId: 'dk-1', secret: 'ds-1' });
    w.unmount();
  });

  it('成功后 1.5s 自动关闭（LangBot 同口径）', async () => {
    fetchBotQrLoginStatus.mockResolvedValue({
      ok: true, status: 'success', platform: 'weixin', credentials: { token: 'tok-1' },
    });
    const w = mounted();
    await settle();
    const reached = await settleUntil(() => !!document.querySelector('.qr-success'));

    expect(reached).toBe(true);
    await vi.advanceTimersByTimeAsync(1500);
    await flushPromises();
    expect(w.emitted('update:open').at(-1)[0]).toBe(false);
    w.unmount();
  });

  it('手机出现数字时展示验证码输入框', async () => {
    fetchBotQrLoginStatus.mockResolvedValue({
      ok: true, status: 'need_verify_code', platform: 'weixin', verifyRequired: true,
    });
    const w = mounted();
    await settle();
    const reached = await settleUntil(() => !!document.querySelector('.qr-verify'));

    expect(reached).toBe(true);
    expect(document.querySelector('.qr-verify')).toBeTruthy();
    w.unmount();
  });

  it('提交验证码走独立 verify 端点，下一次轮询返回成功后回抛凭据', async () => {
    fetchBotQrLoginStatus.mockResolvedValue({
      ok: true, status: 'need_verify_code', platform: 'weixin', verifyRequired: true,
    });
    const w = mounted();
    await settle();
    await settleUntil(() => !!document.querySelector('.qr-verify'));

    const input = document.querySelector('.qr-verify input');
    input.value = '1234';
    input.dispatchEvent(new Event('input', { bubbles: true }));
    await nextTick();
    document.querySelector('.qr-verify button').click();
    await flushPromises();

    // 走独立 verify 端点，且只确认验证码、不在此处查上游
    expect(verifyBotQrLogin).toHaveBeenCalledWith('sid-1', '1234');
    expect(document.querySelector('.qr-verifying')).toBeTruthy();

    fetchBotQrLoginStatus.mockResolvedValue({
      ok: true, status: 'success', platform: 'weixin', credentials: { token: 'tok-v' },
    });
    const reached = await settleUntil(() => !!document.querySelector('.qr-success'));
    expect(reached).toBe(true);
    await vi.advanceTimersByTimeAsync(1500);
    await flushPromises();
    expect(w.emitted('success')[0][0]).toEqual({ token: 'tok-v' });
    w.unmount();
  });

  it('验证码错误回到 verify 并提示重新输入', async () => {
    fetchBotQrLoginStatus.mockResolvedValue({
      ok: true, status: 'need_verify_code', platform: 'weixin', verifyRequired: true,
    });
    const w = mounted();
    await settle();
    await settleUntil(() => !!document.querySelector('.qr-verify'));

    const input = document.querySelector('.qr-verify input');
    input.value = '9999';
    input.dispatchEvent(new Event('input', { bubbles: true }));
    await nextTick();
    document.querySelector('.qr-verify button').click();
    await flushPromises();

    // 下一次轮询仍要求验证码 = 号码不匹配（LangBot 的 verify_code_retry）
    const reached = await settleUntil(() =>
      !!document.querySelector('.qr-verify') && /验证码错误/.test(document.querySelector('.qr-err')?.textContent || ''));
    expect(reached).toBe(true);
    w.unmount();
  });

  it('关闭弹窗时释放后端会话', async () => {
    const w = mounted();
    await settle();
    await w.setProps({ open: false });
    await flushPromises();

    expect(cancelBotQrLogin).toHaveBeenCalledWith('sid-1');
    w.unmount();
  });

  it('后端拒绝的平台给出错误提示而非静默失败', async () => {
    startBotQrLogin.mockResolvedValue({ ok: false, error: '该平台暂未接入扫码登录（feishu）' });
    const w = mounted();
    await settle();

    expect(document.querySelector('.qr-err')?.textContent).toContain('暂未接入扫码登录');
    w.unmount();
  });

  it('轮询间隔固定 3000ms（对齐 LangBot，不采用后端建议值）', async () => {
    const timer = captureIntervals();
    try {
      startBotQrLogin.mockResolvedValue({
        ok: true, sessionId: 'sid-fs', platform: 'feishu',
        qrUrl: 'https://open.feishu.cn/x', expiresIn: 600, pollIntervalMs: 5000,
      });
      const w = mounted('feishu');
      await settle();

      expect(startBotQrLogin).toHaveBeenCalledWith('feishu');
      expect(document.querySelector('.qr-tip')?.textContent).toContain('飞书');
      const intervals = timer.records.map((r) => r.delay);
      expect(intervals).not.toContain(5000);
      const poll = timer.records.find((r) => r.delay === 3000);
      expect(poll).toBeTruthy();
      const first = timer.records.find((r) => r.delay === 3000);
      expect(first.delay).toBe(3000);
      w.unmount();
    } finally {
      timer.restore();
    }
  });

  it('倒计时格式为 XmYYs / YYs（对齐 LangBot）', async () => {
    const w = mounted();
    await settle();

    expect(document.querySelector('.qr-countdown')?.textContent).toContain('3m00s');
    await vi.advanceTimersByTimeAsync(60_000);
    await flushPromises();
    expect(document.querySelector('.qr-countdown')?.textContent).toContain('2m00s');
    w.unmount();
  });
});
