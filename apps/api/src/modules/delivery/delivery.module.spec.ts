import { Global, Module } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { Test } from '@nestjs/testing';
import { PgService } from '../pg/pg.service.js';
import { DeliveryModule } from './delivery.module.js';
import { DeliveryHistoryService } from './delivery-history.service.js';
import { DeliveryStoreService } from './delivery-store.service.js';

/**
 * 运单明细模块的装配自洽性回归（2026-12-30）。
 *
 * 背景：`DeliveryModule` 被 `TasksModule` 引入后，也进入了 **worker 进程**的模块图
 * （worker 的根模块是 `WorkerModule`，不含 `AppModule`）。若本模块依赖的 provider
 * 只在 `AppModule` 里通过 @Global 模块「顺带」可见，worker 进程就会因
 * `UnknownDependenciesException` 在启动瞬间崩溃 —— 表现为任务一直「排队中」，
 * 而 API 进程完全正常（同一个缺陷，两种表现，极易误判为「任务逻辑有问题」）。
 *
 * 本用例用「只装配 DeliveryModule（+ 桩）」来模拟 worker 的模块图：
 * 若本模块自身没有声明 `OperationLogService` 的来源，编译期就会直接抛
 * UnknownDependenciesException（与线上崩溃同一失败点）。
 */
@Global()
@Module({
  providers: [
    { provide: ConfigService, useValue: { get: () => undefined } },
    { provide: PgService, useValue: { isEnabled: false, query: async () => [] } },
  ],
  exports: [ConfigService, PgService],
})
class GlobalsStubModule {}

describe('运单明细模块装配（worker 进程可达）', () => {
  it('不依赖 AppModule 装配顺序即可解析（worker 进程同款模块图）', async () => {
    const moduleRef = await Test.createTestingModule({
      imports: [GlobalsStubModule, DeliveryModule],
    }).compile();

    // DeliveryHistoryService 依赖 OperationLogService（审计）；
    // 它必须由本模块自己声明来源，否则 worker 进程启动即崩。
    expect(moduleRef.get(DeliveryHistoryService, { strict: false })).toBeInstanceOf(DeliveryHistoryService);
    expect(moduleRef.get(DeliveryStoreService, { strict: false })).toBeInstanceOf(DeliveryStoreService);
  });
});
