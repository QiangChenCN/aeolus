import { RiderRosterDetailStoreService } from './rider-roster-detail-store.service.js';

/**
 * 字段变更留痕：任意业务字段的实际落库变更都要生成 correction 事件（旧值 → 新值），
 * 敏感字段不写明文；同时保留原有的入离职/调站生命周期事件。
 */
describe('RiderRosterDetailStoreService.update 字段变更留痕', () => {
  const existingRow = {
    knight_id: 'R1001', staff_name: '张三', mobile: '13800138000',
    id_number: '110101199001011234', work_status: '1',
    entry_date: new Date('2026-01-01T00:00:00Z'), leave_date: null,
    department_id: 'D1', department_name: '一号站点',
    rider_attribute: '全职', entry_source: '', source_detail: '',
    settlement_method: '', settlement_price: '99.5', remark: '老备注',
    dimission_message: '', id_type: '身份证', pre_leave_date: null,
    apply_date: null, delete_account_date: null, delete_operator: '',
    transfer_date: null, transfer_operator: '', transfer_note: '',
    updated_at: '2026-12-01 10:00:00',
  };

  function makeStore() {
    const client = {
      query: jest.fn(async (sql: string) => ({
        rows: sql.includes('SELECT * FROM rider_roster') ? [existingRow] : [],
      } as any)),
    };
    const pg = {
      query: jest.fn(async () => [] as any[]),
      queryOne: jest.fn(async () => null),
      tx: jest.fn(async (fn: (c: any) => Promise<any>) => fn(client)),
    };
    const history = { append: jest.fn(async () => undefined) };
    const service = new RiderRosterDetailStoreService(pg as any, history as any);
    (service as any).tableReady = true;
    return { service, history, client };
  }

  function appendedEvents(history: { append: jest.Mock }) {
    return history.append.mock.calls.map((c) => c[1]);
  }

  it('任意业务字段变更都记入 correction 的 changes，敏感字段只标记不记明文', async () => {
    const { service, history } = makeStore();
    await service.update({
      knightId: 'R1001',
      mobile: '13900139000',
      remark: '新备注',
      deleteAccountDate: '2026-12-28',
      deleteOperator: '李四',
      riderAttribute: '兼职',
      idNumber: '110101199001019999',
      settlementPrice: '88.5',
    }, null, 'admin');

    const events = appendedEvents(history);
    expect(events.filter((e) => e.eventType === 'correction')).toHaveLength(1);
    const changes = events.find((e) => e.eventType === 'correction').payload.changes;
    expect(changes).toEqual(expect.arrayContaining([
      { field: 'mobile', label: '手机号', oldValue: '13800138000', newValue: '13900139000' },
      { field: 'remark', label: '备注', oldValue: '老备注', newValue: '新备注' },
      { field: 'delete_account_date', label: '删号日期', oldValue: '', newValue: '2026-12-28' },
      { field: 'delete_operator', label: '删号操作人', oldValue: '', newValue: '李四' },
      { field: 'rider_attribute', label: '骑手属性', oldValue: '全职', newValue: '兼职' },
      { field: 'id_number', label: '证件号', oldValue: '***', newValue: '***', sensitive: true },
      { field: 'settlement_price', label: '结算单价', oldValue: '***', newValue: '***', sensitive: true },
    ]));
    const json = JSON.stringify(events);
    expect(json).not.toContain('110101199001011234');
    expect(json).not.toContain('110101199001019999');
    expect(json).not.toContain('99.5');
    expect(json).not.toContain('88.5');
  });

  it('字段值未变化时既不写库也不写留痕事件', async () => {
    const { service, history, client } = makeStore();
    await service.update({
      knightId: 'R1001', mobile: '13800138000', remark: '老备注', riderAttribute: '全职',
      idType: '身份证', deleteOperator: '',
    });

    expect(client.query.mock.calls.some(([sql]) => String(sql).startsWith('UPDATE rider_roster'))).toBe(false);
    expect(history.append).not.toHaveBeenCalled();
  });

  it('落库 UPDATE 与 correction 都只包含实际变化的字段', async () => {
    const { service, history, client } = makeStore();
    await service.update({
      knightId: 'R1001', mobile: '13800138000', remark: '新备注', riderAttribute: '全职',
      idType: '身份证', entryDate: '2026-01-01',
    });

    const updateSql = client.query.mock.calls.find(([sql]) => String(sql).startsWith('UPDATE rider_roster'))?.[0];
    expect(updateSql).toContain('remark = $2');
    expect(updateSql).toContain('updated_at = $3');
    expect(updateSql).not.toContain('mobile = ');
    expect(updateSql).not.toContain('rider_attribute = ');
    const changes = history.append.mock.calls.map((c) => c[1]).find((e) => e.eventType === 'correction').payload.changes;
    expect(changes).toEqual([{ field: 'remark', label: '备注', oldValue: '老备注', newValue: '新备注' }]);
  });

  it('办理离职时生命周期事件与字段变更留痕并存，且无重复补正', async () => {
    const { service, history } = makeStore();
    await service.update({
      knightId: 'R1001',
      workStatus: '2',
      leaveDate: '2026-12-28',
      applyDate: '2026-12-20',
      dimissionMessage: '个人原因',
      deleteAccountDate: '2026-12-28',
      deleteOperator: '王五',
    }, null, 'admin');

    const events = appendedEvents(history);
    expect(events.filter((e) => e.eventType === 'leave')).toHaveLength(1);
    const corrections = events.filter((e) => e.eventType === 'correction');
    expect(corrections).toHaveLength(1);
    const fields = corrections[0].payload.changes.map((c: { field: string }) => c.field);
    expect(fields).toEqual(expect.arrayContaining([
      'work_status', 'leave_date', 'apply_date', 'dimission_message', 'delete_account_date', 'delete_operator',
    ]));
    expect(fields).not.toContain('updated_at');
    expect(fields).not.toContain('knight_id');
  });
});
