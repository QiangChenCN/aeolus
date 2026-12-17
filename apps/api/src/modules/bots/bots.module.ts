import { Module } from '@nestjs/common';
import { FetchModule } from '../../infra/fetch/fetch.module';
import { ConfigModule } from '../config/config.module';
import { BOTS } from './bot.interface';
import { BotConfigService } from './bot-config.service';
import { DingtalkClientProvider } from './dingtalk-client.provider';
import { BotRegistryService } from './bot-registry.service';
import { BotManifestService } from './bot-manifest.service';
import { DingtalkStreamGateway } from './dingtalk/dingtalk-stream.gateway';
import { BotGatewayService } from './bot-gateway.service';
import { ChannelGateway, GATEWAYS } from './channel.interface';
import { DingtalkAiCardService } from './dingtalk/dingtalk-card.service';
import { BotController } from './bot.controller';
import { StdAchievementBot } from './impls/std-achievement/std-achievement.bot';
import { RiderQueryService } from './impls/std-achievement/rider-query.service';
import { WecomClientProvider } from './wecom/wecom-client.provider';
import { WecomBotGateway } from './wecom/wecom-bot.gateway';
import { BotDiagnosticsService } from './bot-diagnostics.service';
import {
  BotMessagePipeline, DedupeMiddleware, DispatchMiddleware, ErrorBoundaryMiddleware,
} from './bot-pipeline';

/**
 * 机器人平台（控制面，运行在 Nest 进程内）。
 *
 * 分层：配置仓库(BotConfigService) → 清单合并(BotManifestService) →
 * 消息管线(去重/异常隔离/路由) → 渠道网关(GATEWAYS) → 具体 bot 实现(BOTS)。
 *
 * 新增 bot：在 bots.manifest.ts 注册并在下方 BOTS 工厂追加；
 * 新增渠道：实现 ChannelGateway 并在 GATEWAYS 工厂追加（含可选 sync 增量同步）。
 */
@Module({
  imports: [FetchModule, ConfigModule],
  controllers: [BotController],
  providers: [
    BotConfigService,
    BotManifestService,
    BotDiagnosticsService,
    DingtalkClientProvider,
    BotRegistryService,
    BotGatewayService,
    DingtalkStreamGateway,
    WecomClientProvider,
    WecomBotGateway,
    // 渠道网关注册表：新增渠道在此追加实现即可，控制面/控制器无需改动。
    {
      provide: GATEWAYS,
      useFactory: (dingtalk: DingtalkStreamGateway, wecom: WecomBotGateway): ChannelGateway[] => [dingtalk, wecom],
      inject: [DingtalkStreamGateway, WecomBotGateway],
    },
    DingtalkAiCardService,
    RiderQueryService,
    // 消息管线：去重 → 异常隔离 → 路由执行；新增切面只需追加一个中间件。
    DedupeMiddleware,
    ErrorBoundaryMiddleware,
    DispatchMiddleware,
    {
      provide: BotMessagePipeline,
      useFactory: (
        dedupe: DedupeMiddleware,
        boundary: ErrorBoundaryMiddleware,
        dispatch: DispatchMiddleware,
      ) => new BotMessagePipeline([dedupe, boundary, dispatch]),
      inject: [DedupeMiddleware, ErrorBoundaryMiddleware, DispatchMiddleware],
    },
    // bot 实例：先作为普通 provider 注册，再用显式数组工厂收集成数组注入注册表。
    StdAchievementBot,
    {
      provide: BOTS,
      useFactory: (std: StdAchievementBot) => [std],
      inject: [StdAchievementBot],
    },
  ],
  exports: [BotRegistryService],
})
export class BotsModule {}
