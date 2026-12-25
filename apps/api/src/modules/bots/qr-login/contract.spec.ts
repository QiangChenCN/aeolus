import { createCipheriv, randomBytes } from 'node:crypto';
import { CHANNEL_MANIFESTS, isDisplayField } from '../channel-manifest.js';
import { QR_LOGIN_PROVIDERS, QR_LOGIN_UNSUPPORTED } from './index.js';
import { QR_LOGIN_PLATFORMS, QrLoginPlatform } from './types.js';

/**
 * 扫码登录的「凭据键 ↔ 清单字段」契约。
 *
 * 前端回填的规则是：只认渠道清单（manifest）里 credentialFields 声明过的键，
 * 没声明的键会被静默丢弃。也就是说上游一旦改了凭据键名，用户看到的现象是
 * 「扫码成功了但表单还是空的」，而不是任何报错——非常难排查。
 *
 * 这里把两端钉在一起：
 *   provider.credentialKeys  ⊆  清单 credentialFields 的 key
 *   provider 实际产出的键    ⊆  provider.credentialKeys
 * 任何一边漂移都会在 CI 里直接失败。
 */
describe('扫码登录凭据契约', () => {
  const okJson = (body: unknown) => ({
    ok: true,
    status: 200,
    text: async () => JSON.stringify(body),
  });

  /** 按 loginPlatform 找到声明了该扫码入口的渠道。 */
  const manifestOf = (platform: string) =>
    // 新版适配器优先：旧版适配器（*-legacy）声明同样的扫码入口，
    // 但它不是用户实际在用的那个，契约要守住真正生效的那条链路。
    CHANNEL_MANIFESTS.find(
      (m) => !m.legacy && m.credentialFields.some((f) => f.loginPlatform === platform),
    )
    || CHANNEL_MANIFESTS.find((m) => m.credentialFields.some((f) => f.loginPlatform === platform));

  /** 渠道清单里声明的凭据字段键（不含扫码入口等展示型字段）。 */
  const fieldKeysOf = (platform: string) =>
    (manifestOf(platform)?.credentialFields || [])
      .filter((f) => !isDisplayField(f))
      .map((f) => f.key);

  let fetchMock: jest.Mock;

  beforeEach(() => {
    fetchMock = jest.fn();
    (global as unknown as { fetch: jest.Mock }).fetch = fetchMock;
  });

  afterEach(() => {
    jest.restoreAllMocks();
  });

  it('已接入平台清单与 provider 注册表完全一致', () => {
    expect(Object.keys(QR_LOGIN_PROVIDERS).sort()).toEqual([...QR_LOGIN_PLATFORMS].sort());
  });

  it('清单里声明了扫码入口但未接入的平台，必须写明原因', () => {
    const declared = new Set<string>();
    for (const m of CHANNEL_MANIFESTS) {
      for (const f of m.credentialFields) {
        if (f.loginPlatform) declared.add(f.loginPlatform);
      }
    }
    const supported = new Set<string>(QR_LOGIN_PLATFORMS);
    const missing = [...declared].filter((p) => !supported.has(p));
    // 每个「声明了但没接入」的平台都要有面向用户的原因说明，避免前端按钮点了没反应
    for (const p of missing) {
      expect(QR_LOGIN_UNSUPPORTED[p]).toBeTruthy();
      expect(QR_LOGIN_UNSUPPORTED[p].length).toBeGreaterThan(0);
    }
    // 本项目已知只有 Slack 走 OAuth 快速配置，不进二维码流程
    expect(missing).toEqual(['slack']);
  });

  describe.each([...QR_LOGIN_PLATFORMS])('平台 %s', (platform: QrLoginPlatform) => {
    const provider = QR_LOGIN_PROVIDERS[platform];

    it('provider 声明的凭据键都在渠道清单里声明过', () => {
      expect(provider.platform).toBe(platform);
      expect(provider.credentialKeys.length).toBeGreaterThan(0);
      const fields = fieldKeysOf(platform);
      for (const key of provider.credentialKeys) {
        expect(fields).toContain(key);
      }
    });

    it('授权成功后实际产出的凭据键与声明一致，且能落到清单字段上', async () => {
      const { state, credentials } = await pollToSuccess(platform);
      const produced = Object.keys(credentials).filter((k) => credentials[k] !== undefined);

      // 实际产出 ⊆ 声明
      for (const key of produced) {
        expect(provider.credentialKeys).toContain(key);
      }
      // 声明 ⊆ 实际产出（不允许声明了却从不产出，那会让契约失去意义）
      expect([...provider.credentialKeys].sort()).toEqual([...produced].sort());
      // 实际产出 ⊆ 清单字段（这是前端回填成功的充要条件）
      const fields = fieldKeysOf(platform);
      for (const key of produced) {
        expect(fields).toContain(key);
      }
      // state 也必须带得上：poll 依赖会话状态
      expect(state).toBeTruthy();
    });
  });

  it('凭据键成对出现：给了应用 ID 就必须给应用密钥', () => {
    for (const [platform, provider] of Object.entries(QR_LOGIN_PROVIDERS)) {
      const keys = provider.credentialKeys;
      if (keys.includes('clientId')) {
        expect(keys).toContain('secret');
      }
      // token 型平台（个人微信 / Zalo）不产出 clientId，避免混填
      if (keys.includes('token')) {
        expect(keys).not.toContain('clientId');
      }
      expect(Object.keys(QR_LOGIN_UNSUPPORTED)).not.toContain(platform);
    }
  });

  /** 驱动某个平台的 provider 走完「拉码 → 授权成功」，返回会话状态与凭据。 */
  async function pollToSuccess(platform: QrLoginPlatform): Promise<{
    state: Record<string, unknown>;
    credentials: Record<string, string | undefined>;
  }> {
    const provider = QR_LOGIN_PROVIDERS[platform];
    switch (platform) {
      case 'weixin': {
        fetchMock.mockResolvedValueOnce(okJson({ qrcode: 'qr-1', qrcode_img_content: 'https://qr/1' }));
        const st = await provider.start();
        fetchMock.mockResolvedValueOnce(okJson({
          status: 'confirmed', bot_token: 'tok-1', baseurl: 'https://ilink2.weixin.qq.com', ilink_bot_id: 'acct-1',
        }));
        const r = await provider.poll(st.state, {});
        return { state: st.state, credentials: r.credentials || {} };
      }
      case 'feishu': {
        fetchMock
          .mockResolvedValueOnce(okJson({ nonce: 'n', supported_auth_methods: ['client_secret'] }))
          .mockResolvedValueOnce(okJson({
            device_code: 'dev-1', user_code: 'AAAA-BBBB',
            verification_uri: 'https://open.feishu.cn/p', verification_uri_complete: 'https://open.feishu.cn/p?c=1',
            expires_in: 3600, interval: 5,
          }));
        const st = await provider.start();
        fetchMock.mockResolvedValueOnce(okJson({ client_id: 'cli-1', client_secret: 'sec-1' }));
        const r = await provider.poll(st.state, {});
        return { state: st.state, credentials: r.credentials || {} };
      }
      case 'dingtalk': {
        fetchMock
          .mockResolvedValueOnce(okJson({ errcode: 0, expires_in: 300, nonce: 'n' }))
          .mockResolvedValueOnce(okJson({
            errcode: 0, device_code: 'dc-1', expires_in: 7200, interval: 2,
            verification_uri_complete: 'https://open-dev.dingtalk.com/x?user_code=A-B',
          }));
        const st = await provider.start();
        fetchMock.mockResolvedValueOnce(okJson({ errcode: 0, status: 'SUCCESS', client_id: 'dk-1', client_secret: 'ds-1' }));
        const r = await provider.poll(st.state, {});
        return { state: st.state, credentials: r.credentials || {} };
      }
      case 'wecombot': {
        fetchMock.mockResolvedValueOnce(okJson({
          data: { scode: 'sc-1', auth_url: 'https://work.weixin.qq.com/ai/qc/c?s=sc-1' },
        }));
        const st = await provider.start();
        fetchMock.mockResolvedValueOnce(okJson({
          data: { status: 'success', bot_info: { botid: 'bot-1', secret: 'sec-1' } },
        }));
        const r = await provider.poll(st.state, {});
        return { state: st.state, credentials: r.credentials || {} };
      }
      case 'qqofficial': {
        fetchMock.mockResolvedValueOnce(okJson({ retcode: 0, msg: 'success', data: { task_id: 'task-1' } }));
        const st = await provider.start();
        const key = Buffer.from(JSON.parse(fetchMock.mock.calls[0][1].body as string).key, 'base64');
        // 上游按 nonce(12B) | ciphertext | tag(16B) 布局回传密文
        const nonce = randomBytes(12);
        const cipher = createCipheriv('aes-256-gcm', key, nonce);
        const ciphertext = Buffer.concat([cipher.update('sec-1', 'utf8'), cipher.final()]);
        const payload = Buffer.concat([nonce, ciphertext, cipher.getAuthTag()]).toString('base64');
        fetchMock.mockResolvedValueOnce(okJson({
          retcode: 0, data: { status: 2, bot_appid: '10200', bot_encrypt_secret: payload },
        }));
        const r = await provider.poll(st.state, {});
        return { state: st.state, credentials: r.credentials || {} };
      }
      case 'zalo': {
        fetchMock.mockResolvedValueOnce(okJson({
          ok: true, result: { loginUrl: 'https://zalo.me/s/abc/?zbsk=zk', zbsk: 'zk' },
        }));
        const st = await provider.start();
        fetchMock.mockResolvedValueOnce(okJson({ ok: true, result: { isLogin: true, botToken: 'zt-1' } }));
        const r = await provider.poll(st.state, {});
        return { state: st.state, credentials: r.credentials || {} };
      }
      default:
        throw new Error(`未覆盖的平台：${platform}`);
    }
  }
});
