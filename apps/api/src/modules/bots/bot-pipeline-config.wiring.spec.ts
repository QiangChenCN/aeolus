import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import { ValidationPipe, type ArgumentMetadata } from '@nestjs/common';
import { BotConfigService } from './bot-config.service.js';
import { BotDiagnosticsService } from './bot-diagnostics.service.js';
import { BotManifestService } from './bot-manifest.service.js';
import { BotMessageContext, DispatchMiddleware, DedupeMiddleware, ErrorBoundaryMiddleware } from './bot-pipeline.js';
import { SessionScopeMiddleware } from './bot-session-scope.js';
import { SessionAdmissionMiddleware } from './bot-session-admission.js';
import { BotCommandMiddleware, BotPolicyMiddleware, BotSessionService } from './bot-policy.js';
import { BotPluginService } from './bot-plugin.service.js';
import { BotRunService } from './bot-run.service.js';
import { BotToolCallService } from './bot-tool-call.service.js';
import { UpdateBotDefinitionDto } from './bot.dto.js';
import { Bot, IncomingMessage } from './bot.interface.js';
import { PIPELINE_STAGE_DEFS, processorFlagsOf, processorOrderOf, stageFlagsOf } from './bot-pipeline-config.js';

/**
 * P6 流水线配置：端到端接线证据。
 *
 * bot-pipeline-stages.spec.ts 已经用 mock 证明「阶段开关被中间件读到了没有」，
 * 但那只覆盖到中间件这一层。这里补上被 mock 遮住的那一段——
 * **前端保存的开关，到底有没有真的流到运行中的分发行为**：
 *
 *   HTTP body → 全局 ValidationPipe + UpdateBotDefinitionDto 白名单
 *            → BotConfigService.updateBot（写进 apps/api/config/bot_config.json）
 *            → BotConfigService.getBot（读回）
 *            → SessionScopeMiddleware（把阶段开关挂到 ctx.stages）
 *            → 真实中间件（去重 / 准入 / 命令 / 分发）按开关放行或拦截
 *
 * 全程不启动服务、不连数据库、不发真实请求：
 * 配置走真实文件，中间件走真实实现，只有模型与外部通道是桩。
 */

/** 与 main.ts 的全局管道同参（白名单 + 自动转换 + 未知字段拒绝）。 */
const PIPE_OPTIONS = { whitelist: true, transform: true, forbidNonWhitelisted: true };
const BODY_META: ArgumentMetadata = { type: 'body', metatype: UpdateBotDefinitionDto };

describe('P6 流水线配置接线', () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'aeolus-p6-'));
  const configFile = path.join(root, 'apps', 'api', 'config', 'bot_config.json');
  const nest = { get: (key: string) => (key === 'PROJECT_ROOT' ? root : undefined) } as never;

  /** 探针处理器：被真的调用过就说明分发链路通了。 */
  const onMessage = jest.fn(async () => ({ kind: 'text' as const, content: '探针回复' }));
  const probeBot = {
    botId: 'probe-bot',
    type: 'dingtalk',
    displayName: '探针处理器',
    description: '端到端探针',
    tags: ['测试'],
    onMessage,
  } as unknown as Bot;

  /** 第二个探针：用来验证编排顺序。 */
  const onMessage2 = jest.fn(async () => ({ kind: 'text' as const, content: '探针2回复' }));
  const probeBot2 = {
    botId: 'probe-bot-2',
    type: 'dingtalk',
    displayName: '探针处理器2',
    description: '端到端探针2',
    tags: ['测试'],
    onMessage: onMessage2,
  } as unknown as Bot;

  const botDef = (pipelineConfig?: Record<string, unknown>, withSecond = false) => ({
    id: 'bot-a',
    name: '机器人A',
    description: '',
    adapter: 'dingtalk',
    enable: true,
    adapter_config: { type: 'dingtalk', clientId: 'k', secret: 's' },
    command_settings: { enabled: true, prefixes: ['/'], builtin: {} },
    event_bindings: [
      {
        id: 'route-probe',
        event_pattern: 'message.received',
        target_type: 'processor',
        target_uuid: 'probe-bot',
        target_name: '探针处理器',
        filters: [],
        priority: 0,
        enabled: true,
        order: 0,
        description: '',
      },
      ...(withSecond
        ? [{
          id: 'route-probe-2',
          event_pattern: 'message.received',
          target_type: 'processor',
          target_uuid: 'probe-bot-2',
          target_name: '探针处理器2',
          filters: [],
          priority: 0,
          enabled: true,
          order: 1,
          description: '',
        }]
        : []),
    ],
    message_policy: {},
    sensitive_words: [],
    ...(pipelineConfig ? { pipeline_config: pipelineConfig } : {}),
  });

  /**
   * 第二个机器人定义：同一个凭据分组下、路由到另一个处理器。
   * 一条消息在一个定义下只命中一条规则（对齐 LangBot 的择优），
   * 所以「多个处理器的先后」要靠两个定义来观察。
   */
  const botDef2 = () => ({
    id: 'bot-b',
    name: '机器人B',
    description: '',
    adapter: 'dingtalk',
    enable: true,
    adapter_config: { type: 'dingtalk', clientId: 'k', secret: 's' },
    command_settings: { enabled: true, prefixes: ['/'], builtin: {} },
    event_bindings: [{
      id: 'route-probe-2',
      event_pattern: 'message.received',
      target_type: 'processor',
      target_uuid: 'probe-bot-2',
      target_name: '探针处理器2',
      filters: [],
      priority: 0,
      enabled: true,
      order: 0,
      description: '',
    }],
    message_policy: {},
    sensitive_words: [],
  });

  /** 写真实配置文件（真实落盘，不是内存桩）。 */
  const writeConfig = (bots: unknown[]) => {
    fs.mkdirSync(path.dirname(configFile), { recursive: true });
    fs.writeFileSync(configFile, JSON.stringify({
      version: 3,
      botEnabled: true,
      overrides: {
        'bot-a': { credentialsRef: 'ding', enabled: true },
        'bot-b': { credentialsRef: 'ding', enabled: true },
      },
      credentials: [
        { id: 'ding', label: '主号', clientId: 'k', secret: 's', enabled: true, type: 'dingtalk' },
      ],
      bots,
    }));
  };

  const msg = (over: Partial<IncomingMessage> = {}): IncomingMessage => ({
    rawText: '在吗',
    conversationId: 'c1',
    msgId: `m-${Math.random().toString(36).slice(2)}`,
    senderNick: '张三',
    senderStaffId: 'u1',
    sessionWebhook: '',
    robotCode: 'r',
    msgtype: 'text',
    conversationType: '1',
    ...over,
  });

  /** 真实中间件链（顺序与 bots.module.ts 的装配一致，只去掉模型回落）。 */
  const makeChain = (cfg: BotConfigService) => {
    const diag = new BotDiagnosticsService();
    const runs = new BotRunService({ isEnabled: false, query: async () => [] } as never);
    const sessions = new BotSessionService();
    const plugins = new BotPluginService([probeBot, probeBot2], cfg);
    const manifest = new BotManifestService(cfg);
    return {
      diag,
      runs,
      chain: [
        new ErrorBoundaryMiddleware(diag),
        new SessionScopeMiddleware(cfg),
        new DedupeMiddleware(diag),
        new SessionAdmissionMiddleware(runs, diag),
        new BotPolicyMiddleware(cfg, diag, sessions),
        new BotCommandMiddleware(cfg, diag, sessions, plugins),
        new DispatchMiddleware(
          [probeBot, probeBot2], manifest, cfg, diag,
          new BotToolCallService({ isEnabled: false, query: async () => [] } as never),
        ),
      ],
    };
  };

  /** 跑一遍真实管线，返回消息上下文。 */
  const runChain = async (
    chain: ReturnType<typeof makeChain>['chain'],
    message: IncomingMessage,
  ): Promise<BotMessageContext> => {
    const ctx: BotMessageContext = { msg: message, ref: 'ding', metadata: {} };
    let i = 0;
    const next = async (): Promise<void> => {
      if (i >= chain.length) return;
      const mw = chain[i++];
      await mw.handle(ctx, next);
    };
    await next();
    return ctx;
  };

  beforeEach(() => {
    onMessage.mockClear();
    onMessage2.mockClear();
    writeConfig([botDef()]);
  });

  afterAll(() => fs.rmSync(root, { recursive: true, force: true }));

  describe('① DTO 白名单（与 main.ts 全局管道同参）', () => {
    it('阶段开关能通过校验，未知字段被拒', async () => {
      const pipe = new ValidationPipe(PIPE_OPTIONS);
      const ok = await pipe.transform(
        {
          pipeline_config: {
            ai: { runner: { 'group-context': 'member' } },
            stages: [{ id: 'process', enabled: false }],
          },
        },
        BODY_META,
      );
      expect(ok.pipeline_config.stages).toEqual([{ id: 'process', enabled: false }]);
      expect(ok.pipeline_config.ai.runner['group-context']).toBe('member');

      // 未知字段：全局管道 forbidNonWhitelisted → 直接 400，不该悄悄进配置。
      await expect(
        pipe.transform(
          { pipeline_config: { stages: [{ id: 'process', enabled: false, 备注: 'x' }] } },
          BODY_META,
        ),
      ).rejects.toThrow();
      await expect(
        pipe.transform({ pipeline_config: { stages: [] }, 顶层未知: 1 }, BODY_META),
      ).rejects.toThrow();
    });

    it('非法取值被拒：enabled 必须是布尔、group-context 只能是 member/group', async () => {
      const pipe = new ValidationPipe(PIPE_OPTIONS);
      await expect(
        pipe.transform({ pipeline_config: { stages: [{ id: 'process', enabled: 'no' }] } }, BODY_META),
      ).rejects.toThrow();
      await expect(
        pipe.transform(
          { pipeline_config: { ai: { runner: { 'group-context': 'everyone' } } } },
          BODY_META,
        ),
      ).rejects.toThrow();
    });
  });

  describe('② 配置落盘往返', () => {
    it('控制器同款路径（校验 → updateBot）写进磁盘并读回', async () => {
      const cfg = new BotConfigService(nest);
      const pipe = new ValidationPipe(PIPE_OPTIONS);
      const body = await pipe.transform(
        { pipeline_config: { stages: [{ id: 'process', enabled: false }] } },
        BODY_META,
      );
      cfg.updateBot('bot-a', body as never);

      // 真的写进了磁盘文件。
      const raw = JSON.parse(fs.readFileSync(configFile, 'utf-8'));
      const stored = raw.bots[0].pipeline_config.stages as Array<{ id: string; enabled: boolean }>;
      expect(stored.find((s) => s.id === 'process')?.enabled).toBe(false);

      // 读回来后阶段开关表也一致。
      const flags = stageFlagsOf(cfg.getBot('bot-a')!.pipeline_config);
      expect(flags.process).toBe(false);
      expect(flags.admission).toBe(true);
      expect(Object.keys(flags).sort()).toEqual(PIPELINE_STAGE_DEFS.map((d) => d.id).sort());
    });

    it('未知阶段被丢弃，群聊上下文口径原样往返', () => {
      const cfg = new BotConfigService(nest);
      cfg.updateBot('bot-a', {
        pipeline_config: {
          ai: { runner: { 'group-context': 'group' } },
          stages: [{ id: '不存在的阶段', enabled: false }],
        },
      } as never);
      const def = cfg.getBot('bot-a')!;
      expect(def.pipeline_config?.ai?.runner?.['group-context']).toBe('group');
      expect(def.pipeline_config?.stages?.some((s) => s.id === '不存在的阶段')).toBe(false);
      expect(stageFlagsOf(def.pipeline_config).process).toBe(true);
    });
  });

  describe('③ 运行时中间件按开关放行', () => {
    it('处理阶段关闭 → 不分发；打开 → 处理器真的被调用', async () => {
      const cfg = new BotConfigService(nest);
      const { chain } = makeChain(cfg);

      cfg.updateBot('bot-a', { pipeline_config: { stages: [{ id: 'process', enabled: false }] } } as never);
      const off = await runChain(chain, msg());
      expect(off.stages?.process).toBe(false);
      expect(onMessage).not.toHaveBeenCalled();

      cfg.updateBot('bot-a', { pipeline_config: { stages: [{ id: 'process', enabled: true }] } } as never);
      const on = await runChain(chain, msg());
      expect(on.stages?.process).toBe(true);
      expect(onMessage).toHaveBeenCalledTimes(1);
      expect(on.reply?.content).toBe('探针回复');
    });

    it('命令阶段关闭 → /help 落到处理器；打开 → 命令接管回复', async () => {
      const cfg = new BotConfigService(nest);
      const { chain } = makeChain(cfg);

      cfg.updateBot('bot-a', { pipeline_config: { stages: [{ id: 'command', enabled: false }] } } as never);
      const off = await runChain(chain, msg({ rawText: '/help' }));
      expect(onMessage).toHaveBeenCalledTimes(1);
      expect(off.reply?.content).toBe('探针回复');

      onMessage.mockClear();
      cfg.updateBot('bot-a', { pipeline_config: { stages: [{ id: 'command', enabled: true }] } } as never);
      const on = await runChain(chain, msg({ rawText: '/help' }));
      // 命令命中后不再进分发，回复来自系统命令本身。
      expect(onMessage).not.toHaveBeenCalled();
      expect(on.reply?.content).toContain('/help');
    });

    it('准入阶段关闭 → 忙会话不再拦截；打开 → 回「会话正在执行任务」', async () => {
      const cfg = new BotConfigService(nest);
      const { chain, runs } = makeChain(cfg);
      // 同一会话上有一个在途执行。
      await runs.begin({ runId: 'other', sessionId: 'person_u1' });

      cfg.updateBot('bot-a', { pipeline_config: { stages: [{ id: 'admission', enabled: false }] } } as never);
      const off = await runChain(chain, msg());
      expect(off.reply?.content).not.toContain('会话正在执行任务');
      expect(onMessage).toHaveBeenCalledTimes(1);

      onMessage.mockClear();
      cfg.updateBot('bot-a', { pipeline_config: { stages: [{ id: 'admission', enabled: true }] } } as never);
      const on = await runChain(chain, msg());
      expect(on.reply?.content).toContain('会话正在执行任务');
      expect(onMessage).not.toHaveBeenCalled();
    });

    it('预处理阶段关闭 → 同一条消息不再被去重', async () => {
      const cfg = new BotConfigService(nest);
      const { chain } = makeChain(cfg);
      const sameMsg = msg({ msgId: 'dup-1' });

      cfg.updateBot('bot-a', { pipeline_config: { stages: [{ id: 'preproc', enabled: false }] } } as never);
      await runChain(chain, { ...sameMsg });
      await runChain(chain, { ...sameMsg });
      expect(onMessage).toHaveBeenCalledTimes(2);

      onMessage.mockClear();
      cfg.updateBot('bot-a', { pipeline_config: { stages: [{ id: 'preproc', enabled: true }] } } as never);
      await runChain(chain, { ...sameMsg });
      await runChain(chain, { ...sameMsg });
      expect(onMessage).toHaveBeenCalledTimes(1);
    });
  });

  describe('④ 群聊上下文范围', () => {
    it('默认群成员独立；配置 group 后整群共享', async () => {
      const cfg = new BotConfigService(nest);
      const { chain } = makeChain(cfg);

      const member = await runChain(chain, msg({ conversationType: '2', conversationId: 'g1' }));
      expect(member.msg.sessionId).toBe('groupmember_2_g1_u1');

      cfg.updateBot('bot-a', {
        pipeline_config: { ai: { runner: { 'group-context': 'group' } } },
      } as never);
      const group = await runChain(chain, msg({ conversationType: '2', conversationId: 'g1' }));
      expect(group.msg.sessionId).toBe('group_g1');
    });
  });

  describe('⑤ 处理器编排（谁参与、按什么顺序）', () => {
    it('编排表经 DTO 校验后落盘并读回', async () => {
      writeConfig([botDef()]);
      const cfg = new BotConfigService(nest);
      const pipe = new ValidationPipe(PIPE_OPTIONS);
      const body = await pipe.transform(
        { pipeline_config: { processors: [{ id: 'probe-bot', enabled: false, order: 3 }] } },
        BODY_META,
      );
      cfg.updateBot('bot-a', body as never);

      const raw = JSON.parse(fs.readFileSync(configFile, 'utf-8'));
      expect(raw.bots[0].pipeline_config.processors).toEqual([
        { id: 'probe-bot', enabled: false, order: 3 },
      ]);
      const flags = processorFlagsOf(cfg.getBot('bot-a')!.pipeline_config);
      expect(flags['probe-bot']).toBe(false);
      expect(processorOrderOf(cfg.getBot('bot-a')!.pipeline_config)['probe-bot']).toBe(3);
    });

    it('编排表里关掉的处理器：路由命中也不处理消息', async () => {
      writeConfig([botDef(), botDef2()]);
      const cfg = new BotConfigService(nest);
      const { chain, diag } = makeChain(cfg);

      cfg.updateBot('bot-a', {
        pipeline_config: { processors: [{ id: 'probe-bot', enabled: false, order: 0 }] },
      } as never);
      const ctx = await runChain(chain, msg());

      expect(onMessage).not.toHaveBeenCalled();
      expect(onMessage2).toHaveBeenCalledTimes(1);
      // 诊断里能看出「路由命中但处理器被编排停用」。
      const traces = diag.routeTracesFor('bot-a');
      expect(traces.some((t) => t.failureCode === 'processor_disabled')).toBe(true);
      expect(ctx.reply?.content).toBe('探针2回复');
    });

    it('编排顺序决定多个处理器的调用先后', async () => {
      writeConfig([botDef(), botDef2()]);
      const cfg = new BotConfigService(nest);
      const { chain } = makeChain(cfg);

      // 编排表把第二个处理器排到前面：调用顺序应跟着编排走。
      cfg.updateBot('bot-a', {
        pipeline_config: {
          processors: [
            { id: 'probe-bot-2', enabled: true, order: 0 },
            { id: 'probe-bot', enabled: true, order: 1 },
          ],
        },
      } as never);
      const calls: string[] = [];
      onMessage.mockImplementation(async () => {
        calls.push('a');
        return { kind: 'text' as const, content: '探针回复' };
      });
      onMessage2.mockImplementation(async () => {
        calls.push('b');
        return { kind: 'text' as const, content: '探针2回复' };
      });

      const ctx = await runChain(chain, msg());
      expect(calls).toEqual(['b', 'a']);
      // 最后一个非空回复胜出（既有语义）。
      expect(ctx.reply?.content).toBe('探针回复');
    });

    it('没配编排表时行为不变：所有处理器都参与', async () => {
      writeConfig([botDef(), botDef2()]);
      const cfg = new BotConfigService(nest);
      const { chain } = makeChain(cfg);
      await runChain(chain, msg());
      expect(onMessage).toHaveBeenCalledTimes(1);
      expect(onMessage2).toHaveBeenCalledTimes(1);
    });
  });
});
