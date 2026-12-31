import * as XLSX from 'xlsx';
import { AssessmentRefreshCoordinatorService } from './assessment-refresh-coordinator.service.js';

function sampleXlsx(): Buffer {
  const wb = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(
    wb,
    XLSX.utils.aoa_to_sheet([['订单号'], ['ORD1']]),
    'Sheet1',
  );
  return XLSX.write(wb, { type: 'buffer', bookType: 'xlsx' }) as Buffer;
}

const sampleCsv = Buffer.from('处罚单号,骑手\nP1,张三\n', 'latin1');

describe('AssessmentRefreshCoordinatorService', () => {
  function makeCoordinator() {
    let resolveViolation: (v: unknown) => void = () => {};
    const violations = {
      downloadCsv: jest.fn(
        () => new Promise((resolve) => { resolveViolation = resolve; }),
      ),
    };
    const orders = { fetchOrders: jest.fn(async () => sampleXlsx()) };
    const detail = {
      upsertViolationDay: jest.fn(async () => 1),
      upsertViolationHistoryDay: jest.fn(async () => 1),
      markBackfill: jest.fn(async () => {}),
      replaceDeliveryDay: jest.fn(async () => 1),
    };
    const cache = { invalidate: jest.fn(async () => {}) };
    const events = { emitUpdated: jest.fn() };
    const service = new AssessmentRefreshCoordinatorService(
      violations as any,
      orders as any,
      detail as any,
      cache as any,
      events as any,
    );
    return {
      service,
      violations,
      orders,
      detail,
      cache,
      events,
      finish: () => resolveViolation({ buf: sampleCsv }),
    };
  }

  it('同一天并发刷新复用在途 Promise，取数/失效/SSE 各只做一次', async () => {
    const c = makeCoordinator();
    const p1 = c.service.refresh('2026-12-08');
    const p2 = c.service.refresh('2026-12-08');

    expect(p2).toBe(p1);
    expect(c.violations.downloadCsv).toHaveBeenCalledTimes(1);
    expect(c.orders.fetchOrders).toHaveBeenCalledTimes(1);
    expect(c.service.isRefreshing('2026-12-08')).toBe(true);

    c.finish();
    const [r1, r2] = await Promise.all([p1, p2]);
    expect(r1.ok).toBe(true);
    expect(r2).toBe(r1);
    expect(r1.violation.msg).toContain('已写实时表 violation_realtime');
    expect(r1.delivery.msg).toContain('已写实时表 delivery_realtime');
    expect(c.detail.upsertViolationDay).toHaveBeenCalledTimes(1);
    expect(c.detail.replaceDeliveryDay).toHaveBeenCalledTimes(1);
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
    expect(c.violations.downloadCsv).toHaveBeenCalledTimes(2);
    expect(c.orders.fetchOrders).toHaveBeenCalledTimes(2);
  });

  it('historyOnly 只写历史表并打回补水位，不碰实时表', async () => {
    const c = makeCoordinator();
    c.violations.downloadCsv.mockResolvedValueOnce({ buf: sampleCsv });
    const r = await c.service.refreshViolation('2026-12-08', { historyOnly: true });
    expect(r.msg).toContain('已写历史表 violation');
    expect(c.detail.upsertViolationHistoryDay).toHaveBeenCalledTimes(1);
    expect(c.detail.markBackfill).toHaveBeenCalledWith('violation', '2026-12-08', 1);
    expect(c.detail.upsertViolationDay).not.toHaveBeenCalled();
  });

  it('违规上游失败时不写表并如实抛出错误', async () => {
    const c = makeCoordinator();
    c.violations.downloadCsv.mockRejectedValueOnce(new Error('上游超时'));
    await expect(c.service.refreshViolation('2026-12-08')).rejects.toThrow('违规取数失败：上游超时');
    expect(c.detail.upsertViolationDay).not.toHaveBeenCalled();
    expect(c.detail.upsertViolationHistoryDay).not.toHaveBeenCalled();
  });

  it('运单上游失败时不写表并如实抛出错误', async () => {
    const c = makeCoordinator();
    c.orders.fetchOrders.mockRejectedValueOnce(new Error('上游超时'));
    await expect(c.service.refreshDelivery('2026-12-08')).rejects.toThrow('运单取数失败：上游超时');
    expect(c.detail.replaceDeliveryDay).not.toHaveBeenCalled();
  });

  it('日期格式错误直接抛出，不静默吞掉', async () => {
    const c = makeCoordinator();
    await expect(c.service.refreshViolation('bad-date')).rejects.toThrow('日期格式错误');
    await expect(c.service.refreshDelivery('bad-date')).rejects.toThrow('日期格式错误');
    expect(c.violations.downloadCsv).not.toHaveBeenCalled();
    expect(c.orders.fetchOrders).not.toHaveBeenCalled();
  });
});
