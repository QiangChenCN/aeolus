import { Test } from '@nestjs/testing';
import { ConfigService } from '@nestjs/config';
import { BotConfigService } from './bot-config.service';
import { BotManifestService } from './bot-manifest.service';
import { BotDiagnosticsService } from './bot-diagnostics.service';
import { BotRegistryService } from './bot-registry.service';
import { BotGatewayService } from './bot-gateway.service';
import { BotController } from './bot.controller';
import {
  BotMessagePipeline, DedupeMiddleware, DispatchMiddleware, ErrorBoundaryMiddleware,
} from './bot-pipeline';
import { BOTS, Bot } from './bot.interface';
import { GATEWAYS } from './channel.interface';
import { BOT_MANIFEST } from './bots.manifest';
import { channelManifest } from './channel-manifest';
import { GatewayReloadResult } from './channel.interface';
import { BotCommandMiddleware, BotPolicyMiddleware, BotSessionService } from './bot-policy';
import { BotConsoleService } from './bot-console.service';
import { BotLlmService } from './bot-llm.service';
import { LlmFallbackMiddleware } from './bot-llm.middleware';
import { BotLoginService } from './bot-login.service';
import { BotPushDeliveryService } from './bot-push-delivery.service';
import { BotFeedbackService } from './bot-feedback.service';
import { BotToolCallService } from './bot-tool-call.service';
import { BotMonitoringStoreService } from './bot-monitoring-store.service';
import { BotPipelineService } from './bot-pipeline.service';
import { BotRunService } from './bot-run.service';
import { BotPluginService } from './bot-plugin.service';
import { PgService } from '../pg/pg.service';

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

/**
 * 依赖图冒烟：只装配本次改造涉及的 provider，验证令牌匹配、无循环依赖。
 * 不 import BotsModule（其 FetchModule 依赖外部环境），避免掩盖真正的问题。
 */
describe('Bot 模块依赖装配', () => {
  it('注册清单不再含企微运力达成实例，但企微渠道能力保留', () => {
    expect(BOT_MANIFEST.bots.map((b) => b.botId)).toEqual(['std-achievement']);
    expect(channelManifest('dingtalk')?.supported).toBe(true);
    expect(channelManifest('wecom')?.supported).toBe(true);
  });

  it('控制器、注册表、管线可解析并协同工作', async () => {
    const moduleRef = await Test.createTestingModule({
      controllers: [BotController],
      providers: [
        { provide: ConfigService, useValue: { get: () => undefined } },
        BotConfigService, BotManifestService, BotDiagnosticsService,
        BotSessionService, BotLlmService, BotConsoleService, BotLoginService,
        BotPushDeliveryService,
        BotFeedbackService,
        BotToolCallService,
        BotMonitoringStoreService,
        BotPipelineService,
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

    expect(moduleRef.get(BotController)).toBeDefined();
    expect(moduleRef.get(BotRegistryService)).toBeDefined();
    expect(moduleRef.get(BotMessagePipeline)).toBeDefined();
    expect(moduleRef.get(BotGatewayService).listConnections()).toEqual([]);
    // webhook 测试端点：未知 hook 诚实返回失败，不伪造成功
    const ctrl = moduleRef.get(BotController);
    expect(await ctrl.testPushWebhook('test-bot', 'missing', {})).toEqual({ ok: false, error: '推送 webhook 不存在' });
    // 停用的 hook 同样如实返回失败
    const cfg = moduleRef.get(BotConfigService);
    jest.spyOn(cfg, 'getPushWebhook').mockReturnValue({
      uuid: 'hook-1', name: '停用推送', target_type: 'person', target_id: 'u1001',
      token: 't', keywords: [], enabled: false, created_at: 0, updated_at: 0,
    });
    expect(await ctrl.testPushWebhook('test-bot', 'hook-1', {})).toEqual({ ok: false, error: 'Webhook disabled' });
    await moduleRef.close();
  });
});
