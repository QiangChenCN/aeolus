import { Module } from '@nestjs/common';
import { AuthModule } from '../../modules/auth/auth.module.js';
import { ComputeModule } from '../../modules/compute/compute.module.js';
import { FetchInfraModule } from './fetch-infra.module.js';
import { RefreshRunnerService } from './runners/refresh-runner.service.js';
import { DeliveryQueryService } from './sources/delivery-query.service.js';
import { DeliveryExportService } from './sources/delivery-export.service.js';
import { AeolusCookieService } from './creds/aeolus-cookie.service.js';
import { AeolusLoginService } from './creds/aeolus-login.service.js';
import { AeolusCredentialsService } from './creds/aeolus-credentials.service.js';
import { CredentialVaultService } from './creds/credential-vault.service.js';
import { UserCredentialStoreService } from './creds/user-credential-store.service.js';
import { DeliveryFetchService } from './sources/delivery-fetch.service.js';
import { KpiPerfExportService } from './sources/kpi-perf-export.service.js';
import { RefreshAllService } from './runners/refresh-all.service.js';
import { FetchController } from './fetch.controller.js';
import { SourceRegistryController } from './source-registry.controller.js';
import { OrangeStormFetchService } from './sources/orange-storm-fetch.service.js';
import { RuledocFetchService } from './sources/ruledoc-fetch.service.js';
import { BoardFetchService } from './sources/board-fetch.service.js';
import { ViolationFetchService } from './sources/violation-fetch.service.js';
import { ViolationListFetchService } from './sources/violation-list-fetch.service.js';
import { ViolationStoreService } from './storage/violation-store.service.js';
import { RealtimeStoreService } from './storage/realtime-store.service.js';
import { ViolationSchedulerService } from './runners/violation-scheduler.service.js';
import { AttendanceFetchService } from './sources/attendance-fetch.service.js';
import {
  ExamineStatisticsQueryService,
  ExamineStatisticsExportService,
} from './sources/attendance-statistic-fetch.service.js';
import { RealtimeAttendanceExportService } from './sources/realtime-attendance-export.service.js';
import { QuarkCredsService } from './creds/quark-creds.service.js';
import { EquipmentFetchService } from './sources/equipment-fetch.service.js';
import { ContactImFetchService } from './sources/contact-im-fetch.service.js';
import { TeamsFetchService } from './sources/teams-fetch.service.js';
import { CookieStatusService } from './runners/cookie-status.service.js';
import { ScheduleFetchService } from './sources/schedule-fetch.service.js';
import { ScheduleExportFetchService } from './sources/schedule-export.service.js';
import { RawCacheService } from './storage/raw-cache.service.js';
import { AttendanceRealtimeStoreService } from './storage/attendance-realtime-store.service.js';
import { CacheGenerationService } from './storage/cache-generation.service.js';
import { FetchCoordinatorService } from './coordinator/fetch-coordinator.service.js';
import { UpstreamFetchGateModule } from '../../common/upstream-fetch-gate.module.js';

/**
 * 取数模块（原属 Python：get_data.* + dashboard/standard/orders_fetch）。
 *
 * 分工（按本次迁移决定）：
 *   · 取数（分页请求 / 会话重登 / 时段切片 / 站点目录 / 登录态探针）
 *     → 本模块（Node）
 *   · 风神 SSO 登录 / 重登 → 本模块（AeolusLoginService + AeolusCookieService）——
 *     2026-09-23 已从 Python `aeolus_sdk` 迁来，取数不再依赖 Python 运行时
 *   · 原始层落盘 → 本模块（运单唯一落点 PG delivery_realtime，由 DeliveryRealtimeWriterService 写；
 *     RawCacheService 只负责 sched JSON；att 由 AttendanceRealtimeStoreService 清空重写入专用表；
 *     违规处罚明细走 PG violation_realtime / violation）
 *   · 大数据计算 → 仍走 Python（ComputePort 委托接口保留）
 *
 * 对外出口：
 *   · `GET /api/fetch/*`  —— 内部取数接口（机器令牌；`teams` 同时供 Python 回调）
 *   · `POST /api/delivery-timeout/raw` / `POST /api/standard/raw` —— 原始层落盘（Nest 调用方直接写，
 *     不再经 Python 回调）；这两个写端点现已分别随 DeliveryTimeoutController / RefreshController
 *     迁到 `src/modules/delivery-timeout`、`src/modules/standard`，但落盘服务仍由本模块提供。
 *     注（2026-10-21）：配送超时看板的**刷新服务** `DeliveryTimeoutRefreshService` 也已迁到看板
 *     自有目录 `src/modules/delivery-timeout/`，本模块只保留它依赖的底层服务
 *     （DeliveryFetchService / RawCacheService）—— 取数与落盘仍是共享基础设施。
 *   · `TeamsModule` / `StatusModule` 复用本模块的 TeamsFetchService / CookieStatusService
 *     提供前端用的 `GET /api/teams` / `GET /api/cookies/status`
 */
@Module({
  imports: [AuthModule, ComputeModule, FetchInfraModule, UpstreamFetchGateModule],
  controllers: [FetchController, SourceRegistryController],
  providers: [
    FetchCoordinatorService,
    DeliveryQueryService,
    DeliveryExportService,
    // 凭证/站点目录基座已下沉到 FetchInfraModule（经 imports 提供），此处不再重复声明，
    // 避免两个 cookie 缓存。exports 仍保留这些 token 供外部模块导入。
    DeliveryFetchService,
    KpiPerfExportService,
    RefreshAllService,
    OrangeStormFetchService,
    RuledocFetchService,
    BoardFetchService,
    ViolationFetchService,
    AttendanceFetchService,
    ExamineStatisticsQueryService,
    ExamineStatisticsExportService,
    RealtimeAttendanceExportService,
    QuarkCredsService,
    EquipmentFetchService,
    ContactImFetchService,
    CookieStatusService,
    ScheduleFetchService,
    ScheduleExportFetchService,
    RefreshRunnerService,
    RawCacheService,
    CacheGenerationService,
    ViolationListFetchService,
    ViolationStoreService,
    RealtimeStoreService,
    ViolationSchedulerService,
    AttendanceRealtimeStoreService,
  ],
  exports: [
    // 下沉到 FetchInfraModule 的 6 个 provider 通过「重导出模块」一次性透传：
    // Nest 不允许本模块直接 export 不属于自己的 provider，只能重导出其来源模块。
    FetchInfraModule,
    FetchCoordinatorService,
    DeliveryQueryService,
    DeliveryExportService,
    DeliveryFetchService,
    KpiPerfExportService,
    RefreshAllService,
    OrangeStormFetchService,
    RuledocFetchService,
    BoardFetchService,
    ViolationFetchService,
    AttendanceFetchService,
    ExamineStatisticsQueryService,
    ExamineStatisticsExportService,
    RealtimeAttendanceExportService,
    QuarkCredsService,
    EquipmentFetchService,
    ContactImFetchService,
    CookieStatusService,
    ScheduleFetchService,
    ScheduleExportFetchService,
    RefreshRunnerService,
    RawCacheService,
    CacheGenerationService,
    ViolationListFetchService,
    ViolationStoreService,
    RealtimeStoreService,
    ViolationSchedulerService,
    AttendanceRealtimeStoreService,
  ],
})
export class FetchModule {}
