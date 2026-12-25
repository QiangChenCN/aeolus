import { BotMessageContext } from './bot-pipeline.js';
import { BotConfigService } from './bot-config.service.js';
import { BotDiagnosticsService } from './bot-diagnostics.service.js';
import {
  BotCommandMiddleware, BotPolicyMiddleware, BotSessionService, sessionIdOf,
} from './bot-policy.js';
import { BotPluginService } from './bot-plugin.service.js';
import { DEFAULT_COMMAND_SETTINGS, type BotCommandSettings } from './bot-console.types.js';
import {
  type MessagePolicy, neutralPolicy, normalizeMessagePolicy,
} from './bot-message-policy.js';

function makeCtx(text: string, patch: Record<string, unknown> = {}): BotMessageContext {
  return {
    ref: 'dingtalk:test',
    metadata: {},
    msg: {
      rawText: text, conversationId: 'c1', msgId: 'm1', senderNick: '张三',
      senderStaffId: 'u1', sessionWebhook: '', robotCode: '', msgtype: 'text',
      conversationType: '2', ...patch,
    } as BotMessageContext['msg'],
  };
}

/**
 * 消息策略与系统命令的运行期行为。
 *
 * 策略结构为 LangBot 原生三段（trigger / safety / output），
 * 判定语义见 bot-policy-runtime.ts。
 */
describe('LangBot 式消息策略与系统命令', () => {
  let policy: MessagePolicy;
  let words: string[];
  let commandSettings: BotCommandSettings;
  let diag: BotDiagnosticsService;
  let sessions: BotSessionService;
  let cfg: BotConfigService;
  let plugins: BotPluginService;

  beforeEach(() => {
    policy = neutralPolicy();
    words = [];
    commandSettings = { ...DEFAULT_COMMAND_SETTINGS, builtin: {} };
    diag = new BotDiagnosticsService();
    sessions = new BotSessionService();
    cfg = {
      messagePolicyForMessage: () => policy,
      sensitiveWordsForMessage: () => words,
      commandSettingsForMessage: () => commandSettings,
      getConsole: () => ({ llm: { enabled: false, defaultModel: '', maxHistory: 5, ragEnabled: false }, models: [], knowledge: [] }),
      channelOfGroup: () => 'dingtalk',
    } as unknown as BotConfigService;
    plugins = { list: () => [] } as unknown as BotPluginService;
  });

  it('会话标识按群/私聊区分，与 LangBot session_id 口径一致', () => {
    expect(sessionIdOf(makeCtx('').msg)).toBe('group_c1');
    expect(sessionIdOf(makeCtx('', { conversationType: '1' }).msg)).toBe('person_u1');
  });

  it('策略关闭时原样透传，不改变既有消息行为', async () => {
    const mw = new BotPolicyMiddleware(cfg, diag, sessions);
    const ctx = makeCtx('查询运力');
    let called = false;
    await mw.handle(ctx, async () => { called = true; ctx.reply = { kind: 'text', content: 'ok' }; });
    expect(called).toBe(true);
    expect(ctx.reply?.content).toBe('ok');
    expect(diag.snapshot().stats.blocked).toBe(0);
  });

  it('黑名单 / 白名单 / 忽略规则静默拦截，不进入后续处理器', async () => {
    const mw = new BotPolicyMiddleware(cfg, diag, sessions);
    policy = normalizeMessagePolicy({
      trigger: {
        'access-control': { mode: 'blacklist', blacklist: ['u1'] },
        'ignore-rules': { regexp: ['测试'] },
      },
    });
    let called = 0;
    await mw.handle(makeCtx('查询运力'), async () => { called++; });
    expect(called).toBe(0);
    expect(diag.snapshot().stats.blocked).toBe(1);

    // 白名单模式：不在名单里则拦下
    policy = normalizeMessagePolicy({
      trigger: { 'access-control': { mode: 'whitelist', whitelist: ['someone-else'] } },
    });
    await mw.handle(makeCtx('查询运力'), async () => { called++; });
    expect(called).toBe(0);

    // 忽略规则命中
    policy = normalizeMessagePolicy({
      trigger: { 'ignore-rules': { regexp: ['测试'] } },
    });
    const ctx = makeCtx('这是一条测试消息');
    await mw.handle(ctx, async () => { called++; });
    expect(called).toBe(0);
    expect(ctx.reply).toBeUndefined();
  });

  it('内容过滤与限速拦截时给出提示回复', async () => {
    const mw = new BotPolicyMiddleware(cfg, diag, sessions);
    words = ['违禁'];
    policy = normalizeMessagePolicy({
      safety: { 'content-filter': { 'check-sensitive-words': true } },
    });
    let ctx = makeCtx('违禁内容');
    await mw.handle(ctx, async () => {});
    expect(ctx.reply?.state).toBe('error');

    words = [];
    policy = normalizeMessagePolicy({
      safety: { 'rate-limit': { enabled: true, limitation: 1, 'window-length': 60 } },
    });
    await mw.handle(makeCtx('第一条'), async () => {});
    ctx = makeCtx('第二条');
    await mw.handle(ctx, async () => {});
    expect(ctx.reply?.content).toContain('限速');
  });

  it('触发前缀命中后剥离前缀再交给处理器', async () => {
    const mw = new BotPolicyMiddleware(cfg, diag, sessions);
    policy = normalizeMessagePolicy({
      trigger: { 'group-respond-rules': { enabled: true, prefix: ['!'] } },
    });
    const ctx = makeCtx('!查询运力');
    let seen = '';
    await mw.handle(ctx, async () => { seen = ctx.msg.rawText; });
    expect(seen).toBe('查询运力');

    // 未命中前缀：群聊条件不满足，不放行
    const blocked = makeCtx('查询运力');
    let called = false;
    await mw.handle(blocked, async () => { called = true; });
    expect(called).toBe(false);
  });

  it('出口处理按能力矩阵加 @ 与引用，并保留回复终态', async () => {
    const mw = new BotPolicyMiddleware(cfg, diag, sessions);
    policy = normalizeMessagePolicy({
      output: { misc: { 'at-sender': true, 'quote-origin': true } },
    });
    const ctx = makeCtx('查询运力');
    await mw.handle(ctx, async () => { ctx.reply = { kind: 'text', content: '结果', state: 'ok' }; });
    expect(ctx.reply?.content).toContain('@张三');
    expect(ctx.reply?.content).toContain('> 查询运力');
    expect(ctx.reply?.kind).toBe('markdown');
    expect(ctx.reply?.state).toBe('ok');
  });

  it('系统命令优先于业务处理器，且只精确匹配白名单', async () => {
    const mw = new BotCommandMiddleware(cfg, diag, sessions, plugins);
    const ctx = makeCtx('/help');
    let called = false;
    await mw.handle(ctx, async () => { called = true; });
    expect(called).toBe(false);
    expect(ctx.reply?.content).toContain('/status');
    expect(diag.snapshot().stats.commands).toBe(1);

    const unknown = makeCtx('/not-a-command');
    await mw.handle(unknown, async () => { called = true; });
    expect(called).toBe(true);
    expect(diag.snapshot().stats.commands).toBe(1);
  });

  it('关闭系统命令后 /help 交回业务处理器；/new 清空会话', async () => {
    const mw = new BotCommandMiddleware(cfg, diag, sessions, plugins);
    commandSettings = { ...commandSettings, enabled: false };
    let called = false;
    await mw.handle(makeCtx('/help'), async () => { called = true; });
    expect(called).toBe(true);

    commandSettings = { ...commandSettings, enabled: true };
    sessions.touch(makeCtx('').msg);
    expect(sessions.stats().sessions).toBe(1);
    const ctx = makeCtx('/new');
    await mw.handle(ctx, async () => {});
    expect(ctx.reply?.content).toContain('已开启新会话');
    expect(sessions.stats().sessions).toBe(0);
  });

  it('命令开关默认开启（对齐 command_settings.enabled 的默认）', () => {
    expect(DEFAULT_COMMAND_SETTINGS.enabled).toBe(true);
  });

  it('逐条开关：关掉的内置命令不生效，消息交回路由规则', async () => {
    const mw = new BotCommandMiddleware(cfg, diag, sessions, plugins);
    commandSettings = { ...commandSettings, builtin: { help: { enabled: false } } };
    let called = false;
    const ctx = makeCtx('/help');
    await mw.handle(ctx, async () => { called = true; });
    expect(called).toBe(true);
    expect(ctx.reply).toBeUndefined();
  });

  it('命令前缀可配：只有配置的前缀才当命令', async () => {
    const mw = new BotCommandMiddleware(cfg, diag, sessions, plugins);
    commandSettings = { ...commandSettings, prefixes: ['!'] };

    let called = false;
    await mw.handle(makeCtx('/help'), async () => { called = true; });
    expect(called).toBe(true);

    const ctx = makeCtx('!help');
    await mw.handle(ctx, async () => { called = true; });
    expect(ctx.reply?.content).toContain('!help');
  });

  it('仅管理员命令：不在名单里时按 denied_reply 决定放行还是回提示', async () => {
    const mw = new BotCommandMiddleware(cfg, diag, sessions, plugins);
    commandSettings = {
      ...commandSettings,
      builtin: { version: { permission: 'admins' } },
      admins: ['u1'],
      denied_reply: 'silent',
    };

    // 发送者 u1 在管理员名单里 → 命令生效
    const ok = makeCtx('/version');
    await mw.handle(ok, async () => {});
    expect(ok.reply?.content).toContain('Aeolus Bot Console');

    // 发送者 u2 不在名单里 → silent：当作没有这个命令，交回路由规则
    let called = false;
    const denied = makeCtx('/version', { senderStaffId: 'u2' });
    await mw.handle(denied, async () => { called = true; });
    expect(called).toBe(true);
    expect(denied.reply).toBeUndefined();

    // notice：回一句无权限提示，且不进入路由规则
    commandSettings = { ...commandSettings, denied_reply: 'notice' };
    const noticed = makeCtx('/version', { senderStaffId: 'u2' });
    await mw.handle(noticed, async () => { called = true; });
    expect(noticed.reply?.content).toContain('没有执行此操作的权限');
  });

  it('/help 只列出当前启用的命令', async () => {
    const mw = new BotCommandMiddleware(cfg, diag, sessions, plugins);
    commandSettings = { ...commandSettings, builtin: { status: { enabled: false } } };
    const ctx = makeCtx('/help');
    await mw.handle(ctx, async () => {});
    expect(ctx.reply?.content).toContain('/help');
    expect(ctx.reply?.content).not.toContain('/status');
  });

  it('/plugins 列真实已安装的插件（安装＝接到路由规则上）', async () => {
    // plugins 是 admin 组命令，发送者要在管理员名单里。
    commandSettings = { ...commandSettings, admins: ['u1'] };
    const installed = {
      author: 'aeolus',
      name: '运力达成查询',
      installed: true,
      enabled: true,
    };
    const svc = {
      list: jest.fn(() => [installed, { author: 'aeolus', name: '别的', installed: false, enabled: false }]),
    } as unknown as BotPluginService;
    const withBot = {
      ...cfg,
      resolveTargetBot: () => ({ id: 'bot-a' }),
    } as unknown as BotConfigService;
    const mw = new BotCommandMiddleware(withBot, diag, sessions, svc);
    const ctx = makeCtx('/plugins');
    await mw.handle(ctx, async () => {});
    expect(ctx.reply?.content).toContain('aeolus/运力达成查询');
    expect(ctx.reply?.content).not.toContain('aeolus/别的');
    expect(ctx.reply?.content).toContain('插件市场只提供本部署已注册的处理器');
  });

  it('/plugins 在没有安装插件时如实说明', async () => {
    commandSettings = { ...commandSettings, admins: ['u1'] };
    const withBot = {
      ...cfg,
      resolveTargetBot: () => ({ id: 'bot-a' }),
    } as unknown as BotConfigService;
    const mw = new BotCommandMiddleware(withBot, diag, sessions, plugins);
    const ctx = makeCtx('/plugins');
    await mw.handle(ctx, async () => {});
    expect(ctx.reply?.content).toContain('当前没有安装插件');
  });

  it('会话清单列出真实会话，结束会话后消失', async () => {
    const privateCtx = makeCtx('', { conversationType: '1', senderStaffId: 'u9' });
    sessions.touch(privateCtx.msg);
    sessions.append(sessionIdOf(privateCtx.msg), 'user', '问题');

    const list = await sessions.list();
    const row = list.find((s) => s.id === 'person_u9');
    expect(row).toBeDefined();
    expect(row?.type).toBe('person');
    expect(row?.userId).toBe('u9');
    expect(row?.contextTurns).toBe(1);
    expect(row?.active).toBe(true);

    expect(sessions.remove('person_u9')).toBe(true);
    expect((await sessions.list()).find((s) => s.id === 'person_u9')).toBeUndefined();
    expect(sessions.remove('person_u9')).toBe(false);
  });

  it('/undo 移除上一轮上下文', async () => {
    const mw = new BotCommandMiddleware(cfg, diag, sessions, plugins);
    sessions.append(sessionIdOf(makeCtx('').msg), 'user', '问题');
    sessions.append(sessionIdOf(makeCtx('').msg), 'assistant', '回答');
    const ctx = makeCtx('/undo');
    await mw.handle(ctx, async () => {});
    expect(ctx.reply?.content).toContain('已移除上一轮');
  });

  it('重置上下文只清模型上下文，会话本身保留', async () => {
    const ctx = makeCtx('', { conversationType: '1', senderStaffId: 'u77' });
    sessions.touch(ctx.msg, { botId: 'bot-1' });
    sessions.append('person_u77', 'user', '问题');
    sessions.append('person_u77', 'assistant', '回答');

    const r = sessions.resetContext('person_u77', 'bot-1');
    expect(r.reset).toBe(true);
    expect(r.session_id).toBe('person_u77');
    expect(r.cleared).toBe(2);
    // 会话条目还在（监控历史保留），但上下文已清空。
    const row = (await sessions.list()).find((s) => s.id === 'person_u77');
    expect(row).toBeDefined();
    expect(row?.contextTurns).toBe(0);
    expect(row?.turns).toBe(1);

    // 参数缺失 → 400；会话不存在 → 404（对齐 LangBot monitoring.py:596-612）。
    expect(() => sessions.resetContext('', 'bot-1')).toThrow('bot_id and session_id are required');
    expect(() => sessions.resetContext('person_u77', '')).toThrow('bot_id and session_id are required');
    expect(() => sessions.resetContext('person_not_exist', 'bot-1')).toThrow('Session not found');
    expect(() => sessions.resetContext('person_u77', 'bot-other')).toThrow('Session not found');
  });

  it('重置群共享上下文时一并清掉同群成员会话', () => {
    const group = makeCtx('', { conversationType: '2', conversationId: 'g1' });
    sessions.touch(group.msg, { botId: 'bot-1' });
    sessions.append('group_g1', 'user', '问题');
    // 模拟 LangBot 按成员记录的会话。
    sessions.append('groupmember_2_g1_u1', 'user', '成员一');
    sessions.append('groupmember_2_g1_u2', 'user', '成员二');
    sessions.append('groupmember_2_g2_u3', 'user', '别的群');

    const r = sessions.resetContext('group_g1', 'bot-1');
    expect(r.reset).toBe(true);
    expect(r.cleared).toBe(3);
    expect(sessions.history('group_g1', 5, 60)).toEqual([]);
    expect(sessions.history('groupmember_2_g1_u1', 5, 60)).toEqual([]);
    expect(sessions.history('groupmember_2_g1_u2', 5, 60)).toEqual([]);
    expect(sessions.history('groupmember_2_g2_u3', 5, 60)).toHaveLength(1);
  });

  it('会话消息详情按时间升序返回上下文消息', async () => {
    const ctx = makeCtx('', { conversationType: '1', senderStaffId: 'u88' });
    sessions.touch(ctx.msg);
    sessions.append('person_u88', 'user', '第一个问题');
    sessions.append('person_u88', 'assistant', '第一个回答');

    const r = await sessions.messages('person_u88', 50, 0);
    expect(r.total).toBe(2);
    expect(r.messages.map((m) => m.role)).toEqual(['user', 'assistant']);
    expect(r.messages[0].content).toBe('第一个问题');
    expect(r.messages[0].id).toBeTruthy();

    // 分页偏移。
    const page = await sessions.messages('person_u88', 1, 1);
    expect(page.messages).toHaveLength(1);
    expect(page.messages[0].role).toBe('assistant');

    // 会话不存在时返回空。
    expect((await sessions.messages('person_none', 50, 0)).total).toBe(0);
  });

  it('监控历史与模型上下文分离，重置上下文后消息时间线保留', async () => {
    const ctx = makeCtx('', { conversationType: '1', senderStaffId: 'u99' });
    sessions.touch(ctx.msg, {
      botId: 'bot-1', botName: '机器人一', platform: 'dingtalk',
      userId: 'u99', userName: '张三', pipelineId: 'p1', pipelineName: '默认流水线',
    });
    sessions.recordMessage('person_u99', 'user', '第一条', { botId: 'bot-1' });
    sessions.recordMessage('person_u99', 'assistant', '第一条回复', { botId: 'bot-1' });
    sessions.append('person_u99', 'user', '给模型的上下文');

    const before = await sessions.messages('person_u99', 50, 0, 'bot-1');
    expect(before.total).toBe(2);
    expect(before.messages[0].message_content).toBe('第一条');
    expect(before.messages[0].session_id).toBe('person_u99');
    expect(before.messages[1].role).toBe('assistant');

    const reset = sessions.resetContext('person_u99', 'bot-1');
    expect(reset.reset).toBe(true);
    expect(reset.cleared).toBe(1);
    expect((await sessions.messages('person_u99', 50, 0, 'bot-1')).total).toBe(2);
  });

  it('会话清单按 bot / 用户 / 活跃状态过滤并分页', async () => {
    const first = makeCtx('', { conversationType: '1', senderStaffId: 'u-a', senderNick: '甲' });
    const second = makeCtx('', { conversationType: '2', conversationId: 'g1', senderStaffId: 'u-b', senderNick: '乙' });
    sessions.touch(first.msg, { botId: 'bot-a', botName: 'A', platform: 'dingtalk', userId: 'u-a', userName: '甲' });
    sessions.touch(second.msg, { botId: 'bot-b', botName: 'B', platform: 'wecom', userId: 'u-b', userName: '乙' });

    const byBot = await sessions.query({ botId: 'bot-a' });
    expect(byBot.total).toBe(1);
    expect(byBot.sessions[0].session_id).toBe('person_u-a');
    expect(byBot.sessions[0].user_name).toBe('甲');
    expect(byBot.sessions[0].message_count).toBe(0);

    const byUser = await sessions.query({ userQuery: '乙' });
    expect(byUser.sessions.map((s) => s.session_id)).toEqual(['group_g1']);

    const paged = await sessions.query({ limit: 1, offset: 1 });
    expect(paged.total).toBe(2);
    expect(paged.sessions).toHaveLength(1);
    expect(paged.sessions[0].is_active).toBe(true);
  });

  it('会话分析返回 found/统计结构，真实消息数且不伪造工具记录', async () => {
    const ctx = makeCtx('', { conversationType: '1', senderStaffId: 'u-an' });
    sessions.touch(ctx.msg, { botId: 'bot-a' });
    sessions.recordMessage('person_u-an', 'user', '问题', { botId: 'bot-a' });
    const analysis = await sessions.analysis('person_u-an', 'bot-a') as any;
    expect(analysis.found).toBe(true);
    expect(analysis.ambiguous).toBe(false);
    expect(analysis.session_id).toBe('person_u-an');
    expect(analysis.message_count).toBe(1);
    expect(analysis.message_stats.total).toBe(1);
    expect(analysis.llm_stats.total_tokens).toBe(0);
    expect(analysis.tool_stats.total_calls).toBe(0);
    expect(analysis.tool_calls).toEqual([]);
    expect(analysis.feedback).toEqual([]);
    expect(analysis.errors).toEqual([]);

    // 不存在的会话 → found:false（对齐 LangBot service/monitoring.py:2933-2937）。
    const missing = await sessions.analysis('person_missing', 'bot-a') as any;
    expect(missing).toEqual({ session_id: 'person_missing', found: false });
  });
});
