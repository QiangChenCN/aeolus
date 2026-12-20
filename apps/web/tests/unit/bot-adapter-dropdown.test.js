import { describe, it, expect, vi } from 'vitest';
import { mount } from '@vue/test-utils';
import fs from 'node:fs';
import path from 'node:path';
import BotDetailView from '../../src/features/bot-console/BotDetailView.vue';

/**
 * 渠道清单：覆盖「同名新旧两条」「未实现渠道」「已下线历史渠道」三类下拉问题。
 * 形态与后端 GET /api/bot/channels 返回的 manifest 一致。
 */
const CHANNELS = [
  {
    type: 'dingtalk', label: '钉钉', supported: true, selectable: true,
    categories: ['popular', 'china'], capabilities: ['stream'], credentialFields: [],
  },
  {
    type: 'discord-omni', label: 'Discord', supported: false, selectable: true,
    categories: ['popular', 'global'], capabilities: [], credentialFields: [],
  },
  {
    type: 'discord-legacy', label: 'Discord', legacy: true, supported: false, selectable: true,
    categories: ['popular', 'global'], capabilities: [], credentialFields: [],
  },
  {
    type: 'feishu', label: '飞书（旧）', legacy: true, supported: false, selectable: false,
    capabilities: [], credentialFields: [],
  },
  {
    type: 'weixin', label: '个人微信机器人', supported: true, selectable: true,
    categories: ['popular'], capabilities: ['text'], credentialFields: [],
  },
];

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

const BOT = {
  id: 'b1', name: '测试机器人', description: '', adapter: 'dingtalk', enable: true,
  adapter_config: {
    clientId: 'app-key', type: 'dingtalk', queryTimeout: 60, aiCardTyping: true,
    extra: {}, secretMask: '******', hasSecret: true,
  },
  command_settings: { enabled: true, prefixes: ['/'], builtin: {} },
  event_bindings: [], message_policy: {},
};

function mountDetail(bot = BOT) {
  return mount(BotDetailView, {
    props: { bot, commands: [], channels: CHANNELS },
    global: { stubs: { 'el-dialog': true, 'el-table': true, 'el-table-column': true } },
  });
}

/** 下拉里的分组（key / label / 条目 type）。 */
function groups(w) {
  return w.vm.adapterGroups.map((g) => ({
    key: g.key, label: g.label, types: g.items.map((c) => c.type),
  }));
}

describe('配置页「平台/适配器选择」下拉', () => {
  it('同名的新旧适配器分属不同分组：新的按分类，旧版进「旧版适配器」', () => {
    const w = mountDetail();
    const g = groups(w);
    expect(g.find((x) => x.key === 'popular')?.types).toContain('discord-omni');
    expect(g.find((x) => x.key === 'legacy')?.types).toContain('discord-legacy');
    // 新版不进旧版组、旧版不进分类组：两条同名条目永远不会被混在一起
    expect(g.find((x) => x.key === 'legacy')?.types).not.toContain('discord-omni');
    expect(g.find((x) => x.key === 'popular')?.types).not.toContain('discord-legacy');
  });

  it('存量机器人正在用的历史渠道（selectable=false）仍出现在下拉里', () => {
    const w = mountDetail({
      ...BOT, adapter: 'feishu',
      adapter_config: { ...BOT.adapter_config, type: 'feishu' },
    });
    const g = groups(w);
    // selectable 的语义是「不出现在新建选择器」，只约束新建、不约束编辑：
    // 渠道不在下拉里时 el-select 找不到匹配项，输入框只会显示原始标识。
    expect(g.find((x) => x.key === 'legacy')?.types).toContain('feishu');
    expect(w.vm.hasLegacyAdapters).toBe(true);
  });

  it('选中态带「过时」标记：同名的新旧两条不会认不出来', () => {
    const w = mountDetail({
      ...BOT, adapter: 'discord-legacy',
      adapter_config: { ...BOT.adapter_config, type: 'discord-legacy' },
    });
    const selected = w.find('.el-select__placeholder');
    expect(selected.exists()).toBe(true);
    expect(selected.text()).toContain('Discord');
    expect(selected.text()).toContain('过时');
  });

  it('选中态对未实现的渠道给出「未实现」标记', () => {
    const w = mountDetail({
      ...BOT, adapter: 'discord-omni',
      adapter_config: { ...BOT.adapter_config, type: 'discord-omni' },
    });
    const selected = w.find('.el-select__placeholder');
    expect(selected.text()).toContain('Discord');
    expect(selected.text()).toContain('未实现');
    expect(selected.text()).not.toContain('过时');
  });

  it('适配器图标必须限宽，否则一张原图就能撑爆下拉的行高', () => {
    // 图标文件最大 1328×1328（wechat.png / line.png），没有尺寸约束时
    // el-select-dropdown__item 的 34px 行高会被撑爆，整条下拉互相叠压。
    const src = fs.readFileSync(
      path.resolve(process.cwd(), 'src/features/bot-console/BotDetailView.vue'),
      'utf8',
    );
    expect(src).toMatch(/\.bl-adapter-icon\s*\{[^}]*width:\s*\d+px[^}]*height:\s*\d+px/);
  });

  it('展开下拉：同名的新旧两条各自带标记，不会看着一模一样', async () => {
    const w = mountDetail();
    await w.findComponent({ name: 'ElSelect' }).vm.toggleMenu();
    await w.vm.$nextTick();
    await new Promise((r) => setTimeout(r, 50));
    const items = [...document.body.querySelectorAll('.el-select-dropdown__item')]
      .map((n) => n.textContent.replace(/\s+/g, ' ').trim());
    expect(items).toContain('钉钉');
    // 新版：只标未实现；旧版：过时 + 未实现
    expect(items).toContain('Discord未实现');
    expect(items).toContain('Discord过时未实现');
    const titles = [...document.body.querySelectorAll('.el-select-group__title')]
      .map((n) => n.textContent.trim());
    expect(titles).toContain('热门');
    expect(titles).toContain('旧版适配器');
  });
});
