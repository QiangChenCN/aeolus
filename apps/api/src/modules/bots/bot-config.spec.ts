import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import { BotConfigService, SECRET_MASK, normalizeChannelType } from './bot-config.service.js';

/** 统一配置仓库：迁移、脱敏回显、占位恢复、未实现渠道拒写。 */
describe('BotConfigService', () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'aeolus-bot-config-'));
  const configFile = path.join(root, 'apps', 'api', 'config', 'bot_config.json');
  const runtimeFile = path.join(root, 'apps', 'api', 'runtime', 'bot_manifest.json');

  beforeAll(() => {
    fs.mkdirSync(path.dirname(configFile), { recursive: true });
    fs.mkdirSync(path.dirname(runtimeFile), { recursive: true });
    fs.writeFileSync(configFile, JSON.stringify({
      botEnabled: true,
      credentials: [{ id: 'ding', label: '主号', clientId: 'app-key', secret: 's3cr3t', enabled: true, type: 'dingtalk' }],
    }));
    // 旧版独立 overrides 文件，启动时必须被迁移进统一配置。
    fs.writeFileSync(runtimeFile, JSON.stringify({ overrides: { 'std-achievement': { enabled: false, queryTimeout: 42, credentialsRef: 'ding', aiCardTyping: false } } }));
    svc = new BotConfigService(nest);
  });

  afterAll(() => fs.rmSync(root, { recursive: true, force: true }));

  const nest = { get: (key: string) => (key === 'PROJECT_ROOT' ? root : undefined) } as any;
  let svc: BotConfigService;

  it('迁移旧 runtime overrides，并把实例级打字开关迁到凭据分组', () => {
    expect(svc.getOverride('std-achievement')).toEqual({ enabled: false, queryTimeout: 42, credentialsRef: 'ding' });
    const onDisk = JSON.parse(fs.readFileSync(configFile, 'utf-8'));
    expect(onDisk.version).toBe(3);
    expect(onDisk.overrides['std-achievement'].queryTimeout).toBe(42);
    expect(onDisk.overrides['std-achievement'].aiCardTyping).toBeUndefined();
    expect(onDisk.credentials[0].aiCardTyping).toBe(false);
    expect(svc.listGroups()[0].aiCardTyping).toBe(false);
  });

  it('v3：bot 内嵌 adapter_config（secret 真相源），enabled 沿用 override 现值', () => {
    const bots = svc.listBots();
    const bot = bots.find((b) => b.id === 'std-achievement')!;
    expect(bot).toBeDefined();
    expect(bot.enable).toBe(false); // override.enabled=false 原样保留，不擅自启用
    expect(bot.adapter).toBe('dingtalk');
    expect(bot.adapter_config.clientId).toBe('app-key');
    expect(bot.adapter_config.hasSecret).toBe(true);
    expect(bot.adapter_config.secretMask).toBe(SECRET_MASK);
    expect(bot.adapter_config.queryTimeout).toBe(42);
    expect(JSON.stringify(bot)).not.toContain('s3cr3t');
    // 内部视图 secret 以 adapter_config 为准
    expect(svc.getBotRaw('std-achievement')!.adapter_config.secret).toBe('s3cr3t');
    // 网关按 ref 取凭据时拿到的是 adapter_config 里的 secret
    expect(svc.getGroup('ding')?.secret).toBe('s3cr3t');
  });

  it('updateBot 改 enable 同步回 override（网关 activeRefs 依赖），脱敏 secret 不覆盖', () => {
    const updated = svc.updateBot('std-achievement', { enable: true, secret: SECRET_MASK });
    expect(updated?.enable).toBe(true);
    expect(svc.getOverride('std-achievement').enabled).toBe(true);
    expect(svc.getBotRaw('std-achievement')!.adapter_config.secret).toBe('s3cr3t');
    // 复原，避免影响后续用例
    svc.updateBot('std-achievement', { enable: false });
  });

  it('凭据对外脱敏，只回显占位符', () => {
    const view = svc.listGroups()[0];
    expect(view.hasSecret).toBe(true);
    expect(view.secretMask).toBe(SECRET_MASK);
    expect(JSON.stringify(view)).not.toContain('s3cr3t');
  });

  it('编辑其他字段时 ****** 恢复原 secret，不会清空', () => {
    svc.saveGroups([{ id: 'ding', label: '改名', clientId: 'app-key', secret: SECRET_MASK, enabled: true, type: 'dingtalk' }] as any);
    expect(svc.getGroup('ding')?.secret).toBe('s3cr3t');
    expect(svc.listGroups()[0].label).toBe('改名');
  });

  it('未实现的渠道拒绝保存，避免配置后静默无连接', () => {
    expect(() => svc.saveGroups([{ id: 'fs', clientId: 'app', secret: 'x', type: 'feishu' }] as any))
      .toThrow(/暂未支持/);
  });

  it('渠道归一兼容老数据', () => {
    expect(normalizeChannelType(undefined)).toBe('dingtalk');
    expect(normalizeChannelType(' wecom ')).toBe('wecom');
  });

  it('不支持 stream 的渠道不落盘也不回显打字开关', () => {
    const views = svc.saveGroups([
      { id: 'ding', clientId: 'app-key', secret: SECRET_MASK, enabled: true, type: 'dingtalk', aiCardTyping: false },
      { id: 'wc', clientId: 'bot-id', secret: 'x', enabled: true, type: 'wecom', aiCardTyping: true },
    ] as any);
    expect(views.find((v) => v.id === 'ding')?.aiCardTyping).toBe(false);
    expect(views.find((v) => v.id === 'wc')?.aiCardTyping).toBe(false);
    const onDisk = JSON.parse(fs.readFileSync(configFile, 'utf-8'));
    expect('aiCardTyping' in onDisk.credentials.find((c: any) => c.id === 'wc')).toBe(false);
  });

  it('dryRunRoute 按事件类型 + 条件求值规则，并返回逐步诊断', () => {
    const privateHit = svc.dryRunRoute('std-achievement', {
      eventType: 'message.received',
      payload: { chat_type: 'person', message_text: '你好' },
    }) as any;
    expect(privateHit.matched).toBe(true);
    expect(privateHit.matched_binding_id).toBe('route-private');
    expect(privateHit.target.target_uuid).toBe('std-achievement');
    expect(privateHit.diagnostic_details[0].matched).toBe(true);
    expect(privateHit.diagnostic_details[0].selected).toBe(true);

    const groupAt = svc.dryRunRoute('std-achievement', {
      eventType: 'message.received',
      payload: { chat_type: 'group', is_at_bot: true },
    }) as any;
    expect(groupAt.matched).toBe(true);
    expect(groupAt.matched_binding_id).toBe('route-group-at');

    const groupNoAt = svc.dryRunRoute('std-achievement', {
      eventType: 'message.received',
      payload: { chat_type: 'group', is_at_bot: false },
    }) as any;
    expect(groupNoAt.matched).toBe(false);
    expect(groupNoAt.failure_code).toBe('route_not_found');
    expect(groupNoAt.reason).toContain('没有路由命中');
  });

  it('dryRunRoute：事件类型不匹配路由时给出 event_pattern_mismatch', () => {
    const r = svc.dryRunRoute('std-achievement', {
      eventType: 'group.member_joined',
      payload: { chat_type: 'group' },
    }) as any;
    expect(r.matched).toBe(false);
    expect(r.diagnostic_details.every((d: any) => d.failure_code === 'event_pattern_mismatch')).toBe(true);
  });

  it('dryRunRoute：条件用到该事件没有的字段时给出 unknown_filter_field', () => {
    const r = svc.dryRunRoute('std-achievement', {
      eventType: 'group.member_joined',
      eventBindings: [{
        id: 'r1', event_pattern: 'group.member_joined', target_type: 'processor',
        target_uuid: 'std-achievement', filters: [{ field: 'is_at_bot', operator: 'eq', value: true }],
        priority: 0, enabled: true, description: '', order: 0,
      }],
      payload: { chat_type: 'group' },
    }) as any;
    expect(r.matched).toBe(false);
    expect(r.failure_code).toBe('unknown_filter_field');
    expect(r.diagnostic_details[0].unknown_fields).toEqual(['is_at_bot']);
  });

  it('dryRunRoute：消息文本条件按内容判定', () => {
    const bindings = [{
      id: 'r1', event_pattern: 'message.received', target_type: 'processor',
      target_uuid: 'std-achievement', filters: [{ field: 'message_text', operator: 'contains', value: '运力' }],
      priority: 0, enabled: true, description: '', order: 0,
    }];
    const hit = svc.dryRunRoute('std-achievement', {
      eventType: 'message.received', eventBindings: bindings,
      payload: { message_text: '查一下运力' },
    }) as any;
    expect(hit.matched).toBe(true);

    const miss = svc.dryRunRoute('std-achievement', {
      eventType: 'message.received', eventBindings: bindings,
      payload: { message_text: '天气' },
    }) as any;
    expect(miss.matched).toBe(false);
    expect(miss.failure_code).toBe('route_not_found');
  });

  it('dryRunRoute：多条命中时按优先级择优，落选记 lower_priority', () => {
    const bindings = [
      {
        id: 'low', event_pattern: 'message.received', target_type: 'processor',
        target_uuid: 'std-achievement', filters: [], priority: 0, enabled: true, description: '', order: 0,
      },
      {
        id: 'high', event_pattern: 'message.received', target_type: 'processor',
        target_uuid: 'std-achievement', filters: [], priority: 10, enabled: true, description: '', order: 1,
      },
    ];
    const r = svc.dryRunRoute('std-achievement', {
      eventType: 'message.received', eventBindings: bindings,
    }) as any;
    expect(r.matched).toBe(true);
    expect(r.matched_binding_id).toBe('high');
    const low = r.diagnostic_details.find((d: any) => d.binding_id === 'low');
    expect(low.failure_code).toBe('lower_priority');
  });

  it('routeMatches 只统计目标 bot 的真实 dispatch 事件', () => {
    const matches = svc.routeMatches('std-achievement', [
      { kind: 'dispatch', botId: 'std-achievement' },
      { kind: 'message_in', botId: 'std-achievement' },
      { kind: 'dispatch', botId: 'other-bot' },
    ]) as any;
    expect(matches['route-private'].count).toBe(1);
    expect(matches['route-private'].last).toContain('std-achievement');
    expect(matches['route-group-at'].count).toBe(0);
  });

  it('createBot 生成独立 uuid、默认停用并写入凭据分组', () => {
    const created = svc.createBot({
      name: '站点查询助手', adapter: 'dingtalk', clientId: 'app-new', secret: 'new-secret', targetUuid: 'std-achievement',
    })!;
    expect(created.name).toBe('站点查询助手');
    expect(created.enable).toBe(false);
    expect(created.id).toMatch(/^[0-9a-f-]{36}$/i);
    expect(created.adapter_config.secretMask).toBe(SECRET_MASK);
    expect(JSON.stringify(created)).not.toContain('new-secret');
    // 网关按 ref 取到新 bot 的凭据；默认路由指向已有处理器
    expect(svc.getGroup(created.id)?.secret).toBe('new-secret');
    expect(svc.credentialsRefOf(created.id)).toBe(created.id);
    expect(svc.getBotRaw(created.id)?.event_bindings[0].target_uuid).toBe('std-achievement');
    // 更新 secret 后凭据分组同步，availableRefs 才能识别
    svc.updateBot(created.id, { adapter_config: { clientId: 'app-new' }, secret: 'rotated' });
    expect(svc.listGroups().find((g) => g.id === created.id)?.hasSecret).toBe(true);
    expect(svc.getGroup(created.id)?.secret).toBe('rotated');
    expect(svc.deleteBot(created.id)).toBe(true);
  });

  it('createBot 拒绝空名称与不可选渠道（feishu 仅保留历史兼容）', () => {
    expect(svc.createBot({ name: '  ', adapter: 'dingtalk' })).toBeNull();
    expect(svc.createBot({ name: '飞书机器人', adapter: 'feishu' })).toBeNull();
  });

  it('createBot 允许 LangBot 目录中的未实现适配器仅保存定义，不会建连', () => {
    const created = svc.createBot({
      name: 'Telegram 助手', adapter: 'telegram-omni', clientId: 'tg-app', secret: 'tg-secret',
      extra: { token: 'tg-token', markdown_card: true, connection_mode: 'webhook', unknown: 'ignored' },
    })!;
    expect(created.adapter).toBe('telegram-omni');
    expect(created.enable).toBe(false);
    // token 是清单标记的 secret 字段，对外只回显占位符；
    // 不在该适配器清单里的字段（connection_mode/unknown）按白名单丢弃。
    expect(created.adapter_config.extra).toEqual({ token: SECRET_MASK, markdown_card: 'true' });
    expect(svc.getGroup(created.id)?.enabled).toBe(false);
    expect(svc.getBotRaw(created.id)?.adapter_config?.extra).toEqual({ token: 'tg-token', markdown_card: 'true' });
    expect(JSON.stringify(created)).not.toContain('tg-secret');
    expect(JSON.stringify(created)).not.toContain('tg-token');
    expect(svc.deleteBot(created.id)).toBe(true);
  });

  it('updateBot 切换适配器时同步定义、adapter_config 与凭据分组', () => {
    const created = svc.createBot({ name: '切换测试', adapter: 'dingtalk', clientId: 'old', secret: 's' })!;
    const updated = svc.updateBot(created.id, {
      adapter: 'telegram-omni',
      adapter_config: { type: 'telegram-omni', clientId: 'tg', extra: { token: 'tg-token' } },
    })!;
    expect(updated.adapter).toBe('telegram-omni');
    expect(svc.getBotRaw(created.id)?.adapter_config?.type).toBe('telegram-omni');
    expect(svc.getGroup(created.id)?.type).toBe('telegram-omni');
    expect(svc.getBotRaw(created.id)?.adapter_config?.extra).toEqual({ token: 'tg-token' });
    expect(svc.deleteBot(created.id)).toBe(true);
  });

  it('换适配器清空旧平台凭据，避免拿 A 平台密钥去连 B 平台', () => {
    const created = svc.createBot({
      name: '换平台', adapter: 'dingtalk', clientId: 'ding-key', secret: 'ding-secret',
    })!;
    const updated = svc.updateBot(created.id, { adapter: 'telegram-omni' })!;
    // 旧平台的 clientId/secret 必须清空
    expect(updated.adapter_config.clientId).toBe('');
    expect(updated.adapter_config.hasSecret).toBe(false);
    expect(svc.getBotRaw(created.id)?.adapter_config?.secret).toBe('');
    // 凭据分组同样不能残留旧密钥
    expect(svc.getGroup(created.id)?.secret).toBe('');
    expect(svc.getGroup(created.id)?.clientId).toBe('');
    expect(svc.deleteBot(created.id)).toBe(true);
  });

  it('extra 里的 secret 字段对外脱敏，提交 ****** 时还原原值', () => {
    const created = svc.createBot({
      name: '脱敏测试', adapter: 'telegram-omni', extra: { token: 'tg-token' },
    })!;
    // 对外视图只回显占位符，明文不外泄
    expect(created.adapter_config.extra.token).toBe(SECRET_MASK);
    expect(JSON.stringify(created)).not.toContain('tg-token');
    // 凭据分组视图同样脱敏
    expect(svc.listGroups().find((g) => g.id === created.id)?.extra.token).toBe(SECRET_MASK);
    // 原样回提交占位符 → 还原旧明文，不被占位符覆盖
    svc.updateBot(created.id, { adapter_config: { extra: { token: SECRET_MASK } } });
    expect(svc.getBotRaw(created.id)?.adapter_config?.extra?.token).toBe('tg-token');
    expect(svc.deleteBot(created.id)).toBe(true);
  });

  it('updateBot 的 extra 走清单白名单，未知字段被丢弃', () => {
    const created = svc.createBot({ name: '白名单测试', adapter: 'telegram-omni' })!;
    svc.updateBot(created.id, { adapter_config: { extra: { token: 't', unknown_field: 'x' } } });
    expect(svc.getBotRaw(created.id)?.adapter_config?.extra).toEqual({ token: 't' });
    expect(svc.deleteBot(created.id)).toBe(true);
  });

  it('路由条件与消息策略彼此独立：改路由不再反向改写 group-respond-rules.at', () => {
    const created = svc.createBot({ name: '解耦测试', adapter: 'dingtalk' })!;
    // 策略里显式打开「被 @ 机器人时」
    svc.updateBot(created.id, {
      message_policy: { trigger: { 'group-respond-rules': { enabled: true, at: true } } },
    } as any);
    expect(svc.getBotRaw(created.id)?.message_policy.trigger['group-respond-rules'].at).toBe(true);

    // 改路由（加一条 is_at_bot 过滤）不再把策略的 at 改回 false
    const bindings = svc.getBotRaw(created.id)!.event_bindings;
    svc.updateBot(created.id, {
      event_bindings: bindings.map((r, i) => (i === 0
        ? { ...r, filters: [...(r.filters || []), { field: 'is_at_bot', operator: 'eq', value: true }] }
        : r)),
    } as any);
    expect(svc.getBotRaw(created.id)?.message_policy.trigger['group-respond-rules'].at).toBe(true);

    // 反向：策略里关掉 at，路由不变，at 仍为 false
    svc.updateBot(created.id, {
      message_policy: { trigger: { 'group-respond-rules': { at: false } } },
    } as any);
    expect(svc.getBotRaw(created.id)?.message_policy.trigger['group-respond-rules'].at).toBe(false);
    expect(svc.getBotRaw(created.id)?.event_bindings.length).toBe(bindings.length);

    expect(svc.deleteBot(created.id)).toBe(true);
  });

  it('deleteBot 移除定义并拒绝重复删除', () => {
    expect(svc.deleteBot('std-achievement')).toBe(true);
    expect(svc.getBot('std-achievement')).toBeNull();
    expect(svc.deleteBot('std-achievement')).toBe(false);
    // version=3 + 空 bots 表示用户主动删空，重载不能把已删实例复活
    const reloaded = new BotConfigService(nest);
    expect(reloaded.listBots()).toEqual([]);
  });

  /* ── 路由级策略覆盖（对齐 LangBot 的 EventBinding.policy） ── */

  it('路由级策略覆盖只存显式设置过的键，不把中性默认值写进去', () => {
    const created = svc.createBot({ name: '路由覆盖', adapter: 'dingtalk' })!;
    svc.updateBot(created.id, {
      event_bindings: [
        {
          id: 'route-private', event_pattern: 'message.received', target_type: 'processor',
          target_uuid: created.id, target_name: '', order: 0, priority: 0, enabled: true, description: '',
          filters: [{ field: 'chat_type', operator: 'eq', value: 'person' }],
          policy: { trigger: { 'ignore-rules': { prefix: ['广告'] } } },
        },
        {
          id: 'route-group', event_pattern: 'message.received', target_type: 'processor',
          target_uuid: created.id, target_name: '', order: 1, priority: 0, enabled: true, description: '',
          filters: [{ field: 'chat_type', operator: 'eq', value: 'group' }],
        },
      ],
    } as any);

    const routes = svc.getBot(created.id)!.event_bindings;
    const route = routes.find((r) => r.id === 'route-private')!;
    // 覆盖是「部分覆盖」：没显式设置的键不落盘（否则合并时会盖掉机器人默认策略）
    expect(route.policy).toEqual({ trigger: { 'ignore-rules': { prefix: ['广告'] } } });
    // 没有覆盖的路由保持 null（= 沿用默认）
    expect(routes.find((r) => r.id === 'route-group')!.policy ?? null).toBeNull();

    expect(svc.deleteBot(created.id)).toBe(true);
  });

  it('路由覆盖合并在机器人默认策略之上：没改过的键保持默认', () => {
    const created = svc.createBot({ name: '覆盖合并', adapter: 'dingtalk' })!;
    // 机器人默认：群聊必须 @ 才回复
    svc.updateBot(created.id, {
      message_policy: { trigger: { 'group-respond-rules': { enabled: true, at: true } } },
    } as any);

    const routePolicy = { trigger: { 'ignore-rules': { prefix: ['广告'] } } };
    const flat = svc.getBotPolicy(created.id, routePolicy as any);
    // 路由只改了 ignore-rules，默认里的 at 不该被中性默认值盖掉
    expect(flat.requireAt).toBe(true);
    expect(flat.ignoreWords).toEqual(['广告']);

    expect(svc.deleteBot(created.id)).toBe(true);
  });

  it('dryRunRoute 用命中路由自己的策略覆盖判定（对齐 LangBot）', () => {
    const created = svc.createBot({ name: '干跑覆盖', adapter: 'dingtalk' })!;
    const bindings = [{
      id: 'r1', event_pattern: 'message.received', target_type: 'processor',
      target_uuid: created.id, target_name: '', order: 0, priority: 0, enabled: true, description: '',
      filters: [{ field: 'chat_type', operator: 'eq', value: 'person' }],
      policy: { trigger: { 'ignore-rules': { prefix: ['广告'] } } },
    }];

    const blocked = svc.dryRunRoute(created.id, {
      eventType: 'message.received', eventBindings: bindings,
      payload: { chat_type: 'person', message_text: '这是广告' },
    }) as any;
    expect(blocked.matched).toBe(false);
    expect(blocked.failure_code).toBe('message_policy');
    expect(blocked.reason).toContain('命中忽略规则');

    const pass = svc.dryRunRoute(created.id, {
      eventType: 'message.received', eventBindings: bindings,
      payload: { chat_type: 'person', message_text: '你好' },
    }) as any;
    expect(pass.matched).toBe(true);

    expect(svc.deleteBot(created.id)).toBe(true);
  });
});

/**
 * 对外视图里的 adapter 必须是清单里的渠道 type。
 *
 * 存量配置可能存的是上游旧名（lark / telegram / LINE …）：前端「平台/适配器选择」
 * 下拉按清单的 type 匹配选项，值不归一就找不到匹配项，下拉框只会显示原始标识。
 */
describe('BotConfigService 对外视图的 adapter 归一', () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'aeolus-bot-adapter-'));
  const configFile = path.join(root, 'apps', 'api', 'config', 'bot_config.json');

  beforeAll(() => {
    fs.mkdirSync(path.dirname(configFile), { recursive: true });
    fs.writeFileSync(configFile, JSON.stringify({
      version: 3,
      botEnabled: true,
      bots: [
        {
          id: 'legacy-lark',
          name: '存量飞书机器人',
          adapter: 'lark',
          enable: true,
          adapter_config: { clientId: 'app-id', secret: 's', type: 'lark', extra: {} },
        },
      ],
    }));
  });

  afterAll(() => fs.rmSync(root, { recursive: true, force: true }));

  const newSvc = () => new BotConfigService(
    { get: (key: string) => (key === 'PROJECT_ROOT' ? root : undefined) } as any,
  );

  it('列表与详情都返回归一后的渠道 type', () => {
    const svc = newSvc();
    const bot = svc.listBots().find((b) => b.id === 'legacy-lark')!;
    expect(bot.adapter).toBe('lark-omni');
    expect(bot.adapter_config.type).toBe('lark-omni');
    expect(svc.getBot('legacy-lark')!.adapter).toBe('lark-omni');
  });

  it('把归一后的 adapter 提交回来不算换平台，凭据不会被清空', () => {
    const svc = newSvc();
    // 前端拿到的是归一后的 'lark-omni'，回存时不能被当成「换了平台」而清空旧凭据。
    svc.updateBot('legacy-lark', { adapter: 'lark-omni' });
    expect(svc.getBot('legacy-lark')!.adapter_config.clientId).toBe('app-id');
    expect(svc.getBot('legacy-lark')!.adapter).toBe('lark-omni');
  });
});
