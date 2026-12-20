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
import { BotPushIngressController } from './bot-push.controller';
import { StdAchievementBot } from './impls/std-achievement/std-achievement.bot';
import { RiderQueryService } from './impls/std-achievement/rider-query.service';
import { WecomClientProvider } from './wecom/wecom-client.provider';
import { WecomBotGateway } from './wecom/wecom-bot.gateway';
import { WeixinClientProvider } from './weixin/weixin-client.provider';
import { WeixinBotGateway } from './weixin/weixin-bot.gateway';
import { BotDiagnosticsService } from './bot-diagnostics.service';
import { BotEventStoreService } from './bot-event-store.service';
import { BotPushDeliveryService } from './bot-push-delivery.service';
import {
  BotMessagePipeline, DedupeMiddleware, DispatchMiddleware, ErrorBoundaryMiddleware,
} from './bot-pipeline';
import { BotCommandMiddleware, BotPolicyMiddleware, BotSessionService } from './bot-policy';
import { BotConsoleService } from './bot-console.service';
import { BotLlmService } from './bot-llm.service';
import { LlmFallbackMiddleware } from './bot-llm.middleware';
import { BotLoginService } from './bot-login.service';
import { BotMediaService } from './bot-media.service';
import { BotMediaController } from './bot-media.controller';
import { BotFeedbackService } from './bot-feedback.service';
import { BotFeedbackController } from './bot-feedback.controller';
import { BotToolCallService } from './bot-tool-call.service';
import { BotMonitoringStoreService } from './bot-monitoring-store.service';
import { BotReminderService } from './bot-reminder.service';
import { BotReminderScheduler } from './bot-reminder.scheduler';
import { BotReminderController } from './bot-reminder.controller';
import { BotPipelineService } from './bot-pipeline.service';
import { BotPipelineController } from './bot-pipeline.controller';
import { BotPipelineRunsService } from './bot-pipeline-runs.service';
import { BotRunService } from './bot-run.service';
import { SessionAdmissionMiddleware } from './bot-session-admission';
import { SessionScopeMiddleware } from './bot-session-scope';
import { BotPluginService } from './bot-plugin.service';
import { BotPluginController } from './bot-plugin.controller';
import { MediaModule } from '../media/media.module';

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
  imports: [FetchModule, ConfigModule, MediaModule],
  controllers: [
    BotController, BotPushIngressController, BotMediaController, BotFeedbackController,
    BotPluginController, BotReminderController, BotPipelineController,
  ],
  providers: [
    BotConfigService,
    BotManifestService,
    BotDiagnosticsService,
    BotEventStoreService,
    BotPushDeliveryService,
    BotSessionService,
    BotLlmService,
    BotConsoleService,
    BotLoginService,
    BotMediaService,
    BotFeedbackService,
    BotToolCallService,
    BotMonitoringStoreService,
    BotReminderService,
    BotReminderScheduler,
    BotPipelineService,
    BotPipelineRunsService,
    BotRunService,
    BotPluginService,
    SessionScopeMiddleware,
    DingtalkClientProvider,
    BotRegistryService,
    BotGatewayService,
    DingtalkStreamGateway,
    WecomClientProvider,
    WecomBotGateway,
    WeixinClientProvider,
    WeixinBotGateway,
    // 渠道网关注册表：新增渠道在此追加实现即可，控制面/控制器无需改动。
    {
      provide: GATEWAYS,
      useFactory: (
        dingtalk: DingtalkStreamGateway,
        wecom: WecomBotGateway,
        weixin: WeixinBotGateway,
      ): ChannelGateway[] => [dingtalk, wecom, weixin],
      inject: [DingtalkStreamGateway, WecomBotGateway, WeixinBotGateway],
    },
    DingtalkAiCardService,
    RiderQueryService,
    // 消息管线：异常隔离 → 会话作用域 → 去重 → 会话准入 → 消息策略(入口/出口) → 系统命令 → 路由执行 → 模型回落。
    // 会话作用域放在最前：它算出本条消息的会话 ID 与流水线阶段开关，
    // 后续所有中间件（去重、策略、会话表、准入）都依赖同一份结果——
    // 阶段开关必须先于消费它的中间件，否则「关掉预处理」之类的配置读不到 ctx.stages，形同虚设。
    // 异常隔离包住全部中间件：任何一环抛错都不会冒泡到 IM 长连接。
    // 会话准入放在策略之前：同一会话已有任务在跑时，本条消息直接回「会话忙」，
    // 不进入策略与业务处理（对齐 LangBot 的 SessionAdmission）。
    // 策略包住命令、分发与回落，故所有回复都共享限速、延迟、@、引用等出口规则；
    // 回落置于末尾，只在规则处理器无回复/用法提示时接管，不覆盖业务结果。
    DedupeMiddleware,
    ErrorBoundaryMiddleware,
    SessionScopeMiddleware,
    SessionAdmissionMiddleware,
    BotPolicyMiddleware,
    BotCommandMiddleware,
    DispatchMiddleware,
    LlmFallbackMiddleware,
    {
      provide: BotMessagePipeline,
      useFactory: (
        dedupe: DedupeMiddleware,
        boundary: ErrorBoundaryMiddleware,
        scope: SessionScopeMiddleware,
        admission: SessionAdmissionMiddleware,
        policy: BotPolicyMiddleware,
        command: BotCommandMiddleware,
        dispatch: DispatchMiddleware,
        fallback: LlmFallbackMiddleware,
        diag: BotDiagnosticsService,
      ) => new BotMessagePipeline(
        [boundary, scope, dedupe, admission, policy, command, dispatch, fallback],
        diag,
      ),
      inject: [
        DedupeMiddleware, ErrorBoundaryMiddleware, SessionScopeMiddleware,
        SessionAdmissionMiddleware, BotPolicyMiddleware, BotCommandMiddleware,
        DispatchMiddleware, LlmFallbackMiddleware, BotDiagnosticsService,
      ],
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
