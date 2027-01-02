import * as XLSX from 'xlsx';
import { KPI_EXPORT_TABS, KpiPerfExportService } from './kpi-perf-export.service.js';

function makeXlsx(rows: unknown[][]): Buffer {
  const ws = XLSX.utils.aoa_to_sheet(rows);
  return XLSX.write(
    { SheetNames: ['Sheet1'], Sheets: { Sheet1: ws } },
    { type: 'buffer', bookType: 'xlsx' },
  ) as Buffer;
}

function jsonResponse(body: any, status = 200): any {
  return { status, ok: status < 400, json: async () => body };
}

const makeCookies = () => ({
  ensure: jest.fn().mockResolvedValue('old-cookie'),
  relogin: jest.fn().mockResolvedValue('fresh-cookie'),
});

const originalFetch = global.fetch;
afterEach(() => {
  (global as any).fetch = originalFetch;
  jest.useRealTimers();
  jest.restoreAllMocks();
});

describe('KpiPerfExportService', () => {
  it('单日直调 exportDetail 返回上游 xlsx 原始字节', async () => {
    const cookies = makeCookies();
    const svc = new KpiPerfExportService(cookies as any);
    const buf = makeXlsx([['日期', '运单ID'], ['20261231', 'A1']]);
    const fetchMock = jest.fn().mockResolvedValue(
      jsonResponse({
        result: {
          code: 200,
          data: { fileName: '考核运单明', extension: 'xlsx', data: buf.toString('base64') },
        },
      }),
    );
    (global as any).fetch = fetchMock;

    const out = await svc.exportTab({ date: '2026-12-31', dayIntervalMs: 0 });

    expect(fetchMock).toHaveBeenCalledTimes(1);
    const [url, init] = fetchMock.mock.calls[0];
    expect(url).toContain('opp.perfDetail.exportDetail/1.0');
    expect(JSON.parse(init.body)).toEqual({
      params: {
        request: {
          planType: 'UPLUS_AGENCY',
          tabCode: 'TRACK_UB',
          queryParam: {
            ds: [
              Date.parse('2026-12-31T00:00:00.000+08:00'),
              Date.parse('2026-12-31T23:59:59.999+08:00'),
            ],
          },
        },
      },
    });
    expect(init.headers.cookie).toBe('old-cookie');
    expect(out.buffer.equals(buf)).toBe(true);
    expect(out.dayCount).toBe(1);
    expect(out.dates).toEqual(['2026-12-31']);
  });

  it('默认窗为本月1号到T-1；多片按天切片并按原表头拼接', async () => {
    jest.useFakeTimers().setSystemTime(new Date('2027-01-03T03:00:00Z')); // 北京 01-03 11:00，默认窗 01-01..01-02
    const svc = new KpiPerfExportService(makeCookies() as any);
    const day1 = makeXlsx([['日期', '运单ID'], ['20270101', 'A1']]);
    const day2 = makeXlsx([['日期', '运单ID'], ['20270102', 'A2']]);
    const fetchMock = jest
      .fn()
      .mockResolvedValueOnce(jsonResponse({ result: { code: 200, data: { data: day1.toString('base64') } } }))
      .mockResolvedValueOnce(jsonResponse({ result: { code: 200, data: { data: day2.toString('base64') } } }));
    (global as any).fetch = fetchMock;

    const out = await svc.exportTab({ dayIntervalMs: 0 });

    expect(fetchMock).toHaveBeenCalledTimes(2);
    const ds1 = JSON.parse(fetchMock.mock.calls[0][1].body).params.request.queryParam.ds;
    const ds2 = JSON.parse(fetchMock.mock.calls[1][1].body).params.request.queryParam.ds;
    expect(ds1).toEqual([
      Date.parse('2027-01-01T00:00:00.000+08:00'),
      Date.parse('2027-01-01T23:59:59.999+08:00'),
    ]);
    expect(ds2).toEqual([
      Date.parse('2027-01-02T00:00:00.000+08:00'),
      Date.parse('2027-01-02T23:59:59.999+08:00'),
    ]);
    expect(out.dates).toEqual(['2027-01-01', '2027-01-02']);
    expect(out.dayCount).toBe(2);
    const ws = XLSX.read(out.buffer, { type: 'buffer' }).Sheets.Sheet1;
    expect(XLSX.utils.sheet_to_json(ws, { header: 1 })).toEqual([
      ['日期', '运单ID'],
      ['20270101', 'A1'],
      ['20270102', 'A2'],
    ]);
  });

  it('按 tab 使用不同切片大小：日指标达成整月一次、骑手日明细 7 天一片', async () => {
    jest.useFakeTimers().setSystemTime(new Date('2027-01-01T03:00:00Z'));
    const svc = new KpiPerfExportService(makeCookies() as any);
    const buf = makeXlsx([['日期'], ['20261201']]);
    const fetchMock = jest.fn().mockResolvedValue(
      jsonResponse({ result: { code: 200, data: { data: buf.toString('base64') } } }),
    );
    (global as any).fetch = fetchMock;

    await svc.exportTab({ tabCode: KPI_EXPORT_TABS.DAY_DATA, dayIntervalMs: 0 });
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(JSON.parse(fetchMock.mock.calls[0][1].body).params.request.tabCode).toBe('DAY_DATA_UB');
    expect(JSON.parse(fetchMock.mock.calls[0][1].body).params.request.queryParam.ds).toEqual([
      Date.parse('2026-12-01T00:00:00.000+08:00'),
      Date.parse('2026-12-31T23:59:59.999+08:00'),
    ]);

    fetchMock.mockClear();
    await svc.exportTab({ tabCode: KPI_EXPORT_TABS.RIDER_DAY, dayIntervalMs: 0 });
    expect(fetchMock).toHaveBeenCalledTimes(5); // 31 天 = 7 + 7 + 7 + 7 + 3
    expect(JSON.parse(fetchMock.mock.calls[0][1].body).params.request.tabCode).toBe('RIDER_DAY_DATA_UB');
    expect(JSON.parse(fetchMock.mock.calls[0][1].body).params.request.queryParam.ds[1]).toBe(
      Date.parse('2026-12-07T23:59:59.999+08:00'),
    );
  });

  it('超过 31 天直接拒绝，不打上游', async () => {
    const svc = new KpiPerfExportService(makeCookies() as any);
    const fetchMock = jest.fn();
    (global as any).fetch = fetchMock;
    await expect(
      svc.exportTab({
        startMs: Date.parse('2026-11-01T00:00:00.000+08:00'),
        endMs: Date.parse('2026-12-31T23:59:59.999+08:00'),
        dayIntervalMs: 0,
      }),
    ).rejects.toThrow(/单次最多导出 31 天/);
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('会话失效时强制重登并重试一次，显式 cookie 不重登', async () => {
    const cookies = makeCookies();
    const svc = new KpiPerfExportService(cookies as any);
    const buf = makeXlsx([['日期'], ['20261231']]);
    const fetchMock = jest
      .fn()
      .mockResolvedValueOnce(jsonResponse({ result: null, error: { name: 'UNAUTHORIZED', message: '未登录' } }))
      .mockResolvedValueOnce(jsonResponse({ result: { code: 200, data: { data: buf.toString('base64') } } }));
    (global as any).fetch = fetchMock;

    await svc.exportTab({ date: '2026-12-31', dayIntervalMs: 0 });
    expect(cookies.relogin).toHaveBeenCalledTimes(1);
    expect(fetchMock.mock.calls[1][1].headers.cookie).toBe('fresh-cookie');

    cookies.relogin.mockClear();
    (global as any).fetch = jest
      .fn()
      .mockResolvedValue(jsonResponse({ result: null, error: { name: 'UNAUTHORIZED', message: '未登录' } }));
    await expect(svc.exportTab({ date: '2026-12-31', cookie: 'manual', dayIntervalMs: 0 })).rejects.toThrow(/未登录/);
    expect(cookies.relogin).not.toHaveBeenCalled();
  });

  it('code=303「请求太频繁」退避重试；切片超数据量上限自动减半', async () => {
    jest.useFakeTimers();
    const svc = new KpiPerfExportService(makeCookies() as any);
    const buf = makeXlsx([['日期'], ['20261231']]);
    const fetchMock = jest
      .fn()
      .mockResolvedValueOnce(jsonResponse({ result: { code: 303, message: '请求太频繁！' } }))
      .mockResolvedValueOnce(jsonResponse({ result: { code: 200, data: { data: buf.toString('base64') } } }));
    (global as any).fetch = fetchMock;

    const p = svc.exportTab({ date: '2026-12-31', dayIntervalMs: 0 });
    await jest.advanceTimersByTimeAsync(60_000);
    const out = await p;
    expect(fetchMock).toHaveBeenCalledTimes(2);
    expect(out.buffer.equals(buf)).toBe(true);

    // chunkDays=2 且 2 天超限 → 自动减半为 1 天/片
    const d1 = makeXlsx([['日期'], ['20261230']]);
    const d2 = makeXlsx([['日期'], ['20261231']]);
    const mock2 = jest
      .fn()
      .mockResolvedValueOnce(jsonResponse({ result: { code: 303, message: '导出数据量大于同步导出最大限制' } }))
      .mockResolvedValueOnce(jsonResponse({ result: { code: 200, data: { data: d1.toString('base64') } } }))
      .mockResolvedValueOnce(jsonResponse({ result: { code: 200, data: { data: d2.toString('base64') } } }));
    (global as any).fetch = mock2;
    const p2 = svc.exportTab({
      startMs: Date.parse('2026-12-30T00:00:00.000+08:00'),
      endMs: Date.parse('2026-12-31T23:59:59.999+08:00'),
      chunkDays: 2,
      dayIntervalMs: 0,
    });
    await jest.advanceTimersByTimeAsync(60_000);
    const out2 = await p2;
    expect(mock2).toHaveBeenCalledTimes(3);
    expect(out2.dates).toEqual(['2026-12-30', '2026-12-31']);
  });
});
