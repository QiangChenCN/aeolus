import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import { BotConfigService } from '../bot-config.service.js';
import { WEIXIN_CHANNEL_TYPE } from '../channel-manifest.js';
import { WeixinBotGateway } from './weixin-bot.gateway.js';
import { WeixinClientProvider } from './weixin-client.provider.js';
import { CHANNEL_VERSION, SESSION_EXPIRED_ERRCODE } from './weixin-client.js';

/**
 * P8 个人微信消息运行时：端到端接线证据。
 *
 * 这条链路最容易「看起来都齐了、实际一次消息都收不到」：
 *   渠道清单（type / 扫码入口） → 凭据分组（渠道 + 令牌）
 *   → 客户端提供方（认渠道、建客户端） → 网关（长轮询、收消息、回复）
 *
 * 这里用真实配置服务 + 真实提供方 + 真实网关跑通，只把上游 HTTP 与消息管线换成桩。
 */

const jsonResponse = (payload: unknown) => ({
  ok: true,
  status: 200,
  text: async () => JSON.stringify(payload),
});

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

describe('P8 个人微信消息运行时接线', () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'aeolus-p8-'));
  const configFile = path.join(root, 'apps', 'api', 'config', 'bot_config.json');
  const nest = { get: (key: string) => (key === 'PROJECT_ROOT' ? root : undefined) } as never;

  const originalFetch = global.fetch;
  let fetchMock: jest.Mock;
  /** 本轮建起来的网关：每个用例结束统一停掉并等轮询循环收尾。 */
  const gateways: WeixinBotGateway[] = [];

  /** 写真实配置文件。 */
  const writeConfig = (credentials: unknown[]) => {
    fs.mkdirSync(path.dirname(configFile), { recursive: true });
    fs.writeFileSync(configFile, JSON.stringify({
      version: 3,
      botEnabled: true,
      overrides: {},
      credentials,
      bots: [],
    }));
  };

  const wxGroup = (id: string, over: Record<string, unknown> = {}) => ({
    id,
    label: '个人微信',
    clientId: '',
    secret: '',
    enabled: true,
    type: WEIXIN_CHANNEL_TYPE,
    ...over,
    extra: {
      token: 'tok-abc',
      base_url: 'https://ilink.example.com',
      account_id: 'wx-1',
      ...((over.extra as Record<string, unknown>) || {}),
    },
  });

  /** 网关的外部依赖：消息管线与媒体落库换成桩，其余全是真实实现。 */
  const makeGateway = (cfg: BotConfigService, dispatch: jest.Mock) => {
    const registry = {
      activeRefs: () => ['wx1'],
      timeoutForRef: () => 5,
      dispatch,
    } as never;
    const media = { enrich: async () => {} } as never;
    const provider = new WeixinClientProvider(cfg);
    const gateway = new WeixinBotGateway(provider, cfg, registry, media);
    gateways.push(gateway);
    return { provider, gateway };
  };

  beforeEach(() => {
    fetchMock = jest.fn();
    (global as never as { fetch: unknown }).fetch = fetchMock;
  });

  afterEach(async () => {
    // 停掉轮询并等它收尾：否则残留的长轮询会让 jest 进程迟迟不退出。
    for (const g of gateways.splice(0)) g.onModuleDestroy();
    await sleep(80);
    (global as never as { fetch: unknown }).fetch = originalFetch;
  });

  afterAll(() => fs.rmSync(root, { recursive: true, force: true }));

  describe('① 渠道与凭据接线', () => {
    it('只认「微信渠道 + 已启用 + 有令牌」的分组', () => {
      writeConfig([
        wxGroup('wx1'),
        wxGroup('wx2', { extra: { token: '' } }),        // 没令牌
        wxGroup('wx3', { enabled: false }),               // 分组停用
        { id: 'ding', label: '钉钉', clientId: 'k', secret: 's', enabled: true, type: 'dingtalk' },
      ]);
      const cfg = new BotConfigService(nest);
      const provider = new WeixinClientProvider(cfg);
      expect(provider.availableRefs()).toEqual(['wx1']);
      expect(provider.getClient('wx1')).toBeTruthy();
      expect(provider.getClient('wx2')).toBeNull();
      expect(provider.getClient('wx3')).toBeNull();
      expect(provider.getClient('ding')).toBeNull();
      expect(provider.getAccountId('wx1')).toBe('wx-1');
      expect(provider.getPollTimeoutMs('wx1')).toBe(35000);
    });

    it('上游平台名 openclaw-weixin 是同一渠道的别名，历史配置照样能建连', () => {
      writeConfig([wxGroup('wx1', { type: 'openclaw-weixin' })]);
      const cfg = new BotConfigService(nest);
      const provider = new WeixinClientProvider(cfg);
      expect(provider.availableRefs()).toEqual(['wx1']);
      expect(provider.getClient('wx1')).toBeTruthy();
    });

    it('新建微信机器人时凭据分组是启用的（有真实网关，不能只存配置）', () => {
      writeConfig([]);
      const cfg = new BotConfigService(nest);
      const def = cfg.createBot({ name: '个人微信助手', adapter: WEIXIN_CHANNEL_TYPE });
      expect(def).toBeTruthy();
      const group = cfg.listGroups().find((g) => g.id === def!.id);
      expect(group?.type).toBe(WEIXIN_CHANNEL_TYPE);
      expect(group?.enabled).toBe(true);
    });

    it('扫码令牌存进凭据后，网关真的建连（前端保存 → 网关可用）', async () => {
      writeConfig([]);
      fetchMock.mockImplementation(async () => {
        await sleep(20);
        return jsonResponse({ ret: 0, msgs: [] });
      });
      const cfg = new BotConfigService(nest);
      // 新建微信机器人 → 启用 → 把扫码拿到的令牌存进动态字段（extra.token）。
      const def = cfg.createBot({ name: '个人微信助手', adapter: WEIXIN_CHANNEL_TYPE })!;
      cfg.updateBot(def.id, { enable: true });
      cfg.updateBot(def.id, { adapter_config: { extra: { token: 'tok-from-qr' } } } as never);

      const provider = new WeixinClientProvider(cfg);
      expect(provider.availableRefs()).toEqual([def.id]);
      expect(provider.getClient(def.id)).toBeTruthy();

      const registry = {
        activeRefs: () => [def.id],
        timeoutForRef: () => 5,
        dispatch: jest.fn(),
      } as never;
      const gateway = new WeixinBotGateway(
        provider, cfg, registry, { enrich: async () => {} } as never,
      );
      gateways.push(gateway);
      gateway.onModuleInit();
      await sleep(60);
      expect(gateway.isConnected()).toBe(true);
    });
  });

  describe('② 网关建连', () => {
    it('缺令牌时不建轮询，连接明细标记「缺凭据」', () => {
      writeConfig([wxGroup('wx1', { extra: { token: '', poll_timeout: '1' } })]);
      const cfg = new BotConfigService(nest);
      const { gateway } = makeGateway(cfg, jest.fn());
      gateway.onModuleInit();
      expect(gateway.isConnected()).toBe(false);
      const conns = gateway.listConnections();
      expect(conns.find((c) => c.ref === 'wx1')?.missingCredential).toBe(true);
      expect(fetchMock).not.toHaveBeenCalled();
      gateway.onModuleDestroy();
    });

    it('有令牌时真的建轮询并打上游', async () => {
      writeConfig([wxGroup('wx1', { extra: { poll_timeout: '1' } })]);
      // 每轮都稍微停一下：真实上游是长轮询（挂住到超时），
      // 这里若立刻返回，轮询会空转把内存打满。
      fetchMock.mockImplementation(async () => {
        await sleep(20);
        return jsonResponse({ ret: 0, msgs: [] });
      });
      const cfg = new BotConfigService(nest);
      const { gateway } = makeGateway(cfg, jest.fn());
      gateway.onModuleInit();
      await sleep(60);
      expect(gateway.isConnected()).toBe(true);
      const called = fetchMock.mock.calls.map((c) => String(c[0]));
      expect(called.some((u) => u.includes('ilink/bot/getupdates'))).toBe(true);
      gateway.onModuleDestroy();
    });
  });

  describe('③ 收消息与回复', () => {
    it('收到消息 → 走消息管线 → 回复带上 context_token 发回上游', async () => {
      writeConfig([wxGroup('wx1', { extra: { poll_timeout: '1' } })]);
      const raw = {
        from_user_id: 'u1',
        to_user_id: 'bot',
        message_id: 'm1',
        message_type: 1,
        message_state: 2,
        context_token: 'ctx-token',
        item_list: [{ type: 1, text_item: { text: '你好' } }],
      };
      let served = false;
      fetchMock.mockImplementation(async (url: string) => {
        if (String(url).includes('getupdates')) {
          if (!served) {
            served = true;
            return jsonResponse({ ret: 0, msgs: [raw] });
          }
          await sleep(20);
          return jsonResponse({ ret: 0, msgs: [] });
        }
        return jsonResponse({ ret: 0 });
      });

      const dispatch = jest.fn(async () => ({ kind: 'text' as const, content: '回复内容' }));
      const cfg = new BotConfigService(nest);
      const { gateway } = makeGateway(cfg, dispatch);
      gateway.onModuleInit();

      // 等消息被处理完（回复会打到上游）。
      let sent = false;
      for (let i = 0; i < 50 && !sent; i++) {
        await sleep(20);
        sent = fetchMock.mock.calls.some((c) => String(c[0]).includes('sendmessage'));
      }
      expect(dispatch).toHaveBeenCalledTimes(1);
      expect(dispatch.mock.calls[0][0]).toMatchObject({ rawText: '你好', conversationId: 'u1' });

      const sendCall = fetchMock.mock.calls.find((c) => String(c[0]).includes('sendmessage'))!;
      const body = JSON.parse(String((sendCall[1] as { body: string }).body));
      expect(body.msg.to_user_id).toBe('u1');
      expect(body.msg.context_token).toBe('ctx-token');
      expect(body.msg.item_list[0].text_item.text).toBe('回复内容');
      // 协议版本与上游一致（对齐 LangBot 的 CHANNEL_VERSION）。
      expect(body.base_info.channel_version).toBe(CHANNEL_VERSION);

      gateway.onModuleDestroy();
    });

    it('会话过期（errcode=-14）→ 停止轮询并要求重新扫码', async () => {
      writeConfig([wxGroup('wx1', { extra: { poll_timeout: '1' } })]);
      fetchMock.mockImplementation(async () => {
        await sleep(20);
        return jsonResponse({ ret: SESSION_EXPIRED_ERRCODE });
      });
      const cfg = new BotConfigService(nest);
      const { gateway } = makeGateway(cfg, jest.fn());
      gateway.onModuleInit();

      let stopped = false;
      for (let i = 0; i < 50 && !stopped; i++) {
        await sleep(20);
        stopped = !gateway.isConnected();
      }
      expect(stopped).toBe(true);
      gateway.onModuleDestroy();
    });
  });
});
