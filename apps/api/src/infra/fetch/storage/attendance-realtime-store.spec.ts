import {
  AttendanceRealtimeStoreService,
  buildAttendancePayload,
} from './attendance-realtime-store.service.js';

/**
 * 实时考勤专用表的写入契约：同一 (日期, 站点) 永远「先 DELETE 再 INSERT」，
 * 且两条语句在同一个事务客户端里按顺序执行，不留新旧混合的中间态。
 */
describe('AttendanceRealtimeStoreService', () => {
  const client = { query: jest.fn() };
  const pg = {
    isEnabled: true,
    tx: jest.fn(async (fn: (c: unknown) => Promise<unknown>) => fn(client)),
    query: jest.fn(),
    queryOne: jest.fn(),
  };
  const svc = new AttendanceRealtimeStoreService(pg as any);

  beforeEach(() => {
    jest.clearAllMocks();
    pg.isEnabled = true;
  });

  it('清空重写：事务内先 DELETE 旧快照，再 INSERT 新快照', async () => {
    const payload = {
      tc: 140,
      rows: [{ knightId: 'a' }, { knightId: 'b' }],
      fetched_at: '2026-12-16T18:28:24',
    };
    await expect(svc.replaceSnapshot('917', '2026-12-16', payload)).resolves.toBe(true);

    expect(pg.tx).toHaveBeenCalledTimes(1);
    expect(client.query).toHaveBeenCalledTimes(2);
    expect(client.query.mock.calls[0][0]).toContain('DELETE FROM biz.attendance_realtime');
    expect(client.query.mock.calls[0][1]).toEqual(['2026-12-16', '917']);
    const insert = client.query.mock.calls[1];
    expect(insert[0]).toContain('INSERT INTO biz.attendance_realtime');
    expect(insert[1]).toEqual([
      '2026-12-16', '917', 140, '2026-12-16T18:28:24', 2, JSON.stringify(payload),
      expect.any(String),
    ]);
  });

  it('空 payload 不清空已有快照', async () => {
    await expect(svc.replaceSnapshot('917', '2026-12-16', null)).resolves.toBe(false);
    await expect(svc.replaceSnapshot('917', '2026-12-16', {})).resolves.toBe(false);
    expect(pg.tx).not.toHaveBeenCalled();
  });

  it('PG 未启用时直接跳过', async () => {
    pg.isEnabled = false;
    await expect(svc.replaceSnapshot('917', '2026-12-16', { tc: 1, rows: [] })).resolves.toBe(false);
    expect(pg.tx).not.toHaveBeenCalled();
  });

  it('读快照直接返回 payload JSONB', async () => {
    const payload = { tc: 120, rows: [{ knightId: 'x' }], fetched_at: '2026-12-16T12:00:00' };
    pg.queryOne.mockResolvedValueOnce({ payload });
    await expect(svc.loadSnapshot('917', '2026-12-16')).resolves.toEqual(payload);
    expect(pg.queryOne).toHaveBeenCalledWith(
      'SELECT payload FROM biz.attendance_realtime WHERE stat_date = $1 AND team_id = $2',
      ['2026-12-16', '917'],
    );
  });
});

describe('buildAttendancePayload', () => {
  it('原始 JSON → 快照 payload（tc/rows/fetched_at），两处写入共用同一形状', () => {
    const raw = { result: { data: [{ knightId: 'a' }, { knightId: 'b' }] } };
    expect(buildAttendancePayload(raw, '120', '2026-12-16T12:00:00')).toEqual({
      tc: 120,
      rows: [{ knightId: 'a' }, { knightId: 'b' }],
      fetched_at: '2026-12-16T12:00:00',
    });
  });
});
