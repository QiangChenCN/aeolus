import { createCipheriv, randomBytes } from 'node:crypto';
import { BotLoginService } from './bot-login.service.js';

/**
 * 扫码登录回归（对齐 LangBot 的 qr-code-login 三段式）：
 *   start  → 二维码 + 会话
 *   status → 等待/已扫码/需验证码/成功 等状态映射
 *   cancel → 会话立即释放
 *
 * 覆盖六个已接入平台：weixin / feishu / dingtalk / wecombot / qqofficial / zalo。
 * 上游 HTTP 用 mock 替换，不打真实网络。
 */
describe('BotLoginService 扫码登录', () => {
  let svc: BotLoginService;
  let fetchMock: jest.Mock;
  /** 被 mock 的当前时间：用于跨过节流窗口。 */
  let now: number;

  const okJson = (body: unknown) => ({
    ok: true,
    status: 200,
    text: async () => JSON.stringify(body),
  });

  /** 指定状态码的响应（Zalo 用 202/498 表达业务状态）。 */
  const rawJson = (status: number, body: unknown) => ({
    ok: status >= 200 && status < 300,
    status,
    text: async () => JSON.stringify(body),
  });

  /** 业务错误态：上游用 4xx + JSON 表达业务结果（如飞书 poll 的 authorization_pending）。 */
  const bizJson = (status: number, body: unknown) => rawJson(status, body);

  /** 推进虚拟时间，避开轮询节流窗口。 */
  const advance = (ms: number) => {
    now += ms;
  };

  /** 取第 n 次请求的原始请求体。 */
  const bodyAt = (index: number) => fetchMock.mock.calls[index][1].body as string;

  /** 取第 n 次请求的 JSON 请求体。 */
  const jsonBodyAt = (index: number) => JSON.parse(bodyAt(index));

  /** 取第 n 次请求的 form-urlencoded 请求体。 */
  const formBodyAt = (index: number) => Object.fromEntries(new URLSearchParams(bodyAt(index)));

  /** 取上一次请求的 URL。 */
  const lastUrl = () => fetchMock.mock.calls[fetchMock.mock.calls.length - 1][0] as string;

  beforeEach(() => {
    svc = new BotLoginService();
    fetchMock = jest.fn();
    (global as unknown as { fetch: jest.Mock }).fetch = fetchMock;
    now = Date.now();
    jest.spyOn(Date, 'now').mockImplementation(() => now);
  });

  afterEach(() => {
    jest.restoreAllMocks();
  });

  describe('个人微信（weixin）', () => {
    it('start：拉起二维码并返回会话与二维码内容', async () => {
      fetchMock.mockResolvedValue(okJson({
        qrcode: 'qr-123',
        qrcode_img_content: 'https://liteapp.weixin.qq.com/q/qr-123?bot_type=3',
      }));

      const r = await svc.start('weixin');
      expect(r.ok).toBe(true);
      expect(r.platform).toBe('weixin');
      expect(r.sessionId).toBeTruthy();
      expect(r.qrUrl).toContain('liteapp.weixin.qq.com');
      // 二维码接口带 bot_type，且请求头带 iLink 客户端版本
      expect(fetchMock.mock.calls[0][0]).toContain('bot_type=3');
      expect(fetchMock.mock.calls[0][1].headers['iLink-App-ClientVersion']).toBe('1');
    });

    it('status：wait 映射为 waiting', async () => {
      fetchMock.mockResolvedValueOnce(okJson({ qrcode: 'qr-123', qrcode_img_content: 'u' }));
      const { sessionId } = await svc.start('weixin');
      advance(10_000);
      fetchMock.mockResolvedValueOnce(okJson({ status: 'wait' }));

      const r = await svc.status(sessionId);
      expect(r.status).toBe('waiting');
    });

    it('status：confirmed 回传令牌、地址与账号标识', async () => {
      fetchMock.mockResolvedValueOnce(okJson({ qrcode: 'qr-123', qrcode_img_content: 'u' }));
      const { sessionId } = await svc.start('weixin');
      advance(10_000);
      fetchMock.mockResolvedValueOnce(okJson({
        status: 'confirmed',
        bot_token: 'tok-abc',
        ilink_bot_id: 'wx-1',
        baseurl: 'https://ilinkai.weixin.qq.com',
      }));

      const r = await svc.status(sessionId);
      expect(r.status).toBe('success');
      expect(r.credentials).toEqual({
        token: 'tok-abc',
        base_url: 'https://ilinkai.weixin.qq.com',
        account_id: 'wx-1',
      });
      // 成功后再查一次仍回放同一结果（前端轮询可能重复到达）
      const again = await svc.status(sessionId);
      expect(again.status).toBe('success');
    });

    it('status：need_verifycode 需要人工回填手机上的数字', async () => {
      fetchMock.mockResolvedValueOnce(okJson({ qrcode: 'qr-123', qrcode_img_content: 'u' }));
      const { sessionId } = await svc.start('weixin');
      advance(10_000);
      fetchMock.mockResolvedValueOnce(okJson({ status: 'need_verifycode' }));

      const r = await svc.status(sessionId);
      expect(r.status).toBe('need_verify_code');
      expect(r.verifyRequired).toBe(true);
    });

    it('status：提交验证码立即查上游，不受轮询节流限制', async () => {
      fetchMock.mockResolvedValueOnce(okJson({ qrcode: 'qr-123', qrcode_img_content: 'u' }));
      const { sessionId } = await svc.start('weixin');
      advance(10_000);
      fetchMock.mockResolvedValueOnce(okJson({ status: 'need_verifycode' }));
      await svc.status(sessionId);

      // 紧接着提交验证码：不推进时间也应立刻打一次上游
      const callsBefore = fetchMock.mock.calls.length;
      fetchMock.mockResolvedValueOnce(okJson({ status: 'confirmed', bot_token: 'tok' }));
      const r = await svc.status(sessionId, '1234');

      expect(fetchMock.mock.calls.length).toBe(callsBefore + 1);
      expect(lastUrl()).toContain('verify_code=1234');
      expect(r.status).toBe('success');
    });

    it('status：节流窗口内重复查询不打扰上游', async () => {
      fetchMock.mockResolvedValueOnce(okJson({ qrcode: 'qr-123', qrcode_img_content: 'u' }));
      const { sessionId } = await svc.start('weixin');
      advance(10_000);
      fetchMock.mockResolvedValueOnce(okJson({ status: 'wait' }));
      await svc.status(sessionId);

      const callsBefore = fetchMock.mock.calls.length;
      const r = await svc.status(sessionId);
      expect(fetchMock.mock.calls.length).toBe(callsBefore);
      expect(r.status).toBe('waiting');
    });

    it('status：scaned_but_redirect 换轮询主机后继续等待', async () => {
      fetchMock.mockResolvedValueOnce(okJson({ qrcode: 'qr-123', qrcode_img_content: 'u' }));
      const { sessionId } = await svc.start('weixin');
      advance(10_000);
      fetchMock.mockResolvedValueOnce(okJson({ status: 'scaned_but_redirect', redirect_host: 'ilink2.weixin.qq.com' }));
      const r = await svc.status(sessionId);
      expect(r.status).toBe('waiting');

      advance(10_000);
      fetchMock.mockResolvedValueOnce(okJson({ status: 'wait' }));
      await svc.status(sessionId);
      expect(lastUrl()).toContain('https://ilink2.weixin.qq.com/');
    });

    it('status：expired 与 error 如实回传', async () => {
      fetchMock.mockResolvedValueOnce(okJson({ qrcode: 'qr-123', qrcode_img_content: 'u' }));
      const { sessionId } = await svc.start('weixin');
      advance(10_000);
      fetchMock.mockResolvedValueOnce(okJson({ status: 'expired' }));
      const expired = await svc.status(sessionId);
      expect(expired.status).toBe('expired');

      fetchMock.mockResolvedValueOnce(okJson({ qrcode: 'qr-456', qrcode_img_content: 'u' }));
      const second = await svc.start('weixin');
      advance(10_000);
      fetchMock.mockResolvedValueOnce({ ok: false, status: 500, text: async () => 'boom' });
      const failed = await svc.status(second.sessionId);
      expect(failed.status).toBe('error');
      expect(failed.message).toContain('500');
    });

    it('status：上游长轮询超时按「仍在等待」处理', async () => {
      fetchMock.mockResolvedValueOnce(okJson({ qrcode: 'qr-123', qrcode_img_content: 'u' }));
      const { sessionId } = await svc.start('weixin');
      advance(10_000);
      // 上游长轮询挂住到超时（abort）
      fetchMock.mockRejectedValueOnce(new Error('The operation was aborted due to timeout'));

      const r = await svc.status(sessionId);
      expect(r.status).toBe('waiting');
    });

    it('status：上游轮询在飞时不再叠加请求', async () => {
      fetchMock.mockResolvedValueOnce(okJson({ qrcode: 'qr-123', qrcode_img_content: 'u' }));
      const { sessionId } = await svc.start('weixin');
      advance(10_000);

      let release: (v: unknown) => void = () => {};
      fetchMock.mockImplementationOnce(() => new Promise((resolve) => { release = resolve; }));

      const first = svc.status(sessionId);
      await Promise.resolve();
      const callsBefore = fetchMock.mock.calls.length;

      // 并发第二次查询：应直接回当前状态，不打上游
      const second = await svc.status(sessionId);
      expect(fetchMock.mock.calls.length).toBe(callsBefore);
      expect(second.status).toBe('waiting');

      release(okJson({ status: 'wait' }));
      expect((await first).status).toBe('waiting');
    });

    it('verify：need_verify_code 时提交验证码切到 verifying，不打上游', async () => {
      fetchMock.mockResolvedValueOnce(okJson({ qrcode: 'qr-123', qrcode_img_content: 'u' }));
      const { sessionId } = await svc.start('weixin');
      advance(10_000);
      fetchMock.mockResolvedValueOnce(okJson({ status: 'need_verifycode' }));
      await svc.status(sessionId);

      const callsBefore = fetchMock.mock.calls.length;
      const r = svc.verify(sessionId, ' 1234 ');
      expect(r).toEqual({ ok: true, status: 'verifying', platform: 'weixin' });
      // verify 只确认验证码：不查上游，真正校验留给下一次 status
      expect(fetchMock.mock.calls.length).toBe(callsBefore);
    });

    it('verify：提交后下一次 status 带上验证码查上游', async () => {
      fetchMock.mockResolvedValueOnce(okJson({ qrcode: 'qr-123', qrcode_img_content: 'u' }));
      const { sessionId } = await svc.start('weixin');
      advance(10_000);
      fetchMock.mockResolvedValueOnce(okJson({ status: 'need_verifycode' }));
      await svc.status(sessionId);

      svc.verify(sessionId, '1234');
      fetchMock.mockResolvedValueOnce(okJson({ status: 'confirmed', bot_token: 'tok' }));
      const r = await svc.status(sessionId);
      expect(lastUrl()).toContain('verify_code=1234');
      expect(r.status).toBe('success');
    });

    it('verify：非法验证码 / 未要求验证码 / 会话不存在分别抛错', async () => {
      fetchMock.mockResolvedValueOnce(okJson({ qrcode: 'qr-123', qrcode_img_content: 'u' }));
      const { sessionId } = await svc.start('weixin');

      // 验证码必须是 1-12 位数字
      expect(() => svc.verify(sessionId, 'abc')).toThrow('invalid_verify_code');
      // 尚未进入 need_verify_code 阶段，不能提交验证码
      expect(() => svc.verify(sessionId, '1234')).toThrow('verify_code_not_requested');
      // 不存在的会话
      expect(() => svc.verify('missing', '1234')).toThrow('Session not found');
    });
  });

  describe('飞书（feishu）', () => {
    const initOk = () => okJson({ nonce: 'v1:nonce', supported_auth_methods: ['client_secret'] });
    const beginOk = () => okJson({
      device_code: 'v1:device',
      user_code: 'TYMK-VWFH',
      verification_uri: 'https://open.feishu.cn/page/launcher',
      verification_uri_complete: 'https://open.feishu.cn/page/launcher?user_code=TYMK-VWFH',
      expires_in: 3600,
      interval: 5,
    });

    it('start：init 校验授权方式后 begin 取设备码与扫码地址', async () => {
      fetchMock.mockResolvedValueOnce(initOk()).mockResolvedValueOnce(beginOk());

      const r = await svc.start('feishu');
      expect(r.platform).toBe('feishu');
      expect(r.qrUrl).toContain('open.feishu.cn');
      // 二维码地址带来源归因参数
      expect(r.qrUrl).toContain('source=aeolus');
      // init / begin 两次请求都是 form-urlencoded
      expect(fetchMock.mock.calls[0][1].method).toBe('POST');
      expect(fetchMock.mock.calls[0][1].body).toContain('action=init');
      expect(fetchMock.mock.calls[1][1].body).toContain('action=begin');
    });

    it('start：租户不支持 client_secret 时明确报错', async () => {
      fetchMock.mockResolvedValueOnce(okJson({ supported_auth_methods: ['private_key_jwt_local_keypair'] }));

      await expect(svc.start('feishu')).rejects.toThrow('缺少 client_secret');
    });

    it('status：authorization_pending 保持等待（上游用 HTTP 400 承载业务状态）', async () => {
      fetchMock.mockResolvedValueOnce(initOk()).mockResolvedValueOnce(beginOk());
      const { sessionId } = await svc.start('feishu');
      advance(10_000);
      fetchMock.mockResolvedValueOnce(bizJson(400, { error: 'authorization_pending', error_description: '', code: 20094 }));

      const r = await svc.status(sessionId);
      expect(r.status).toBe('waiting');
      expect(lastUrl()).toContain('accounts.feishu.cn');
      // 第 3 次请求是 poll（init / begin / poll）
      expect(formBodyAt(2).action).toBe('poll');
    });

    it('status：授权成功下发 client_id / client_secret', async () => {
      fetchMock.mockResolvedValueOnce(initOk()).mockResolvedValueOnce(beginOk());
      const { sessionId } = await svc.start('feishu');
      advance(10_000);
      fetchMock.mockResolvedValueOnce(okJson({ client_id: 'cli_x', client_secret: 'sec_y' }));

      const r = await svc.status(sessionId);
      expect(r.status).toBe('success');
      expect(r.credentials).toEqual({ clientId: 'cli_x', secret: 'sec_y' });
    });

    it('status：slow_down 时拉长轮询间隔', async () => {
      fetchMock.mockResolvedValueOnce(initOk()).mockResolvedValueOnce(beginOk());
      const { sessionId } = await svc.start('feishu');
      advance(10_000);
      fetchMock.mockResolvedValueOnce(bizJson(400, { error: 'slow_down' }));
      await svc.status(sessionId);

      // 降速后 5 秒内不再打上游（间隔被拉长到 10 秒）
      const callsBefore = fetchMock.mock.calls.length;
      advance(5_000);
      await svc.status(sessionId);
      expect(fetchMock.mock.calls.length).toBe(callsBefore);
    });

    it('status：invalid_grant 视为扫码会话失效', async () => {
      fetchMock.mockResolvedValueOnce(initOk()).mockResolvedValueOnce(beginOk());
      const { sessionId } = await svc.start('feishu');
      advance(10_000);
      fetchMock.mockResolvedValueOnce(bizJson(400, {
        error: 'invalid_grant', error_description: 'The device_code is invalid.', code: 20079,
      }));

      const r = await svc.status(sessionId);
      expect(r.status).toBe('expired');
      expect(r.message).toContain('重新获取');
    });

    it('status：国际版 Lark 切换到 accounts.larksuite.com 继续轮询', async () => {
      fetchMock.mockResolvedValueOnce(initOk()).mockResolvedValueOnce(beginOk());
      const { sessionId } = await svc.start('feishu');
      advance(10_000);
      fetchMock.mockResolvedValueOnce(okJson({ user_info: { tenant_brand: 'lark' } }));
      const r = await svc.status(sessionId);
      expect(r.status).toBe('waiting');

      advance(10_000);
      fetchMock.mockResolvedValueOnce(okJson({ client_id: 'cli_lark', client_secret: 'sec_lark' }));
      await svc.status(sessionId);
      expect(lastUrl()).toContain('accounts.larksuite.com');
    });

    it('status：access_denied 与 expired_token 如实回传', async () => {
      fetchMock.mockResolvedValueOnce(initOk()).mockResolvedValueOnce(beginOk());
      const { sessionId } = await svc.start('feishu');
      advance(10_000);
      fetchMock.mockResolvedValueOnce(bizJson(400, { error: 'access_denied' }));
      expect((await svc.status(sessionId)).status).toBe('error');

      fetchMock.mockResolvedValueOnce(initOk()).mockResolvedValueOnce(beginOk());
      const second = await svc.start('feishu');
      advance(10_000);
      fetchMock.mockResolvedValueOnce(bizJson(400, { error: 'expired_token' }));
      expect((await svc.status(second.sessionId)).status).toBe('expired');
    });
  });

  describe('钉钉（dingtalk）', () => {
    const initOk = () => okJson({ errcode: 0, expires_in: 300, nonce: 'nr_x' });
    const beginOk = () => okJson({
      errcode: 0,
      device_code: 'dc-1',
      expires_in: 7200,
      interval: 2,
      verification_uri_complete: 'https://open-dev.dingtalk.com/openapp/registration/openClaw?user_code=DNJY-SRB3-WLYJ',
    });

    it('start：init/begin 取设备码与扫码地址，source 命中白名单', async () => {
      fetchMock.mockResolvedValueOnce(initOk()).mockResolvedValueOnce(beginOk());

      const r = await svc.start('dingtalk');
      expect(r.platform).toBe('dingtalk');
      expect(r.qrUrl).toContain('open-dev.dingtalk.com');
      // init 请求（第 1 次）带接入方标识
      expect(jsonBodyAt(0).source).toBe('DING_DWS_CLAW');
    });

    it('status：SUCCESS 下发 client_id / client_secret', async () => {
      fetchMock.mockResolvedValueOnce(initOk()).mockResolvedValueOnce(beginOk());
      const { sessionId } = await svc.start('dingtalk');
      advance(10_000);
      fetchMock.mockResolvedValueOnce(okJson({
        errcode: 0, status: 'SUCCESS', client_id: 'dk_1', client_secret: 'ds_1',
      }));

      const r = await svc.status(sessionId);
      expect(r.status).toBe('success');
      expect(r.credentials).toEqual({ clientId: 'dk_1', secret: 'ds_1' });
    });

    it('status：FAIL 与 EXPIRED 如实回传', async () => {
      fetchMock.mockResolvedValueOnce(initOk()).mockResolvedValueOnce(beginOk());
      const { sessionId } = await svc.start('dingtalk');
      advance(10_000);
      fetchMock.mockResolvedValueOnce(okJson({ errcode: 0, status: 'FAIL', fail_reason: '用户拒绝' }));
      const failed = await svc.status(sessionId);
      expect(failed.status).toBe('error');
      expect(failed.message).toContain('用户拒绝');

      fetchMock.mockResolvedValueOnce(initOk()).mockResolvedValueOnce(beginOk());
      const second = await svc.start('dingtalk');
      advance(10_000);
      fetchMock.mockResolvedValueOnce(okJson({ errcode: 0, status: 'EXPIRED' }));
      expect((await svc.status(second.sessionId)).status).toBe('expired');
    });
  });

  describe('企业微信（wecombot）', () => {
    it('start：generate 取 scode 与授权地址', async () => {
      fetchMock.mockResolvedValueOnce(okJson({
        data: { scode: 'sc-1', auth_url: 'https://work.weixin.qq.com/ai/qc/c?s=sc-1' },
      }));

      const r = await svc.start('wecombot');
      expect(r.platform).toBe('wecombot');
      expect(r.qrUrl).toContain('work.weixin.qq.com');
      expect(fetchMock.mock.calls[0][0]).toContain('/ai/qc/generate');
    });

    it('status：success 下发 BotID 与 Secret', async () => {
      fetchMock.mockResolvedValueOnce(okJson({
        data: { scode: 'sc-1', auth_url: 'https://work.weixin.qq.com/ai/qc/c?s=sc-1' },
      }));
      const { sessionId } = await svc.start('wecombot');
      advance(10_000);
      fetchMock.mockResolvedValueOnce(okJson({
        data: { status: 'success', bot_info: { botid: 'bot-1', secret: 'sec-1' } },
      }));

      const r = await svc.status(sessionId);
      expect(r.status).toBe('success');
      expect(r.credentials).toEqual({ clientId: 'bot-1', secret: 'sec-1' });
    });

    it('status：expired 如实回传', async () => {
      fetchMock.mockResolvedValueOnce(okJson({
        data: { scode: 'sc-1', auth_url: 'https://work.weixin.qq.com/ai/qc/c?s=sc-1' },
      }));
      const { sessionId } = await svc.start('wecombot');
      advance(10_000);
      fetchMock.mockResolvedValueOnce(okJson({ data: { status: 'expired' } }));

      expect((await svc.status(sessionId)).status).toBe('expired');
    });
  });

  describe('QQ 官方（qqofficial）', () => {
    it('start：本地生成 32 字节密钥并提交，扫码地址带 task_id', async () => {
      fetchMock.mockResolvedValueOnce(okJson({ retcode: 0, msg: 'success', data: { task_id: 'task-1' } }));

      const r = await svc.start('qqofficial');
      expect(r.platform).toBe('qqofficial');
      expect(r.qrUrl).toContain('task_id=task-1');
      const key = Buffer.from(jsonBodyAt(0).key, 'base64');
      expect(key.length).toBe(32);
    });

    it('status：成功后用同一把密钥解密凭据', async () => {
      fetchMock.mockResolvedValueOnce(okJson({ retcode: 0, data: { task_id: 'task-1' } }));
      const { sessionId } = await svc.start('qqofficial');
      const key = Buffer.from(jsonBodyAt(0).key, 'base64');

      // 按上游布局构造密文：nonce(12B) | ciphertext | tag(16B)
      const nonce = randomBytes(12);
      const cipher = createCipheriv('aes-256-gcm', key, nonce);
      const ciphertext = Buffer.concat([cipher.update('sec-1', 'utf8'), cipher.final()]);
      const payload = Buffer.concat([nonce, ciphertext, cipher.getAuthTag()]).toString('base64');

      advance(10_000);
      fetchMock.mockResolvedValueOnce(okJson({
        retcode: 0,
        data: { status: 2, bot_appid: '10200', bot_encrypt_secret: payload },
      }));

      const r = await svc.status(sessionId);
      expect(r.status).toBe('success');
      expect(r.credentials).toEqual({ clientId: '10200', secret: 'sec-1' });
    });

    it('status：status=3 视为二维码过期', async () => {
      fetchMock.mockResolvedValueOnce(okJson({ retcode: 0, data: { task_id: 'task-1' } }));
      const { sessionId } = await svc.start('qqofficial');
      advance(10_000);
      fetchMock.mockResolvedValueOnce(okJson({ retcode: 0, data: { status: 3 } }));

      expect((await svc.status(sessionId)).status).toBe('expired');
    });
  });

  describe('Zalo（zalo）', () => {
    const startOk = () => okJson({
      ok: true,
      result: { loginUrl: 'https://zalo.me/s/abc/?zbsk=zk', zbsk: 'zk' },
    });

    it('start：取登录地址与 zbsk', async () => {
      fetchMock.mockResolvedValueOnce(startOk());

      const r = await svc.start('zalo');
      expect(r.platform).toBe('zalo');
      expect(r.qrUrl).toContain('zalo.me');
    });

    it('start：登录地址不是官方域名时拒绝', async () => {
      fetchMock.mockResolvedValueOnce(okJson({
        ok: true,
        result: { loginUrl: 'https://evil.example.com/x', zbsk: 'zk' },
      }));

      await expect(svc.start('zalo')).rejects.toThrow('登录地址不合法');
    });

    it('status：HTTP 202 视为等待中', async () => {
      fetchMock.mockResolvedValueOnce(startOk());
      const { sessionId } = await svc.start('zalo');
      advance(10_000);
      fetchMock.mockResolvedValueOnce(rawJson(202, { ok: true, description: 'Login pending', error_code: 202 }));

      expect((await svc.status(sessionId)).status).toBe('waiting');
    });

    it('status：HTTP 498 视为二维码过期', async () => {
      fetchMock.mockResolvedValueOnce(startOk());
      const { sessionId } = await svc.start('zalo');
      advance(10_000);
      fetchMock.mockResolvedValueOnce(rawJson(498, { ok: false }));

      expect((await svc.status(sessionId)).status).toBe('expired');
    });

    it('status：登录成功后回传 botToken', async () => {
      fetchMock.mockResolvedValueOnce(startOk());
      const { sessionId } = await svc.start('zalo');
      advance(10_000);
      fetchMock.mockResolvedValueOnce(okJson({ ok: true, result: { isLogin: true, botToken: 'zt-1' } }));

      const r = await svc.status(sessionId);
      expect(r.status).toBe('success');
      expect(r.credentials).toEqual({ token: 'zt-1' });
    });
  });

  describe('通用行为', () => {
    it('start：未接入扫码登录的平台明确报错，不静默成功', async () => {
      await expect(svc.start('slack')).rejects.toThrow('Slack 快速配置');
      await expect(svc.start('unknown-platform')).rejects.toThrow('该平台暂未接入扫码登录');
      expect(fetchMock).not.toHaveBeenCalled();
    });

    it('status：会话不存在时给出可重试提示', async () => {
      const r = await svc.status('not-exist');
      expect(r.status).toBe('error');
      expect(r.message).toContain('重新发起扫码');
    });

    it('cancel：会话立即释放，后续查询按不存在处理', async () => {
      fetchMock.mockResolvedValueOnce(okJson({ qrcode: 'qr-123', qrcode_img_content: 'u' }));
      const { sessionId } = await svc.start('weixin');
      svc.cancel(sessionId);
      const r = await svc.status(sessionId);
      expect(r.status).toBe('error');
    });
  });
});
