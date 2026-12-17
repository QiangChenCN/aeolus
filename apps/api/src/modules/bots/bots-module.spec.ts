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
        DedupeMiddleware, ErrorBoundaryMiddleware, DispatchMiddleware,
        { provide: BotMessagePipeline, useFactory:
          (d: DedupeMiddleware, e: ErrorBoundaryMiddleware, s: DispatchMiddleware) =>
            new BotMessagePipeline([d, e, s]),
          inject: [DedupeMiddleware, ErrorBoundaryMiddleware, DispatchMiddleware] },
        { provide: BOTS, useValue: [fakeBot] },
        { provide: GATEWAYS, useValue: [fakeGateway] },
        BotRegistryService, BotGatewayService,
      ],
    }).compile();

    expect(moduleRef.get(BotController)).toBeDefined();
    expect(moduleRef.get(BotRegistryService)).toBeDefined();
    expect(moduleRef.get(BotMessagePipeline)).toBeDefined();
    expect(moduleRef.get(BotGatewayService).listConnections()).toEqual([]);
    await moduleRef.close();
  });
});
