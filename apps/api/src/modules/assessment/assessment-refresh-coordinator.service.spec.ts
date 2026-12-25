import { AssessmentRefreshCoordinatorService } from './assessment-refresh-coordinator.service.js';

describe('AssessmentRefreshCoordinatorService', () => {
  function makeCoordinator() {
    let resolveViolation: (v: unknown) => void = () => {};
    const violation = {
      fetchAndLand: jest.fn(
        () => new Promise((resolve) => { resolveViolation = resolve; }),
      ),
    };
    const delivery = { fetchAndLand: jest.fn(async () => ({ ok: true, msg: '运单 ok' })) };
    const cache = { invalidate: jest.fn(async () => {}) };
    const events = { emitUpdated: jest.fn() };
    const service = new AssessmentRefreshCoordinatorService(
      violation as any,
      delivery as any,
      cache as any,
      events as any,
    );
    return { service, violation, delivery, cache, events, finish: () => resolveViolation({ ok: true, msg: '违规 ok' }) };
  }

  it('同一天并发刷新复用在途 Promise，取数/失效/SSE 各只做一次', async () => {
    const c = makeCoordinator();
    const p1 = c.service.refresh('2026-12-08');
    const p2 = c.service.refresh('2026-12-08');

    expect(p2).toBe(p1);
    expect(c.violation.fetchAndLand).toHaveBeenCalledTimes(1);
    expect(c.delivery.fetchAndLand).toHaveBeenCalledTimes(1);
    expect(c.service.isRefreshing('2026-12-08')).toBe(true);

    c.finish();
    const [r1, r2] = await Promise.all([p1, p2]);
    expect(r1.ok).toBe(true);
    expect(r2).toBe(r1);
    expect(r1.durations_ms.total).toBeGreaterThanOrEqual(0);
    expect(c.cache.invalidate).toHaveBeenCalledTimes(1);
    expect(c.events.emitUpdated).toHaveBeenCalledTimes(1);
    expect(c.service.isRefreshing('2026-12-08')).toBe(false);
  });

  it('在途结束后再次刷新会重新取数', async () => {
    const c = makeCoordinator();
    const p1 = c.service.refresh('2026-12-08');
    c.finish();
    await p1;
    const p2 = c.service.refresh('2026-12-08');
    c.finish();
    await p2;
    expect(c.violation.fetchAndLand).toHaveBeenCalledTimes(2);
    expect(c.delivery.fetchAndLand).toHaveBeenCalledTimes(2);
  });
});
