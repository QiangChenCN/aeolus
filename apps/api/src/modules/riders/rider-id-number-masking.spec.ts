import { maskIdNumber } from '../../common/format.util.js';
import { RiderRosterDetailStoreService } from './rider-roster-detail-store.service.js';

/** 证件号默认脱敏下发，完整值仅通过 /riders/id-number 按需返回。 */
describe('证件号默认脱敏', () => {
  it('maskIdNumber 保留前 6 后 4，短号码与已脱敏值不二次打码', () => {
    expect(maskIdNumber('110101199001011234')).toBe('110101********1234');
    expect(maskIdNumber('13800138000')).toBe('138****8000');
    expect(maskIdNumber('12345')).toBe('****');
    expect(maskIdNumber('110101********1234')).toBe('110101********1234');
    expect(maskIdNumber('')).toBe('');
  });

  it('列表/档案查询返回脱敏证件号且不泄漏内部原始别名', async () => {
    const clientQuery = jest.fn(async () => ({ rows: [] } as any));
    const pg = {
      query: jest.fn(async (sql: string) => (sql.includes('SELECT count(*)')
        ? [{ cnt: '1' }]
        : [{
          knightId: 'R1001', staffName: '张三', idNumber: '',
          _idNumberRaw: '110101199001011234',
        }]) as any[]),
      queryOne: jest.fn(async () => ({ cnt: '1' })),
      tx: jest.fn(async (fn: (c: any) => Promise<any>) => fn({ query: clientQuery })),
    };
    const service = new RiderRosterDetailStoreService(pg as any, { append: jest.fn() } as any);
    (service as any).tableReady = true;

    const res = await service.list({ page: 1, pageSize: 50 });
    expect(res.rows[0].idNumber).toBe('110101********1234');
    expect('_idNumberRaw' in res.rows[0]).toBe(false);
    // 查询 SQL 中原始值只以内部别名取出，不对外暴露为 idNumber。
    const selectSql = pg.query.mock.calls.find(([sql]) => String(sql).includes('_idNumberRaw'))?.[0] || '';
    expect(selectSql).toContain(`id_number AS "_idNumberRaw"`);
    expect(selectSql).toContain(`'' AS "idNumber"`);
  });

  it('按需查询接口仍返回完整证件号', async () => {
    const pg = {
      query: jest.fn(async () => [] as any[]),
      queryOne: jest.fn(async () => ({ department_id: 'D1', id_number: '110101199001011234' })),
      tx: jest.fn(),
    };
    const service = new RiderRosterDetailStoreService(pg as any, { append: jest.fn() } as any);
    (service as any).tableReady = true;

    const res = await service.idNumber('R1001', null);
    expect(res).toMatchObject({ ok: true, idNumber: '110101199001011234' });
  });
});
