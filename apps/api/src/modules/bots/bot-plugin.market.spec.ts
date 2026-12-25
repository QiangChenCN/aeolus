import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import { BotConfigService } from './bot-config.service.js';
import { BotDiagnosticsService } from './bot-diagnostics.service.js';
import { BotManifestService } from './bot-manifest.service.js';
import { BotMessageContext, DispatchMiddleware } from './bot-pipeline.js';
import { BotCommandMiddleware, BotSessionService } from './bot-policy.js';
import { BotPluginController } from './bot-plugin.controller.js';
import { BotPluginService } from './bot-plugin.service.js';
import { SessionScopeMiddleware } from './bot-session-scope.js';
import { BotToolCallService } from './bot-tool-call.service.js';
import { Bot, IncomingMessage } from './bot.interface.js';

/**
 * P7 插件市场：端到端接线证据。
 *
 * 插件市场最怕「点了安装没反应」——界面显示装上了，运行时却没变。
 * 这里用真实控制器 + 真实服务 + 真实配置文件 + 真实分发中间件证明：
 * 安装 → 规则写进配置文件 → 分发真的命中该处理器；
 * 停用 → 分发不再命中；卸载 → 规则消失、分发不再命中。
 *
 * 市场目录只列**真实注册**的处理器（编译期实例），没有远程目录，
 * 因此目录里的每一条都必须装得上、装上就得有反应。
 */
describe('P7 插件市场接线', () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'aeolus-p7-'));
  const configFile = path.join(root, 'apps', 'api', 'config', 'bot_config.json');
  const nest = { get: (key: string) => (key === 'PROJECT_ROOT' ? root : undefined) } as never;

  const onMessage = jest.fn(async () => ({ kind: 'text' as const, content: '插件回复' }));
  const probeBot = {
    botId: 'probe-bot',
    type: 'dingtalk',
    displayName: '探针插件',
    description: '插件市场探针',
    tags: ['测试'],
    onMessage,
  } as unknown as Bot;

  const writeConfig = (eventBindings: unknown[] = []) => {
    fs.mkdirSync(path.dirname(configFile), { recursive: true });
    fs.writeFileSync(configFile, JSON.stringify({
      version: 3,
      botEnabled: true,
      overrides: { 'bot-a': { credentialsRef: 'ding', enabled: true } },
      credentials: [
        { id: 'ding', label: '主号', clientId: 'k', secret: 's', enabled: true, type: 'dingtalk' },
      ],
      bots: [{
        id: 'bot-a',
        name: '机器人A',
        description: '',
        adapter: 'dingtalk',
        enable: true,
        adapter_config: { type: 'dingtalk', clientId: 'k', secret: 's' },
        // /plugins 属管理员组命令：默认关闭，需显式开启并把 u1 设为管理员。
        command_settings: {
          enabled: true,
          prefixes: ['/'],
          builtin: { plugins: { enabled: true } },
          admins: ['u1'],
        },
        // 初始没有任何路由规则：插件装上后应当成为唯一命中的处理器。
        event_bindings: eventBindings,
        message_policy: {},
        sensitive_words: [],
      }],
    }));
  };

  const msg = (rawText = '在吗'): IncomingMessage => ({
    rawText,
    conversationId: 'c1',
    msgId: `m-${Math.random().toString(36).slice(2)}`,
    senderNick: '张三',
    senderStaffId: 'u1',
    sessionWebhook: '',
    robotCode: 'r',
    msgtype: 'text',
    conversationType: '1',
  });

  /** 真实控制器 + 真实服务 + 真实配置 + 真实分发。 */
  const makeWorld = () => {
    const cfg = new BotConfigService(nest);
    const plugins = new BotPluginService([probeBot], cfg);
    const ctrl = new BotPluginController(plugins);
    const diag = new BotDiagnosticsService();
    const manifest = new BotManifestService(cfg);
    const sessions = new BotSessionService();
    const toolCalls = new BotToolCallService({ isEnabled: false, query: async () => [] } as never);
    const dispatch = new DispatchMiddleware([probeBot], manifest, cfg, diag, toolCalls);
    const scope = new SessionScopeMiddleware(cfg);
    const command = new BotCommandMiddleware(cfg, diag, sessions, plugins);
    return { cfg, plugins, ctrl, dispatch, scope, command };
  };

  /** 跑真实分发链路（会话作用域 → 分发）。 */
  const dispatchOnce = async (
    world: ReturnType<typeof makeWorld>,
    message: IncomingMessage,
  ): Promise<BotMessageContext> => {
    const ctx: BotMessageContext = { msg: message, ref: 'ding', metadata: {} };
    await world.scope.handle(ctx, () => world.dispatch.handle(ctx, async () => {}));
    return ctx;
  };

  /** 读磁盘上的真实配置，证明规则真的落盘了。 */
  const storedBindings = (): Array<Record<string, unknown>> => {
    const raw = JSON.parse(fs.readFileSync(configFile, 'utf-8'));
    return (raw.bots[0].event_bindings || []) as Array<Record<string, unknown>>;
  };

  beforeEach(() => {
    onMessage.mockClear();
    writeConfig();
  });

  afterAll(() => fs.rmSync(root, { recursive: true, force: true }));

  it('市场只列真实注册的处理器，没有编造的远程条目', () => {
    const { ctrl } = makeWorld();
    const res = ctrl.list('bot-a') as { ok: boolean; plugins: Array<Record<string, unknown>> };
    expect(res.ok).toBe(true);
    expect(res.plugins).toHaveLength(1);
    expect(res.plugins[0].id).toBe('probe-bot');
    expect(res.plugins[0].installed).toBe(false);
    expect(res.plugins[0].enabled).toBe(false);
    // 未注册的处理器装不上（不会静默成功）。
    expect(() => ctrl.install('not-registered', { botId: 'bot-a' })).toThrow('插件不存在');
  });

  it('安装 → 规则真的落盘 → 分发真的命中该处理器', async () => {
    const world = makeWorld();

    const installed = world.ctrl.install('probe-bot', { botId: 'bot-a' });
    expect((installed.plugin as Record<string, unknown>).installed).toBe(true);

    // 真的写进了配置文件。
    const stored = storedBindings();
    expect(stored).toHaveLength(1);
    expect(stored[0].target_uuid).toBe('probe-bot');
    expect(stored[0].target_type).toBe('processor');
    expect(stored[0].priority).toBeLessThan(0);
    expect(stored[0].enabled).toBe(true);

    // 分发真的命中了它。
    const ctx = await dispatchOnce(world, msg());
    expect(onMessage).toHaveBeenCalledTimes(1);
    expect(ctx.reply?.content).toBe('插件回复');
  });

  it('停用 → 分发不再命中；再启用 → 恢复命中', async () => {
    const world = makeWorld();
    world.ctrl.install('probe-bot', { botId: 'bot-a' });

    const off = world.ctrl.setEnabled('probe-bot', { botId: 'bot-a', enabled: false });
    expect((off.plugin as Record<string, unknown>).enabled).toBe(false);
    expect(storedBindings()[0].enabled).toBe(false);

    await dispatchOnce(world, msg());
    expect(onMessage).not.toHaveBeenCalled();

    const on = world.ctrl.setEnabled('probe-bot', { botId: 'bot-a', enabled: true });
    expect((on.plugin as Record<string, unknown>).enabled).toBe(true);
    await dispatchOnce(world, msg());
    expect(onMessage).toHaveBeenCalledTimes(1);
  });

  it('卸载 → 规则从配置文件消失，分发不再命中', async () => {
    const world = makeWorld();
    world.ctrl.install('probe-bot', { botId: 'bot-a' });
    expect(storedBindings()).toHaveLength(1);

    const res = world.ctrl.uninstall('probe-bot', 'bot-a');
    expect(res.removed).toBe(1);
    expect(storedBindings()).toHaveLength(0);

    await dispatchOnce(world, msg());
    expect(onMessage).not.toHaveBeenCalled();
  });

  it('重复安装是幂等的，不会堆多条规则', () => {
    const { ctrl } = makeWorld();
    ctrl.install('probe-bot', { botId: 'bot-a' });
    ctrl.install('probe-bot', { botId: 'bot-a' });
    expect(storedBindings()).toHaveLength(1);
  });

  it('/plugins 命令列出的是真实已安装的插件', async () => {
    // 先给机器人一条指向未注册处理器的规则：机器人能被消息命中（命令配置才生效），
    // 但这条规则不算「安装了某个插件」。
    writeConfig([{
      id: 'route-unregistered',
      event_pattern: 'message.received',
      target_type: 'processor',
      target_uuid: 'std-achievement',
      target_name: '未注册处理器',
      filters: [],
      priority: 0,
      enabled: true,
      order: 0,
      description: '',
    }]);
    const world = makeWorld();

    // 未安装时：命令如实说没有。
    const ctx0: BotMessageContext = { msg: msg('/plugins'), ref: 'ding', metadata: {} };
    await world.scope.handle(ctx0, () => world.command.handle(ctx0, async () => {}));
    expect(ctx0.reply?.content).toContain('当前没有安装插件');

    // 安装后：命令列出的就是真实已装上的那个插件。
    world.ctrl.install('probe-bot', { botId: 'bot-a' });
    const ctx1: BotMessageContext = { msg: msg('/plugins'), ref: 'ding', metadata: {} };
    await world.scope.handle(ctx1, () => world.command.handle(ctx1, async () => {}));
    expect(ctx1.reply?.content).toContain('探针插件');
  });
});
