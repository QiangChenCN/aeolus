import { Global, Module } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { Test } from '@nestjs/testing';
import { COMPUTE_PORT } from '../compute/compute.port.js';
import { DataPermService } from '../auth/data-perm.service.js';
import { RefreshAllService } from '../../infra/fetch/runners/refresh-all.service.js';
import { PgService } from '../pg/pg.service.js';
import { DingtalkIdModule } from '../dingtalk-id/dingtalk-id.module.js';
import { OperationLogModule } from '../operation-log/operation-log.module.js';
import { BackgroundSyncModule } from './background-sync.module.js';
import { BackgroundSyncController } from './background-sync.controller.js';
import { BackgroundSyncSchedulerService } from './background-sync-scheduler.service.js';
import { UpstreamSourceSyncService } from './upstream-source-sync.service.js';
import { BACKGROUND_SYNC_JOBS } from './background-sync-jobs.js';
import { AssessmentEventBus } from '../assessment/assessment-events.service.js';
import { AssessmentAutoRefreshService } from '../assessment/assessment-auto-refresh.service.js';

@Global()
@Module({
  providers: [
    { provide: ConfigService, useValue: { get: () => undefined } },
    { provide: PgService, useValue: { isEnabled: false, query: async () => [] } },
  ],
  exports: [ConfigService, PgService],
})
class GlobalsStubModule {}

describe('定时取数作业统一调度模块装配', () => {
  it('模块图可编译，状态接口统一列出数据源与历史日补作业', async () => {
    const moduleRef = await Test.createTestingModule({
      imports: [GlobalsStubModule, DingtalkIdModule, OperationLogModule, BackgroundSyncModule],
    }).compile();

    expect(moduleRef.get(UpstreamSourceSyncService, { strict: false })).toBeInstanceOf(UpstreamSourceSyncService);
    const scheduler = moduleRef.get(BackgroundSyncSchedulerService, { strict: false });
    expect(scheduler).toBeInstanceOf(BackgroundSyncSchedulerService);
    const controller = moduleRef.get(BackgroundSyncController, { strict: false });
    const status = controller.status();
    expect(status.jobs.map((j: { key: string }) => j.key)).toEqual(BACKGROUND_SYNC_JOBS.map((j) => j.key));
    expect(status.jobs.find((j: { key: string }) => j.key === 'orders')?.intervalSec).toBe(60);
    // 排班出勤没有派生数据集了（2026-12-30 改为按需读本地原始层现算），作业清单里自然也没有它
    expect(status.jobs.find((j: { key: string }) => j.key === 'attend-period')).toBeUndefined();
    expect(status.jobs.find((j: { key: string }) => j.key === 'violation-daily')?.intervalSec).toBe(86400);
    expect(status.jobs.find((j: { key: string }) => j.key === 'violation-daily')?.startTime).toBe('03:00');
    expect(status.jobs.find((j: { key: string }) => j.key === 'delivery-history')?.startTime).toBe('04:00');
  });

  it('历史日补与数据源同样支持热调整周期和恢复默认', async () => {
    const moduleRef = await Test.createTestingModule({
      imports: [GlobalsStubModule, DingtalkIdModule, OperationLogModule, BackgroundSyncModule],
    }).compile();
    const scheduler = moduleRef.get(BackgroundSyncSchedulerService, { strict: false });

    expect(await scheduler.setIntervalSec('violation-daily', 3600)).toEqual({ ok: true, intervalSec: 3600 });
    expect(scheduler.getStatus().jobs.find((j) => j.key === 'violation-daily')?.intervalSec).toBe(3600);
    expect(await scheduler.setIntervalSec('violation-daily', null)).toEqual({ ok: true, intervalSec: 86400 });
    expect(scheduler.getStatus().jobs.find((j) => j.key === 'violation-daily')?.intervalSec).toBe(86400);
  });

  it('开始时间支持热调整、恢复默认并拒绝非法值', async () => {
    const moduleRef = await Test.createTestingModule({
      imports: [GlobalsStubModule, DingtalkIdModule, OperationLogModule, BackgroundSyncModule],
    }).compile();
    const scheduler = moduleRef.get(BackgroundSyncSchedulerService, { strict: false });

    expect((await scheduler.setStartTime('delivery-history', '24:00')).ok).toBe(false);
    expect(await scheduler.setStartTime('delivery-history', '05:30')).toEqual({ ok: true, startTime: '05:30' });
    expect(scheduler.getStatus().jobs.find((j) => j.key === 'delivery-history')?.startTime).toBe('05:30');
    expect(await scheduler.setStartTime('delivery-history', null)).toEqual({ ok: true, startTime: '04:00' });
    expect(scheduler.getStatus().jobs.find((j) => j.key === 'delivery-history')?.startTime).toBe('04:00');
  });

  it('排班出勤不再有派生数据集步骤：取数落盘后不回调计算服务重建快照', async () => {
    const proxy = jest.fn(async () => ({ ok: true, data: { ok: true } }));
    const moduleRef = await Test.createTestingModule({
      imports: [GlobalsStubModule, DingtalkIdModule, OperationLogModule, BackgroundSyncModule],
    })
      .overrideProvider(COMPUTE_PORT)
      .useValue({ proxy, run: jest.fn() })
      .overrideProvider(DataPermService)
      .useValue({ orgCities: () => ({ 城市: ['917521136'] }) })
      .compile();
    const sync = moduleRef.get(UpstreamSourceSyncService, { strict: false });
    const refreshAll = moduleRef.get(RefreshAllService, { strict: false });
    jest.spyOn(refreshAll, 'fetchAttendance').mockResolvedValue({ ok: true, tc: 120, rows: 1 });
    jest.spyOn(refreshAll, 'fetchSchedule').mockResolvedValue({ ok: true, rows: 1 });

    await sync.sync('attendance');
    await sync.sync('schedule');

    // 派生数据集已删除（2026-12-30）：看板改为按需读本地原始层现算，
    // 取数作业只负责落盘 + 递增 generation，不得再回调计算服务重建共享快照。
    expect(proxy).not.toHaveBeenCalled();
  });

  it('一轮调度把所有到期作业都跑完（同周期作业不再互相饿死）', async () => {
    const moduleRef = await Test.createTestingModule({
      imports: [GlobalsStubModule, DingtalkIdModule, OperationLogModule, BackgroundSyncModule],
    })
      .overrideProvider(COMPUTE_PORT)
      .useValue({ proxy: jest.fn(), run: jest.fn() })
      .compile();
    const scheduler = moduleRef.get(BackgroundSyncSchedulerService, { strict: false });
    const sync = moduleRef.get(UpstreamSourceSyncService, { strict: false });
    const called: string[] = [];
    jest.spyOn(sync, 'sync').mockImplementation(async (key: string) => {
      called.push(key);
      return { ok: true, message: 'ok', rows: 1 };
    });

    // 把 3 个同周期作业都置为「已到期」
    const store = (scheduler as any).store;
    for (const key of ['orders', 'schedule', 'attendance']) {
      await store.saveState(key, {
        last_run_at: null, last_run_at_ms: null, next_run_at_ms: Date.now() - 60_000,
        last_status: null, last_message: '', duration_ms: null, rows: null,
      });
    }

    await (scheduler as any).tick();

    expect(called.sort()).toEqual(['attendance', 'orders', 'schedule']);
    // 下次执行时刻必须落在未来，避免执行完立刻重跑
    for (const key of ['orders', 'schedule', 'attendance']) {
      const next = scheduler.getStatus().jobs.find((j) => j.key === key)?.next_run_at_ms as number;
      expect(next).toBeGreaterThan(Date.now());
    }
  });

  it('后台运单同步成功后推 SSE updated，并更新服务质量看板倒计时时钟', async () => {
    const moduleRef = await Test.createTestingModule({
      imports: [GlobalsStubModule, DingtalkIdModule, OperationLogModule, BackgroundSyncModule],
    })
      .overrideProvider(COMPUTE_PORT)
      .useValue({ proxy: jest.fn(), run: jest.fn() })
      .compile();
    const scheduler = moduleRef.get(BackgroundSyncSchedulerService, { strict: false });
    const sync = moduleRef.get(UpstreamSourceSyncService, { strict: false });
    const events = moduleRef.get(AssessmentEventBus, { strict: false });
    const auto = moduleRef.get(AssessmentAutoRefreshService, { strict: false });
    jest.spyOn(sync, 'sync').mockResolvedValue({ ok: true, message: 'ok', rows: 1 });

    const seen: string[] = [];
    const sub = events.stream$.subscribe((ev) => seen.push(ev.type));

    expect(await scheduler.runNow('orders')).toMatchObject({ ok: true });
    sub.unsubscribe();

    expect(seen).toEqual(['updated']);
    const cfg = auto.getConfig();
    expect(cfg.last_fetch_ms).toBeGreaterThan(0);
    expect(cfg.next_fetch_at).toBeGreaterThan(Date.now());
    expect(cfg.intervalSec).toBe(60);
  });
});
