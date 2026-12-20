import { describe, it, expect, vi, beforeEach } from 'vitest';
import { mount } from '@vue/test-utils';
import BotDetailView from '../../src/features/bot-console/BotDetailView.vue';

// 渠道清单（对齐后端 /bot/channels 的 manifest 形态）。
const CHANNELS = [
  {
    type: 'dingtalk', label: '钉钉', description: '钉钉 Stream 长连接',
    capabilities: ['text', 'markdown', 'card', 'stream'], supported: true,
    credentialFields: [
      { key: 'clientId', label: 'AppKey', type: 'text', required: true, placeholder: '钉钉应用 AppKey' },
      { key: 'secret', label: 'AppSecret', type: 'password', required: true, secret: true },
      { key: 'aiCardTyping', label: '使用卡片回复', type: 'boolean', default: true },
    ],
  },
  {
    // 无 clientId/secret 槽位：应不渲染「客户端ID/密钥」空框
    type: 'onebot-v11', label: 'OneBot v11', description: 'OneBot v11 协议端',
    capabilities: [], supported: false,
    credentialFields: [
      { key: 'connection_mode', label: '连接模式', type: 'select', required: true, default: 'reverse_ws',
        options: [{ value: 'reverse_ws', label: '反向 WS' }, { value: 'forward_ws', label: '正向 WS' }] },
      { key: 'access-token', label: '访问令牌', type: 'password', required: true, secret: true, default: '' },
      { key: 'self_id', label: '机器人 QQ 号', type: 'text', default: '' },
    ],
  },
  {
    type: 'telegram-omni', label: '电报', description: 'Telegram Bot',
    capabilities: [], supported: false,
    credentialFields: [
      { key: 'token', label: '机器人令牌', type: 'password', required: true, secret: true, default: '' },
      { key: 'markdown_card', label: 'Markdown 卡片', type: 'boolean', default: true },
      { key: 'enable-stream-reply', label: '流式回复', type: 'boolean', default: false },
    ],
  },
];

const BOT = {
  id: 'b1', name: '测试机器人', description: '', adapter: 'dingtalk', enable: true,
  adapter_config: {
    clientId: 'app-key', type: 'dingtalk', queryTimeout: 60, aiCardTyping: true,
    extra: {}, secretMask: '******', hasSecret: true,
  },
  command_settings: { enabled: true, prefixes: ['/'], builtin: {} },
  event_bindings: [], message_policy: {},
};

// mock 共享 API 层：配置页不依赖真实网络
vi.mock('@shared/api/dashboards.js', () => ({
  fetchBotDiagnostics: vi.fn(async () => ({ events: [] })),
  fetchBotConsoleMetrics: vi.fn(async () => ({ sessions: [] })),
  fetchBotRouteMatches: vi.fn(async () => ({ matches: {} })),
  updateBotDefinition: vi.fn(async () => ({ ok: true })),
  deleteBotDefinition: vi.fn(async () => ({ ok: true })),
  dryRunBotRoute: vi.fn(async () => ({ ok: true })),
  startBotQrLogin: vi.fn(async () => ({ ok: true, sessionId: 'sid', qrUrl: 'https://qr' })),
  fetchBotQrLoginStatus: vi.fn(async () => ({ ok: true, status: 'waiting' })),
  cancelBotQrLogin: vi.fn(async () => ({ ok: true })),
}));

function mountDetail(bot = BOT) {
  return mount(BotDetailView, {
    props: { bot, commands: [], channels: CHANNELS },
    global: { stubs: { 'el-dialog': true, 'el-table': true, 'el-table-column': true } },
  });
}

/** 取出配置项区域里所有 label 文案（按渲染顺序）。 */
function labels(w) {
  // .bl-label：页面内置槽位；.df-label：动态表单渲染器（按渠道清单分发控件）。
  return w.findAll('.bl-label, .df-label').map((n) => n.text().replace(/\s*\*$/, '').trim());
}

describe('BotDetailView 配置项按 manifest 渲染', () => {
  beforeEach(() => { vi.clearAllMocks(); });

  it('钉钉：clientId/secret 各渲染一次，不与动态字段重复', () => {
    const w = mountDetail();
    const ls = labels(w);
    expect(ls.filter((x) => x === 'AppKey').length).toBe(1);
    expect(ls.filter((x) => x === 'AppSecret').length).toBe(1);
    // aiCardTyping 走专用开关，不作为动态字段再渲染一遍
    expect(ls.filter((x) => x === '使用卡片回复').length).toBe(0);
  });

  it('切到无 clientId 的适配器：不再显示客户端ID/密钥空框，字段按 manifest 渲染', async () => {
    const w = mountDetail();
    const select = w.find('.el-select');
    expect(select.exists()).toBe(true);

    await w.find('select, .el-select__wrapper').exists();
    // 直接驱动组件的适配器切换逻辑（等价于用户在下拉里选 OneBot v11）
    w.vm.draft.adapter = 'onebot-v11';
    await w.vm.onAdapterChange();
    await w.vm.$nextTick();

    const ls = labels(w);
    expect(ls).toContain('连接模式');
    expect(ls).toContain('访问令牌');
    expect(ls).toContain('机器人 QQ 号');
    expect(ls).not.toContain('AppKey');
    expect(ls).not.toContain('AppSecret');
    // 切换后旧平台凭据被清空
    expect(w.vm.draft.adapter_config.clientId).toBe('');
    expect(w.vm.draft.secret).toBe('');
    expect(w.vm.draft.adapter_config.extra.connection_mode).toBe('reverse_ws');
  });

  it('extra 按 manifest 还原类型：布尔 "false" 不被当成真值', () => {
    const w = mountDetail({
      ...BOT,
      adapter: 'telegram-omni',
      adapter_config: {
        ...BOT.adapter_config, type: 'telegram-omni', clientId: '',
        extra: { token: '******', markdown_card: 'false', 'enable-stream-reply': 'true' },
      },
    });
    const extra = w.vm.draft.adapter_config.extra;
    expect(extra.markdown_card).toBe(false);
    expect(extra['enable-stream-reply']).toBe(true);
    expect(extra.token).toBe('******');
  });

  it('保存时 extra 转字符串提交，secret 占位符原样回传', async () => {
    const w = mountDetail({
      ...BOT,
      adapter: 'telegram-omni',
      adapter_config: {
        ...BOT.adapter_config, type: 'telegram-omni', clientId: '',
        extra: { token: '******', markdown_card: 'false' },
      },
    });
    await w.vm.save();
    const { updateBotDefinition } = await import('@shared/api/dashboards.js');
    const patch = updateBotDefinition.mock.calls[0][1];
    expect(patch.adapter).toBe('telegram-omni');
    expect(patch.adapter_config.extra.token).toBe('******');
    expect(patch.adapter_config.extra.markdown_card).toBe('false');
  });
});

/**
 * 扫码登录入口（对齐 LangBot 的 qr-code-login 字段）：
 * 入口独占一张卡片，字段区不再重复渲染；扫码成功后凭据回填到对应字段。
 */
describe('BotDetailView 扫码登录入口', () => {
  const WEIXIN_CHANNEL = {
    type: 'weixin', label: '个人微信机器人', description: '微信官方个人助手，扫码即可登录使用',
    supported: false, capabilities: [], qrLoginSupported: true,
    credentialFields: [
      { key: 'base_url', label: 'API 基础地址', type: 'text', required: true },
      { key: 'qr-login', label: '扫码登录', type: 'info', description: '使用微信扫码授权，自动填写令牌', loginPlatform: 'weixin' },
      { key: 'token', label: '令牌', type: 'password', secret: true },
      { key: 'account_id', label: '账号标识', type: 'text' },
    ],
  };

  const WEIXIN_BOT = {
    ...BOT,
    adapter: 'weixin',
    adapter_config: { ...BOT.adapter_config, type: 'weixin', clientId: '', extra: {} },
  };

  function mountWeixin() {
    return mount(BotDetailView, {
      props: { bot: WEIXIN_BOT, commands: [], channels: [...CHANNELS, WEIXIN_CHANNEL] },
      global: { stubs: { 'el-dialog': true, 'el-table': true, 'el-table-column': true } },
    });
  }

  it('渲染扫码登录卡片，且该字段不在配置项字段区重复出现', () => {
    const w = mountWeixin();
    expect(w.find('.bl-app-card').exists()).toBe(true);
    expect(w.find('.bl-app-title').text()).toContain('扫码登录');
    // 字段区只渲染表单字段，扫码入口由卡片独占
    expect(labels(w)).not.toContain('扫码登录');
  });

  it('扫码成功后把令牌、地址与账号标识回填到对应字段', () => {
    const w = mountWeixin();
    w.vm.onQrLoginSuccess({
      token: 'tok-1',
      base_url: 'https://ilinkai.weixin.qq.com',
      account_id: 'wx-1',
    });
    const extra = w.vm.draft.adapter_config.extra;
    expect(extra.token).toBe('tok-1');
    expect(extra.base_url).toBe('https://ilinkai.weixin.qq.com');
    expect(extra.account_id).toBe('wx-1');
  });

  it('未知键不回填，避免把外部返回的杂项塞进配置', () => {
    const w = mountWeixin();
    w.vm.onQrLoginSuccess({ token: 'tok-1', unknown_field: 'x' });
    expect(w.vm.draft.adapter_config.extra.unknown_field).toBeUndefined();
    expect(w.vm.draft.adapter_config.extra.token).toBe('tok-1');
  });
});
