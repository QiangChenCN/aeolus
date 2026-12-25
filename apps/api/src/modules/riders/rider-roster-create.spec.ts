import { RiderRosterDetailStoreService } from './rider-roster-detail-store.service.js';

/**
 * 新增骑手的入职分流：依据入离职历史判定在职/离职/无历史。
 * 只验证分流与事件类型，pg / history 用桩替代，不依赖数据库。
 */
describe('RiderRosterDetailStoreService.create 入职分流', () => {
  function makeStore(opts: {
    histStatus: 'active' | 'left' | 'none';
    existingRow?: { work_status: string; leave_date: Date | string | null } | null;
  }) {
    const client = { query: jest.fn(async () => ({ rows: [] } as any)) };
    const pg = {
      query: jest.fn(async () => [] as any[]),
      queryOne: jest.fn(async () => opts.existingRow ?? null),
      tx: jest.fn(async (fn: (c: any) => Promise<any>) => fn(client)),
    };
    const history = {
      currentStatus: jest.fn(async () => opts.histStatus),
      append: jest.fn(async () => undefined),
    };
    const service = new RiderRosterDetailStoreService(pg as any, history as any);
    (service as any).tableReady = true;
    const data = {
      knightId: 'R1001',
      staffName: '测试骑手',
      departmentId: 'D1',
      departmentName: '一号站点',
      entryDate: '2026-12-15',
    };
    return { service, pg, history, client, data };
  }

  it('历史判定在职：拒绝重复入职，不写库', async () => {
    const s = makeStore({ histStatus: 'active' });
    await expect(s.service.create(s.data)).rejects.toThrow('当前在职，不能重复入职');
    expect(s.pg.tx).not.toHaveBeenCalled();
    expect(s.history.append).not.toHaveBeenCalled();
  });

  it('无历史事件但当前态在职：同样拒绝', async () => {
    const s = makeStore({ histStatus: 'none', existingRow: { work_status: '1', leave_date: null } });
    await expect(s.service.create(s.data)).rejects.toThrow('当前在职，不能重复入职');
    expect(s.pg.tx).not.toHaveBeenCalled();
  });

  it('历史判定离职且当前态有记录：按复职更新，清空离职字段', async () => {
    const s = makeStore({ histStatus: 'left', existingRow: { work_status: '2', leave_date: new Date() } });
    const update = jest.spyOn(s.service, 'update').mockResolvedValue({ ok: true, knightId: 'R1001', workStatus: '1' } as any);

    const res = await s.service.create(s.data);

    expect((res as any).mode).toBe('rehire');
    expect(update).toHaveBeenCalledTimes(1);
    const payload = update.mock.calls[0][0];
    expect(payload.workStatus).toBe('1');
    expect(payload.leaveDate).toBe('');
    expect(payload.applyDate).toBe('');
    expect(payload.dimissionMessage).toBe('');
    expect(payload.entryDate).toBe('2026-12-15');
    expect(s.history.append).not.toHaveBeenCalled();
  });

  it('历史判定离职但当前态无记录：补建记录并追加 rehire 事件', async () => {
    const s = makeStore({ histStatus: 'left', existingRow: null });

    const res = await s.service.create(s.data);

    expect((res as any).mode).toBe('rehire');
    expect(s.history.append).toHaveBeenCalledTimes(1);
    expect(s.history.append.mock.calls[0][1]).toMatchObject({ eventType: 'rehire', knightId: 'R1001' });
  });

  it('无历史且无当前态：全新入职，追加 entry 事件', async () => {
    const s = makeStore({ histStatus: 'none', existingRow: null });

    const res = await s.service.create(s.data);

    expect((res as any).mode).toBe('create');
    expect(s.history.append).toHaveBeenCalledTimes(1);
    expect(s.history.append.mock.calls[0][1]).toMatchObject({ eventType: 'entry', knightId: 'R1001' });
  });
});
