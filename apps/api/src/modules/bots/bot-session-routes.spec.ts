import { Test } from '@nestjs/testing';
import { ConfigService } from '@nestjs/config';
import { MetadataScanner, Reflector } from '@nestjs/core';
import { ValidationPipe, type INestApplication } from '@nestjs/common';
import { BotConfigService } from './bot-config.service.js';
import { BotManifestService } from './bot-manifest.service.js';
import { BotDiagnosticsService } from './bot-diagnostics.service.js';
import { BotRegistryService } from './bot-registry.service.js';
import { BotGatewayService } from './bot-gateway.service.js';
import { BotController } from './bot.controller.js';
import { ResetSessionContextDto, SessionMessagesQueryDto } from './bot.dto.js';
import {
  BotMessagePipeline, DedupeMiddleware, DispatchMiddleware, ErrorBoundaryMiddleware,
} from './bot-pipeline.js';
import { BOTS, Bot } from './bot.interface.js';
import { GATEWAYS, GatewayReloadResult } from './channel.interface.js';
import { BotCommandMiddleware, BotPolicyMiddleware, BotSessionService } from './bot-policy.js';
import { BotConsoleService } from './bot-console.service.js';
import { BotLlmService } from './bot-llm.service.js';
import { LlmFallbackMiddleware } from './bot-llm.middleware.js';
import { BotLoginService } from './bot-login.service.js';
import { BotPushDeliveryService } from './bot-push-delivery.service.js';
import { BotFeedbackService } from './bot-feedback.service.js';
import { BotToolCallService } from './bot-tool-call.service.js';
import { BotMonitoringStoreService } from './bot-monitoring-store.service.js';
import { BotPipelineService } from './bot-pipeline.service.js';
import { BotRunService } from './bot-run.service.js';
import { BotPluginService } from './bot-plugin.service.js';
import { PgService } from '../pg/pg.service.js';
import { REQUIRE_PERM_KEY } from '../../common/decorators/require-perm.decorator.js';

/**
 * 会话接口的「session id 不进路由分段」口径（对齐 LangBot）。
 *
 * 上游 LangBot 的监控接口把 session id 放在 query / body 里：
 *   - GET  /monitoring/messages            → ?sessionId=…
 *   - POST /monitoring/sessions/reset-context → body.session_id
 * 只有 analysis 还是路径参数（上游也如此）。
 *
 * 为什么重要：钉钉 conversationId 是 base64 风格、可能含 '/'，
 * 群会话 id 形如 groupmember_<len>_<base64>_<userId>，
 * 放进路径段时被中间层解码成两段就会 404。
 *
 * 这里锁住三件事：
 *   ① 新路由的路径与上游一致，且旧路径参数路由仍然保留（兼容）；
 *   ② 含 '/' 的 session id 原样传到服务层，不被拆段；
 *   ③ 缺 session id 一律 400，不静默返回空列表。
 */

const fakeBot: Bot = {
  botId: 'test-bot', type: 'dingtalk', displayName: '测试',
  check: async () => ({ ok: true }), diag: async () => ({}), onMessage: async () => undefined,
};
const fakeGateway = {
  channel: 'dingtalk',
  reload: async (): Promise<GatewayReloadResult> => ({ ok: true, started: false, detail: '' }),
  sync: async (): Promise<GatewayReloadResult> => ({ ok: true, started: false, detail: '' }),
  listConnections: () => [], isConnected: () => false,
};

/** 与 main.ts 的全局管道同参（白名单 + 自动转换 + 未知字段拒绝）。 */
const PIPE_OPTIONS = { whitelist: true, transform: true, forbidNonWhitelisted: true };

describe('会话接口：session id 不进路由分段（对齐 LangBot）', () => {
  const scanner = new MetadataScanner();
  const reflector = new Reflector();

  it('路由路径与上游一致，且旧路径参数路由仍在', () => {
    const pathOf = (name: string) =>
      Reflect.getMetadata('path', (BotController.prototype as never as Record<string, () => unknown>)[name]);
    // 上游：GET /monitoring/messages、POST /monitoring/sessions/reset-context
    expect(pathOf('sessionMessagesByQuery')).toBe('bot/sessions/messages');
    expect(pathOf('resetSessionContextByBody')).toBe('bot/sessions/reset-context');
    // 兼容保留：旧的路径参数版本仍在
    expect(pathOf('sessionMessages')).toBe('bot/sessions/:id/messages');
    expect(pathOf('resetSessionContext')).toBe('bot/sessions/:id/reset-context');
    // analysis 与上游一致，仍是路径参数
    expect(pathOf('sessionAnalysis')).toBe('bot/sessions/:id/analysis');
  });

  it('新增路由都声明了权限（AccessGuard 启动自检要求）', () => {
    for (const name of ['sessionMessagesByQuery', 'resetSessionContextByBody']) {
      const fn = (BotController.prototype as never as Record<string, () => unknown>)[name];
      expect(typeof fn).toBe('function');
      expect(reflector.get<string>(REQUIRE_PERM_KEY, fn)).toBe('admin:bot');
    }
  });

  it('query 版与 body 版都接受 session_id（两种键名），旧白名单不放水', async () => {
    const pipe = new ValidationPipe(PIPE_OPTIONS);
    const body = await pipe.transform(
      { bot_id: 'bot-a', session_id: 'group_cid/a' },
      { type: 'body', metatype: ResetSessionContextDto },
    );
    expect(body.session_id).toBe('group_cid/a');
    await expect(
      pipe.transform({ bot_id: 'bot-a', 乱写字段: 1 }, { type: 'body', metatype: ResetSessionContextDto }),
    ).rejects.toThrow();

    // query 版同样两种键名都接受，未知参数按白名单拒绝。
    const q = await pipe.transform(
      { sessionId: 'group_cid/a', limit: '20', offset: '10', botId: 'bot-a' },
      { type: 'query', metatype: SessionMessagesQueryDto },
    );
    expect(q.sessionId).toBe('group_cid/a');
    const qSnake = await pipe.transform(
      { session_id: 'group_cid/a' },
      { type: 'query', metatype: SessionMessagesQueryDto },
    );
    expect(qSnake.session_id).toBe('group_cid/a');
    await expect(
      pipe.transform({ sessionId: 'group_cid/a', 乱写字段: 1 }, { type: 'query', metatype: SessionMessagesQueryDto }),
    ).rejects.toThrow();
  });

  describe('控制器行为', () => {
    let ctrl: BotController;
    let sessions: BotSessionService;
    let runs: BotRunService;

    beforeEach(async () => {
      const moduleRef = await Test.createTestingModule({
        controllers: [BotController],
        providers: [
          { provide: ConfigService, useValue: { get: () => undefined } },
          BotConfigService, BotManifestService, BotDiagnosticsService,
          BotSessionService, BotLlmService, BotConsoleService, BotLoginService,
          BotPushDeliveryService,
          BotFeedbackService,
          BotToolCallService,
          BotMonitoringStoreService, BotPipelineService,
          BotRunService,
          BotPluginService,
          { provide: PgService, useValue: { isEnabled: false, query: async () => [] } },
          DedupeMiddleware, ErrorBoundaryMiddleware, BotPolicyMiddleware, BotCommandMiddleware,
          DispatchMiddleware, LlmFallbackMiddleware,
          { provide: BotMessagePipeline, useFactory:
            (d: DedupeMiddleware, e: ErrorBoundaryMiddleware, p: BotPolicyMiddleware, c: BotCommandMiddleware,
             s: DispatchMiddleware, f: LlmFallbackMiddleware) =>
              new BotMessagePipeline([d, e, p, c, s, f]),
            inject: [DedupeMiddleware, ErrorBoundaryMiddleware, BotPolicyMiddleware,
              BotCommandMiddleware, DispatchMiddleware, LlmFallbackMiddleware] },
          { provide: BOTS, useValue: [fakeBot] },
          { provide: GATEWAYS, useValue: [fakeGateway] },
          BotRegistryService, BotGatewayService,
        ],
      }).compile();

      ctrl = moduleRef.get(BotController);
      sessions = moduleRef.get(BotSessionService);
      runs = moduleRef.get(BotRunService);
      jest.spyOn(sessions, 'messages').mockResolvedValue({ messages: [], total: 0 });
      jest.spyOn(sessions, 'resetContext').mockReturnValue({
        reset: true, session_id: 'group_cid/a', cleared: 3,
      } as never);
      jest.spyOn(runs, 'isBusy').mockResolvedValue(false);
    });

    it('query 版：含斜杠的 session id 原样传到服务层', async () => {
      const sid = 'groupmember_27_ciduthYrLpCwomCf90e1nnSFQ==_01296463521217010';
      const r = await ctrl.sessionMessagesByQuery({
        sessionId: sid, limit: '20', offset: '10', botId: 'bot-1',
      });
      expect(sessions.messages).toHaveBeenCalledWith(sid, 20, 10, 'bot-1');
      expect(r).toEqual({ ok: true, messages: [], total: 0 });
    });

    it('query 版：下划线键与缺参的处理', async () => {
      await ctrl.sessionMessagesByQuery({ session_id: 'group_cid/a' });
      expect(sessions.messages).toHaveBeenCalledWith('group_cid/a', 50, 0, undefined);
      await expect(ctrl.sessionMessagesByQuery({})).rejects.toThrow();
      await expect(ctrl.sessionMessagesByQuery({ sessionId: '   ' })).rejects.toThrow();
    });

    it('body 版：session id 从 body 取，缺参 400', async () => {
      const r = await ctrl.resetSessionContextByBody({ bot_id: 'bot-1', session_id: 'group_cid/a' } as never);
      expect(sessions.resetContext).toHaveBeenCalledWith('group_cid/a', 'bot-1');
      expect(r).toEqual({ ok: true, reset: true, session_id: 'group_cid/a', cleared: 3 });
      await expect(ctrl.resetSessionContextByBody({ bot_id: 'bot-1' } as never)).rejects.toThrow();
    });

    it('旧路径参数版仍然可用（兼容）', async () => {
      await ctrl.sessionMessages('person_u1', '10', '0', 'bot-1');
      expect(sessions.messages).toHaveBeenCalledWith('person_u1', 10, 0, 'bot-1');
      await ctrl.resetSessionContext('person_u1', { bot_id: 'bot-1' } as never);
      expect(sessions.resetContext).toHaveBeenCalledWith('person_u1', 'bot-1');
    });
  });

  /**
   * HTTP 路由层：单测直接调方法，看不到 Express 路由表与全局管道的行为。
   * 这里用真实的 Nest + Express 起一个服务（与 main.ts 同参的全局管道），
   * 验证「session id 不进路由分段」在 HTTP 层真的成立：
   *   · query 版命中的是 bot/sessions/messages，而不是 bot/sessions/:id/messages；
   *   · 含 '/' 的 session id 传到服务层时仍是一个完整字符串；
   *   · 缺 session id / 多余 query 参数都 400，不静默返回空列表。
   */
  describe('HTTP 路由层', () => {
    let app: INestApplication;
    let base: string;
    let sessions: BotSessionService;

    beforeAll(async () => {
      const moduleRef = await Test.createTestingModule({
        controllers: [BotController],
        providers: [
          { provide: ConfigService, useValue: { get: () => undefined } },
          BotConfigService, BotManifestService, BotDiagnosticsService,
          BotSessionService, BotLlmService, BotConsoleService, BotLoginService,
          BotPushDeliveryService,
          BotFeedbackService,
          BotToolCallService,
          BotMonitoringStoreService, BotPipelineService,
          BotRunService,
          BotPluginService,
          { provide: PgService, useValue: { isEnabled: false, query: async () => [] } },
          DedupeMiddleware, ErrorBoundaryMiddleware, BotPolicyMiddleware, BotCommandMiddleware,
          DispatchMiddleware, LlmFallbackMiddleware,
          { provide: BotMessagePipeline, useFactory:
            (d: DedupeMiddleware, e: ErrorBoundaryMiddleware, p: BotPolicyMiddleware, c: BotCommandMiddleware,
             s: DispatchMiddleware, f: LlmFallbackMiddleware) =>
              new BotMessagePipeline([d, e, p, c, s, f]),
            inject: [DedupeMiddleware, ErrorBoundaryMiddleware, BotPolicyMiddleware,
              BotCommandMiddleware, DispatchMiddleware, LlmFallbackMiddleware] },
          { provide: BOTS, useValue: [fakeBot] },
          { provide: GATEWAYS, useValue: [fakeGateway] },
          BotRegistryService, BotGatewayService,
        ],
      }).compile();

      sessions = moduleRef.get(BotSessionService);
      jest.spyOn(sessions, 'messages').mockResolvedValue({ messages: [], total: 0 });
      jest.spyOn(sessions, 'resetContext').mockReturnValue({
        reset: true, session_id: 'group_cid/a', cleared: 3,
      } as never);
      jest.spyOn(moduleRef.get(BotRunService), 'isBusy').mockResolvedValue(false);

      app = moduleRef.createNestApplication();
      // 与 main.ts 一致：白名单 + 自动转换 + 未知字段拒绝。
      app.useGlobalPipes(new ValidationPipe(PIPE_OPTIONS));
      await app.listen(0);
      base = `http://127.0.0.1:${(app.getHttpServer().address() as { port: number }).port}`;
    });

    afterAll(async () => {
      await app.close();
    });

    it('query 版：含斜杠的 session id 原样到达服务层', async () => {
      const sid = 'group_cid/a';
      const res = await fetch(
        `${base}/api/bot/sessions/messages?sessionId=${encodeURIComponent(sid)}&limit=20&offset=0&botId=bot-1`,
      );
      expect(res.status).toBe(200);
      expect(sessions.messages).toHaveBeenCalledWith(sid, 20, 0, 'bot-1');
    });

    it('query 版：缺 session id 返回 400，不静默返回空列表', async () => {
      const res = await fetch(`${base}/api/bot/sessions/messages?limit=20`);
      expect(res.status).toBe(400);
    });

    it('query 版：多余 query 参数按白名单拒绝', async () => {
      const res = await fetch(`${base}/api/bot/sessions/messages?sessionId=person_u1&未知字段=1`);
      expect(res.status).toBe(400);
    });

    it('body 版：session id 从 body 取，缺参 400', async () => {
      const ok = await fetch(`${base}/api/bot/sessions/reset-context`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ bot_id: 'bot-1', session_id: 'group_cid/a' }),
      });
      expect(ok.status).toBe(201); // Nest 对 POST 默认 201
      expect(sessions.resetContext).toHaveBeenCalledWith('group_cid/a', 'bot-1');

      const bad = await fetch(`${base}/api/bot/sessions/reset-context`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ bot_id: 'bot-1' }),
      });
      expect(bad.status).toBe(400);
    });

    it('旧路径参数版仍能命中（兼容）', async () => {
      const res = await fetch(`${base}/api/bot/sessions/${encodeURIComponent('group_cid/a')}/messages?limit=10`);
      expect(res.status).toBe(200);
      expect(sessions.messages).toHaveBeenCalledWith('group_cid/a', 10, 0, undefined);
    });
  });
});
