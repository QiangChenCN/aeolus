import { UpstreamFetchGateService } from './upstream-fetch-gate.service.js';

describe('UpstreamFetchGateService —— 上游取数进程内单飞', () => {
  it('同一时刻只允许一个取数作业持有闸门，后来者跳过而不是并发打上游', async () => {
    const gate = new UpstreamFetchGateService();
    let releaseFirst: () => void = () => {};
    const first = new Promise<string>((resolve) => {
      void gate.runExclusive('cron:delivery-history', async () => {
        await new Promise<void>((r) => { releaseFirst = r; });
        resolve('first-done');
        return 'first';
      });
    });
    // 等待第一个作业抢占闸门
    await Promise.resolve();
    expect(gate.isBusy()).toBe(true);
    expect(gate.current().label).toBe('cron:delivery-history');

    const secondCalled = jest.fn();
    const second = await gate.runExclusive('bg-sync:assessment', async () => {
      secondCalled();
      return 'second';
    });
    expect(second).toBeNull();
    expect(secondCalled).not.toHaveBeenCalled();

    releaseFirst();
    await expect(first).resolves.toBe('first-done');
    expect(gate.isBusy()).toBe(false);

    const third = await gate.runExclusive('bg-sync:assessment', async () => 'third');
    expect(third).toBe('third');
  });
});
