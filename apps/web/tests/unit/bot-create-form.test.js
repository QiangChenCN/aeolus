import { describe, it, expect, vi, beforeEach } from 'vitest';
import { mount, flushPromises } from '@vue/test-utils';
import BotSectionView from '../../src/features/bot-console/BotSectionView.vue';

// 渠道清单：钉钉（有 clientId/secret 槽位）、电报（只有 token）、OneBot（有下拉 + 条件字段）。
const { CHANNELS } = vi.hoisted(() => ({
  CHANNELS: [
    {
      type: 'dingtalk', label: '钉钉', supported: true, selectable: true, capabilities: ['stream'],
      credentialFields: [
        { key: 'clientId', label: 'AppKey', type: 'string', required: true },
        { key: 'secret', label: 'AppSecret', type: 'secret', required: true, secret: true },
        { key: 'aiCardTyping', label: '使用卡片回复', type: 'boolean', default: true },
      ],
    },
    {
      type: 'telegram-omni', label: '电报', supported: false, selectable: true, capabilities: [],
      credentialFields: [
        { key: 'token', label: '机器人令牌', type: 'string', required: true, secret: true },
        { key: 'markdown_card', label: 'Markdown 卡片', type: 'boolean', default: true },
      ],
    },
    {
      type: 'onebot-v11', label: 'OneBot v11', supported: false, selectable: true, capabilities: [],
      credentialFields: [
        {
          key: 'connection_mode', label: '连接模式', type: 'select', required: true, default: 'reverse_ws',
          options: [{ value: 'reverse_ws', label: '反向 WS' }, { value: 'forward_ws', label: '正向 WS' }],
        },
        { key: 'access-token', label: '访问令牌', type: 'string', required: true, secret: true },
        {
          key: 'ws_url', label: '协议端地址', type: 'string',
          showIf: { field: 'connection_mode', operator: 'eq', value: 'forward_ws' },
        },
      ],
    },
    // 同名的新旧两条（上游旧版适配器与新版同名）+ 本项目没有网关实现的渠道。
    {
      type: 'discord-omni', label: 'Discord', supported: false, selectable: true,
      categories: ['popular'], capabilities: [],
      credentialFields: [{ key: 'token', label: '机器人令牌', type: 'string', required: true, secret: true }],
    },
    {
      type: 'discord-legacy', label: 'Discord', legacy: true, supported: false, selectable: true,
      categories: ['popular'], capabilities: [],
      credentialFields: [{ key: 'token', label: '机器人令牌', type: 'string', required: true, secret: true }],
    },
  ],
}));

vi.mock('@shared/api/dashboards.js', () => ({
  fetchCron: vi.fn(async () => ({ items: [] })),
  fetchBots: vi.fn(async () => ({ bots: [] })),
  createBotDefinition: vi.fn(async () => ({ ok: true, bot: { id: 'b1' } })),
  fetchBotConsole: vi.fn(async () => ({})),
  saveBotConsole: vi.fn(async () => ({ ok: true })),
  searchBotConsole: vi.fn(async () => ({ items: [] })),
  saveBotLlmSettings: vi.fn(async () => ({ ok: true })),
  testBotModel: vi.fn(async () => ({ ok: true })),
  fetchBotChannels: vi.fn(async () => ({ channels: CHANNELS })),
  fetchBotConfig: vi.fn(async () => ({ config: { botEnabled: true } })),
  saveBotConfig: vi.fn(async () => ({ ok: true })),
  reloadBot: vi.fn(async () => ({ ok: true })),
  fetchBotStatus: vi.fn(async () => ({ gatewayConnected: false, bots: [] })),
  fetchBotCredentials: vi.fn(async () => ({ groups: [] })),
  saveBotCredentials: vi.fn(async () => ({ ok: true })),
  patchBot: vi.fn(async () => ({ ok: true })),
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

vi.mock('vue-router', () => ({
  useRoute: () => ({ query: {}, meta: { section: 'accounts' } }),
  useRouter: () => ({ replace: vi.fn(), push: vi.fn() }),
}));

/** 创建面板里所有 label 文案（含 el-form-item 与动态表单渲染器）。 */
function labels(w) {
  return w.findAll('.el-form-item__label, .df-label').map((n) => n.text().replace(/\s*\*$/, '').trim());
}

async function mountCreate() {
  const w = mount(BotSectionView, {
    global: { stubs: { 'el-dialog': true, 'el-table': true, 'el-table-column': true } },
  });
  await flushPromises();
  w.vm.openCreate();
  await w.vm.$nextTick();
  return w;
}

/**
 * 新建机器人面板：LangBot 建机器人时就要填平台凭据，
 * 本项目原来只收名称/适配器，token 类平台只能建完再补——这里锁住补齐后的行为。
 */
describe('新建机器人面板按渠道清单收集凭据', () => {
  beforeEach(() => { vi.clearAllMocks(); });

  it('默认不预选适配器（对齐 LangBot：adapter 为空、enable 为 true）', async () => {
    const w = await mountCreate();
    expect(w.vm.createForm.adapter).toBe('');
    expect(w.vm.createForm.enable).toBe(true);
    // 未选适配器时没有动态凭据字段
    expect(labels(w)).not.toContain('AppKey');
  });

  it('选中钉钉后按清单渲染 clientId / secret 槽位，不重复渲染内置开关', async () => {
    const w = await mountCreate();
    w.vm.selectAdapter('dingtalk');
    await w.vm.$nextTick();
    const ls = labels(w);
    expect(ls).toContain('AppKey');
    expect(ls).toContain('AppSecret');
    expect(ls).not.toContain('使用卡片回复');
  });

  it('切到电报：按清单渲染 token 与布尔字段，旧平台凭据清空', async () => {
    const w = await mountCreate();
    w.vm.createForm.clientId = 'old-key';
    w.vm.selectAdapter('telegram-omni');
    await w.vm.$nextTick();

    const ls = labels(w);
    expect(ls).toContain('机器人令牌');
    expect(ls).toContain('Markdown 卡片');
    expect(ls).not.toContain('AppKey');
    expect(w.vm.createForm.clientId).toBe('');
    expect(w.vm.createForm.secret).toBe('');
    // 默认值按字段类型填好
    expect(w.vm.createForm.extra.markdown_card).toBe(true);
  });

  it('条件字段：show_if 不命中时不渲染', async () => {
    const w = await mountCreate();
    w.vm.selectAdapter('onebot-v11');
    await w.vm.$nextTick();
    expect(labels(w)).not.toContain('协议端地址');

    w.vm.createForm.extra.connection_mode = 'forward_ws';
    await w.vm.$nextTick();
    expect(labels(w)).toContain('协议端地址');
  });

  it('提交时把动态字段一并提交（值按类型转字符串）', async () => {
    const w = await mountCreate();
    w.vm.selectAdapter('telegram-omni');
    w.vm.createForm.name = '我的电报机器人';
    w.vm.createForm.extra.token = 'tok-1';
    w.vm.createForm.extra.markdown_card = false;
    await w.vm.submitCreate();

    const { createBotDefinition } = await import('@shared/api/dashboards.js');
    const payload = createBotDefinition.mock.calls[0][0];
    expect(payload.name).toBe('我的电报机器人');
    expect(payload.adapter).toBe('telegram-omni');
    expect(payload.extra.token).toBe('tok-1');
    expect(payload.extra.markdown_card).toBe('false');
  });

  it('扫码授权成功后回填到创建面板的凭据', async () => {
    const w = await mountCreate();
    w.vm.selectAdapter('telegram-omni');
    w.vm.onCreateQrSuccess({ token: 'tok-2', unknown_field: 'x' });
    expect(w.vm.createForm.extra.token).toBe('tok-2');
    expect(w.vm.createForm.extra.unknown_field).toBeUndefined();
  });
});

/**
 * 选择适配器画廊（对齐 LangBot 的 adapter-gallery）：
 * 旧版适配器单列一组，同名的新旧两条不会并排出现；未实现的渠道显式标出来。
 */
describe('新建机器人面板的适配器画廊', () => {
  beforeEach(() => { vi.clearAllMocks(); });

  /** 画廊里的分组：标题 → 该组的卡片文本。 */
  function galleryGroups(w) {
    return w.findAll('.bs-adapter-group').map((g) => ({
      title: g.find('h4').text(),
      cards: g.findAll('.bs-adapter-card').map((c) => c.text()),
    }));
  }

  it('旧版适配器单列一组，同名的新版不进旧版组', async () => {
    const w = await mountCreate();
    const groups = galleryGroups(w);
    const legacy = groups.find((g) => g.title === '旧版适配器');
    expect(legacy).toBeTruthy();
    expect(legacy.cards.join('|')).toContain('Discord');
    // 新版 Discord 留在分类组里，不与旧版并排
    const popular = groups.find((g) => g.title === '热门');
    expect(popular.cards.join('|')).toContain('Discord');
    expect(popular.cards.filter((c) => c.includes('Discord')).length).toBe(1);
    expect(legacy.cards.filter((c) => c.includes('Discord')).length).toBe(1);
  });

  it('卡片标出「过时」与「未实现」，不会静默选到跑不通的渠道', async () => {
    const w = await mountCreate();
    const cards = w.findAll('.bs-adapter-card');
    const legacyCard = cards.find((c) => c.text().includes('Discord') && c.text().includes('过时'));
    const omniCard = cards.find((c) => c.text().includes('Discord') && !c.text().includes('过时'));
    expect(legacyCard).toBeTruthy();
    expect(omniCard).toBeTruthy();
    // 本项目只实现了钉钉 / 企微 / 个人微信，其余渠道只是保存配置、不会建连
    expect(omniCard.text()).toContain('未实现');
    expect(legacyCard.text()).toContain('未实现');
    const dingtalkCard = cards.find((c) => c.text().includes('钉钉'));
    expect(dingtalkCard.text()).not.toContain('未实现');
  });
});
