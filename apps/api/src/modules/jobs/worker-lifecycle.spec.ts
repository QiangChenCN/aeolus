import * as os from 'os';
import { WorkerHeartbeatService } from './worker-heartbeat.service.js';
import { WorkerService } from './worker.service.js';
import { WorkerSpawnerService } from './worker-spawner.service.js';

/**
 * 重启后 worker 异常的根因回归：
 * 1) worker 优雅停机必须 await 删除心跳行；
 * 2) 新后端判重必须核实本机 PID 存活并清理死进程残留心跳，而不是只信 last_seen。
 */
describe('worker 心跳与重启拉起', () => {
  const now = Date.now();

  function makeHeartbeat(rows: any[]) {
    const pg = {
      query: jest.fn(async (sql: string) => (sql.includes('DELETE FROM') ? [] : rows)),
    };
    return { service: new WorkerHeartbeatService(pg as any), pg };
  }

  it('activeAlive 清理本机死进程残留心跳，不计入存活', async () => {
    const { service, pg } = makeHeartbeat([
      { worker_id: 'host-99999999', host: os.hostname(), pid: 99999999, last_seen: now },
    ]);
    const res = await service.activeAlive();
    expect(res.count).toBe(0);
    expect(pg.query).toHaveBeenCalledWith(
      expect.stringContaining('DELETE FROM worker_heartbeat WHERE worker_id = $1'),
      ['host-99999999'],
    );
  });

  it('activeAlive 保留本机存活 worker 与远端 worker，不误删', async () => {
    const { service, pg } = makeHeartbeat([
      { worker_id: 'host-alive', host: os.hostname(), pid: 424242, last_seen: now },
      { worker_id: 'remote-1', host: 'other-host', pid: 12345, last_seen: now - 1000 },
    ]);
    const spy = jest.spyOn(service as any, 'isLocalWorkerAlive')
      .mockImplementation((pid: number) => pid === 424242);
    const res = await service.activeAlive();
    expect(res.count).toBe(2);
    expect(res.workers).toEqual(['host-alive', 'remote-1']);
    expect(pg.query).not.toHaveBeenCalledWith(
      expect.stringContaining('DELETE FROM'),
      expect.anything(),
    );
    spy.mockRestore();
  });

  it('isLocalWorkerAlive 对无效或不存在的 PID 返回 false', () => {
    const { service } = makeHeartbeat([]);
    expect((service as any).isLocalWorkerAlive(0)).toBe(false);
    expect((service as any).isLocalWorkerAlive(-1)).toBe(false);
    expect((service as any).isLocalWorkerAlive(99999999)).toBe(false);
  });

  it('WorkerService.onModuleDestroy 等待 release 完成', async () => {
    let released = false;
    const heartbeat = {
      beat: jest.fn(async () => undefined),
      release: jest.fn(async () => { released = true; }),
    };
    const jobQueue = { recoverStale: jest.fn(async () => 0) };
    const service = new WorkerService(jobQueue as any, {} as any, heartbeat as any);
    service.onModuleInit();
    await service.onModuleDestroy();
    expect(released).toBe(true);
    expect(heartbeat.release).toHaveBeenCalledTimes(1);
  });

  it('ensureWorker 依据 activeAlive 结果决定是否拉起', async () => {
    const heartbeat = {
      activeAlive: jest.fn(async () => ({ count: 1, lastSeen: now, workers: ['host-alive'] })),
      release: jest.fn(async () => undefined),
    };
    const spawner = new WorkerSpawnerService(heartbeat as any);
    const spawn = jest.spyOn(spawner as any, 'spawnOnce').mockImplementation(() => undefined);
    await (spawner as any).ensureWorker();
    expect(spawn).not.toHaveBeenCalled();

    heartbeat.activeAlive.mockResolvedValue({ count: 0, lastSeen: null, workers: [] });
    await (spawner as any).ensureWorker();
    expect(spawn).toHaveBeenCalledTimes(1);
  });
});
