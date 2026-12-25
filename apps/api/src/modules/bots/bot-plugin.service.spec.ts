import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import { BotConfigService } from './bot-config.service.js';
import { BotPluginService } from './bot-plugin.service.js';
import { Bot } from './bot.interface.js';

/**
 * 插件市场与安装语义。
 *
 * 口径要点：
 *  - 市场目录只列**真实注册**的处理器（BOTS 工厂里的实例），不编造远程目录；
 *  - 安装＝在该机器人的路由规则里加一条兜底规则（priority 最低、无条件），
 *    不抢已有路由的行为；
 *  - 卸载＝删掉那条规则；启停＝切换该规则的 enabled。
 */
describe('BotPluginService', () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'aeolus-plugin-'));
  const configFile = path.join(root, 'apps', 'api', 'config', 'bot_config.json');
  const nest = { get: (key: string) => (key === 'PROJECT_ROOT' ? root : undefined) } as any;

  const fakeBot = {
    botId: 'fake-plugin',
    type: 'dingtalk',
    displayName: '假想处理器',
    description: '测试用处理器',
    tags: ['测试'],
    check: async () => ({ ok: true }),
    diag: async () => ({}),
    onMessage: async () => undefined,
  } as unknown as Bot;

  let svc: BotConfigService;
  let plugins: BotPluginService;

  beforeAll(() => {
    fs.mkdirSync(path.dirname(configFile), { recursive: true });
    fs.writeFileSync(configFile, JSON.stringify({
      version: 3,
      botEnabled: true,
      credentials: [{ id: 'ding', label: '主号', clientId: 'k', secret: 's', enabled: true, type: 'dingtalk' }],
      bots: [{
        id: 'bot-a',
        name: '机器人A',
        description: '',
        adapter: 'dingtalk',
        enable: true,
        adapter_config: { type: 'dingtalk', clientId: 'k', secret: 's' },
        command_settings: { enabled: true, prefixes: ['/'], builtin: {} },
        event_bindings: [
          {
            id: 'route-private', event_pattern: 'message.received', target_type: 'processor',
            target_uuid: 'std-achievement', target_name: '运力达成查询',
            filters: [{ field: 'chat_type', operator: 'eq', value: 'person' }],
            priority: 0, enabled: true, order: 0, description: '',
          },
        ],
        message_policy: {},
        sensitive_words: [],
      }],
    }));
    svc = new BotConfigService(nest);
    plugins = new BotPluginService([fakeBot], svc);
  });

  afterAll(() => fs.rmSync(root, { recursive: true, force: true }));

  it('市场只列真实注册的处理器', () => {
    const list = plugins.list('bot-a');
    expect(list).toHaveLength(1);
    expect(list[0].id).toBe('fake-plugin');
    expect(list[0].name).toBe('假想处理器');
    expect(list[0].version).toBe('内置');
    expect(list[0].tags).toEqual(['测试']);
    expect(list[0].installed).toBe(false);
    expect(list[0].enabled).toBe(false);
  });

  it('未注册的处理器不能安装', () => {
    expect(() => plugins.install('bot-a', 'not-registered')).toThrow('插件不存在');
  });

  it('安装＝追加一条优先级最低的兜底规则，不动已有规则', () => {
    const before = svc.getBot('bot-a')!.event_bindings.length;
    const view = plugins.install('bot-a', 'fake-plugin');
    expect(view.installed).toBe(true);
    expect(view.enabled).toBe(true);
    const after = svc.getBot('bot-a')!.event_bindings;
    expect(after.length).toBe(before + 1);
    expect(after[0].id).toBe('route-private');
    const added = after[after.length - 1];
    expect(added.target_uuid).toBe('fake-plugin');
    expect(added.target_type).toBe('processor');
    expect(added.priority).toBeLessThan(0);
    expect(added.filters).toEqual([]);
    expect(added.enabled).toBe(true);
  });

  it('重复安装是幂等的', () => {
    const count = svc.getBot('bot-a')!.event_bindings.length;
    plugins.install('bot-a', 'fake-plugin');
    expect(svc.getBot('bot-a')!.event_bindings.length).toBe(count);
  });

  it('启停会真的改变绑定状态', () => {
    const off = plugins.setEnabled('bot-a', 'fake-plugin', false);
    expect(off.enabled).toBe(false);
    const binding = svc.getBot('bot-a')!.event_bindings.find((b) => b.target_uuid === 'fake-plugin')!;
    expect(binding.enabled).toBe(false);
    const on = plugins.setEnabled('bot-a', 'fake-plugin', true);
    expect(on.enabled).toBe(true);
  });

  it('对未注册的插件启停会报错，对已安装的插件正常生效', () => {
    expect(() => plugins.setEnabled('bot-a', 'other-plugin', true)).toThrow('插件不存在');
    expect(plugins.setEnabled('bot-a', 'fake-plugin', true).enabled).toBe(true);
  });

  it('卸载会移除该插件的规则，其它规则保留', () => {
    const r = plugins.uninstall('bot-a', 'fake-plugin');
    expect(r.removed).toBe(1);
    const bindings = svc.getBot('bot-a')!.event_bindings;
    expect(bindings.some((b) => b.target_uuid === 'fake-plugin')).toBe(false);
    expect(bindings.some((b) => b.id === 'route-private')).toBe(true);
  });

  it('卸载没装过的插件不会报错，也不会误删', () => {
    const r = plugins.uninstall('bot-a', 'fake-plugin');
    expect(r.removed).toBe(0);
    expect(svc.getBot('bot-a')!.event_bindings.length).toBe(1);
  });

  it('机器人不存在时报错', () => {
    expect(() => plugins.install('nope', 'fake-plugin')).toThrow('机器人不存在');
  });
});
