import { describe, it, expect, vi, beforeEach } from 'vitest';
import { mount } from '@vue/test-utils';
import BotDetailView from '../../src/features/bot-console/BotDetailView.vue';
import QrCodeLoginDialog from '../../src/features/bot-console/QrCodeLoginDialog.vue';

/**
 * 扫码成功 → 凭据回填的组件接线。
 *
 * 后端契约保证上游只返回渠道清单声明过的键（apps/api/src/modules/bots/qr-login/contract.spec.ts），
 * 这里验证前端这一端：弹窗 emit('success') 之后，表单草稿真的被填上了。
 */

const CHANNELS = [
  {
    type: 'lark-omni', aliases: ['lark-omni'], label: '飞书', description: '飞书长连接',
    capabilities: ['text', 'markdown'], supported: false, selectable: true, qrLoginSupported: true,
    credentialFields: [
      { key: 'one-click-create', label: '一键创建应用', type: 'info', loginPlatform: 'feishu' },
      { key: 'clientId', label: '应用ID', type: 'text', required: true },
      { key: 'secret', label: '应用密钥', type: 'password', required: true, secret: true },
    ],
  },
  {
    type: 'openclaw-weixin', aliases: ['openclaw-weixin'], label: '个人微信机器人', description: '扫码即用',
    capabilities: ['text'], supported: false, selectable: true, qrLoginSupported: true,
    credentialFields: [
      { key: 'qr-login', label: '扫码登录', type: 'info', loginPlatform: 'weixin' },
      { key: 'base_url', label: 'API 基础地址', type: 'text' },
      { key: 'token', label: '令牌', type: 'password', secret: true },
      { key: 'account_id', label: '账号标识', type: 'text' },
    ],
  },
];

const BOT = {
  id: 'b1', name: '测试机器人', description: '', adapter: 'lark-omni', enable: true,
  adapter_config: {
    clientId: '', type: 'lark-omni', queryTimeout: 60, aiCardTyping: false,
    extra: {}, secretMask: '', hasSecret: false,
  },
  command_settings: { enabled: true, prefixes: ['/'], builtin: {} },
  event_bindings: [], message_policy: {},
};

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

/** 模拟扫码成功：弹窗 emit success。 */
async function emitQrSuccess(w, credentials) {
  w.findComponent(QrCodeLoginDialog).vm.$emit('success', credentials);
  await w.vm.$nextTick();
}

describe('BotDetailView 扫码成功后的凭据回填', () => {
  beforeEach(() => { vi.clearAllMocks(); });

  it('飞书：应用 ID 与应用密钥填进对应输入框', async () => {
    const w = mountDetail();
    expect(w.vm.draft.adapter_config.clientId).toBe('');

    await emitQrSuccess(w, { clientId: 'cli_abc', secret: 'sec_xyz' });

    expect(w.vm.draft.adapter_config.clientId).toBe('cli_abc');
    expect(w.vm.draft.secret).toBe('sec_xyz');
  });

  it('个人微信：令牌 / 地址 / 账号标识落进动态字段', async () => {
    const w = mountDetail({
      ...BOT,
      adapter: 'openclaw-weixin',
      adapter_config: { ...BOT.adapter_config, type: 'openclaw-weixin' },
    });

    await emitQrSuccess(w, {
      token: 'tok_1', base_url: 'https://ilinkai.weixin.qq.com', account_id: 'acct_1',
    });

    expect(w.vm.draft.adapter_config.extra.token).toBe('tok_1');
    expect(w.vm.draft.adapter_config.extra.base_url).toBe('https://ilinkai.weixin.qq.com');
    expect(w.vm.draft.adapter_config.extra.account_id).toBe('acct_1');
    // 个人微信没有 clientId / secret 槽位，不能被凭空造出来
    expect(w.vm.draft.adapter_config.clientId).toBe('');
    expect(w.vm.draft.secret).toBe('');
  });

  it('上游返回清单未声明的键时不写进配置', async () => {
    const w = mountDetail();
    await emitQrSuccess(w, { clientId: 'cli_abc', bogus: 'zzz' });

    expect(w.vm.draft.adapter_config.clientId).toBe('cli_abc');
    expect(w.vm.draft.adapter_config.extra.bogus).toBeUndefined();
  });

  it('扫码入口渠道才渲染「开始扫码」按钮', () => {
    const w = mountDetail();
    const btn = w.findAll('button').find((b) => b.text().includes('开始扫码'));
    expect(btn).toBeTruthy();
  });
});
