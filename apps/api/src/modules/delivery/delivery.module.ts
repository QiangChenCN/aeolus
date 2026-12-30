import { Module } from '@nestjs/common';
import { FetchModule } from '../../infra/fetch/fetch.module.js';
import { OperationLogModule } from '../operation-log/operation-log.module.js';
import { DeliveryStoreService } from './delivery-store.service.js';
import { DeliveryHistoryStoreService } from './delivery-history-store.service.js';
import { DeliveryRefreshService } from './delivery-refresh.service.js';
import { DeliveryHistoryService } from './delivery-history.service.js';
import { DeliveryController } from './delivery.controller.js';

/**
 * 运单明细看板独立模块（2026-10-24 新建）。
 *
 * 看板定位：把「实时运单明细」这一份原始层数据直接摊开给人看 —— 按天 / 站点 / 关键字
 * 查单，不再经过任何聚合计算。因此这里**没有** Python 计算依赖，也没有内部读端点：
 *   · `DeliveryStoreService`   `delivery_realtime` 表的本看板侧读写方（代码不跨看板共享）；
 *   · `DeliveryRefreshService` 刷新取数（复用共享底座 `DeliveryFetchService`，落同一张表）；
 *   · `DeliveryController`     看板 HTTP 入口（`/orders` 查询、`/refresh` 刷新）。
 *
 * 依赖：PgModule 是 @Global，PgService 直接注入；`FetchModule` 提供底层取数与
 * 原始层缓存失效通知（RawCacheService）；`OperationLogModule` 提供操作日志
 * （DeliveryHistoryService 落库后记审计）。
 *
 * 注意（2026-12-30）：本模块被 TasksModule 引入 → 也进入 worker 进程的模块图。
 * worker 的根模块是 WorkerModule（不是 AppModule），所以「只在 AppModule 导入」的
 * @Global 模块在 worker 图里不存在，DeliveryHistoryService 会因解析不到
 * OperationLogService 而让 worker 启动即崩（UnknownDependenciesException）。
 * 故这里显式 import OperationLogModule —— 让本模块自带依赖，不依赖外部装配顺序。
 */
@Module({
  imports: [FetchModule, OperationLogModule],
  controllers: [DeliveryController],
  providers: [
    DeliveryStoreService,
    DeliveryHistoryStoreService,
    DeliveryRefreshService,
    DeliveryHistoryService,
  ],
  exports: [DeliveryStoreService, DeliveryHistoryService, DeliveryHistoryStoreService],
})
export class DeliveryModule {}
