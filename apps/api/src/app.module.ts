import { Module, NestModule, MiddlewareConsumer } from '@nestjs/common';
import { ThrottlerModule } from '@nestjs/throttler';
import { APP_GUARD } from '@nestjs/core';
import { RootConfigModule } from './config/root-config.module.js';
import { AccessGuard } from './common/guards/access.guard.js';
import { UpstreamFetchGateModule } from './common/upstream-fetch-gate.module.js';
import { AuthModule } from './modules/auth/auth.module.js';
import { ComputeModule } from './modules/compute/compute.module.js';
import { StreamingModule } from './modules/streaming/streaming.module.js';
import { TasksModule } from './modules/tasks/tasks.module.js';
import { CronModule } from './modules/cron/cron.module.js';
import { JobsUiModule } from './modules/jobs/jobs-ui.module.js';
import { WorkerSpawnerModule } from './modules/jobs/worker-spawner.module.js';
import { ServeModule } from './modules/serve/serve.module.js';
import { ProxyModule } from './modules/proxy/proxy.module.js';
import { FetchModule } from './infra/fetch/fetch.module.js';
import { DingtalkModule } from './modules/dingtalk/dingtalk.module.js';
import { GroupsModule } from './modules/groups/groups.module.js';
import { MediaModule } from './modules/media/media.module.js';
import { NotifyModule } from './modules/notify/notify.module.js';
import { DingtalkIdModule } from './modules/dingtalk-id/dingtalk-id.module.js';
import { RenderModule } from './modules/render/render.module.js';
import { TeamsModule } from './modules/teams/teams.module.js';
import { StatusModule } from './modules/status/status.module.js';
import { ConfigModule as AppConfigModule } from './modules/config/config.module.js';
import { BotsModule } from './modules/bots/bots.module.js';
import { AssessmentModule } from './modules/assessment/assessment.module.js';
import { StandardModule } from './modules/standard/standard.module.js';
import { DeliveryModule } from './modules/delivery/delivery.module.js';
import { PgModule } from './modules/pg/pg.module.js';
import { OperationLogModule } from './modules/operation-log/operation-log.module.js';
import { RidersModule } from './modules/riders/riders.module.js';
import { StaffModule } from './modules/staff/staff.module.js';
import { HrOrgModule } from './modules/hr-org/hr-org.module.js';
import { PersonnelModule } from './modules/personnel/personnel.module.js';
import { PhotoRectifyModule } from './modules/photo-rectify/photo-rectify.module.js';
import { AttendPeriodModule } from './modules/attend-period/attend-period.module.js';
import { OperationLogMiddleware } from './modules/operation-log/operation-log.middleware.js';
import { AiWebProxyModule } from './modules/ai-web/ai-web-proxy.module.js';
import { WecomModule } from './modules/wecom/wecom.module.js';
import { WeatherForecastModule } from './modules/weather-forecast/weather-forecast.module.js';
import { BiModule } from './modules/bi/bi.module.js';
import { BackgroundSyncModule } from './modules/background-sync/background-sync.module.js';

@Module({
  imports: [
    // 全局配置：启动时校验 env（与 worker 进程共用 RootConfigModule，勿再内联 forRoot）
    RootConfigModule,
    UpstreamFetchGateModule,
    // 频控（内存态；多实例需换 Redis 存储）
    ThrottlerModule.forRoot({ throttlers: [{ ttl: 60000, limit: 60 }] }),
    DingtalkIdModule,
    AuthModule,
    ComputeModule,
    StreamingModule,
    TasksModule,
    CronModule,
    JobsUiModule,
    WorkerSpawnerModule,
    ServeModule,
    ProxyModule,
    FetchModule,
    AppConfigModule,
    DingtalkModule,
    GroupsModule,
    MediaModule,
    NotifyModule,
    RenderModule,
    TeamsModule,
    StatusModule,
    BotsModule,
    AssessmentModule,
    StandardModule,
    DeliveryModule,
    PgModule,
    OperationLogModule,
    RidersModule,
    StaffModule,
    HrOrgModule,
    PersonnelModule,
    PhotoRectifyModule,
    AttendPeriodModule,
    AiWebProxyModule,
    WecomModule,
    WeatherForecastModule,
    BiModule,
    BackgroundSyncModule,
  ],
  // 统一访问闸门：机器令牌闸门 + RBAC 会话鉴权（见 AccessGuard）
  providers: [{ provide: APP_GUARD, useClass: AccessGuard }],
})
export class AppModule implements NestModule {
  // 全局操作日志中间件（替代原先 APP_INTERCEPTOR：拦截器会包裹 SSE 长连接流导致其秒断）
  configure(consumer: MiddlewareConsumer): void {
    consumer.apply(OperationLogMiddleware).forRoutes('*');
  }
}
