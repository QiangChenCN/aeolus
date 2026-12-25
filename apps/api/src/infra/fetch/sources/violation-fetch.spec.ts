import { normalizeViolationRow } from '@aeolus/shared';
import { ViolationFetchService } from './violation-fetch.service.js';
import { ViolationListFetchService } from './violation-list-fetch.service.js';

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
  jest.restoreAllMocks();
});

describe('ViolationFetchService', () => {
  it('会话失效时强制重登并重试一次', async () => {
    const cookies = makeCookies();
    const svc = new ViolationFetchService(cookies as any);
    const fetchMock = jest
      .fn()
      .mockResolvedValueOnce(
        jsonResponse({ result: null, error: { name: 'UNAUTHORIZED', message: '未登录' } }),
      )
      .mockResolvedValueOnce(
        jsonResponse({ result: { code: '200', data: { fileUrl: 'https://oss.example/x.csv' } } }),
      )
      .mockResolvedValueOnce({ arrayBuffer: async () => Buffer.from('a,b\n1,2') } as any);
    (global as any).fetch = fetchMock;

    const out = await svc.downloadCsv(1, 2);

    expect(cookies.relogin).toHaveBeenCalledTimes(1);
    expect(fetchMock).toHaveBeenCalledTimes(3);
    // 连接器只取数：返回上游 CSV 原始字节（GBK），解码是调用方的事。
    expect(Buffer.isBuffer(out.buf)).toBe(true);
    expect(out.buf.toString('utf-8')).toBe('a,b\n1,2');
    expect(out.fileUrl).toBe('https://oss.example/x.csv');
  });

  it('显式传入 cookie 时会话失效不重登', async () => {
    const cookies = makeCookies();
    const svc = new ViolationFetchService(cookies as any);
    (global as any).fetch = jest
      .fn()
      .mockResolvedValueOnce(
        jsonResponse({ result: null, error: { name: 'UNAUTHORIZED', message: '未登录' } }),
      );

    await expect(svc.downloadCsv(1, 2, 'manual-cookie')).rejects.toThrow(/未登录/);
    expect(cookies.relogin).not.toHaveBeenCalled();
  });
});

describe('ViolationListFetchService', () => {
  const result = (data: any) => jsonResponse({ result: { code: '200', data } });

  it('下推站点/骑手，只取数返回上游原始行', async () => {
    const cookies = makeCookies();
    const svc = new ViolationListFetchService(cookies as any);
    const fetchMock = jest
      .fn()
      .mockResolvedValueOnce(result({ total: 2, data: [] }))
      .mockResolvedValueOnce(
        result({
          total: 2,
          data: [
            { violationOrderId: 'V1', 团队ID: '9' },
            { 违规编号: 'V2', 团队ID: '9' },
          ],
        }),
      );
    (global as any).fetch = fetchMock;

    const out = await svc.queryRange(1, 2, 200, undefined, { teamIds: '9', rider: '张三' });

    expect(out.total).toBe(2);
    // 连接器只取数：出口是上游原始行，未做字典归一。
    expect(out.rows[0]['violationOrderId']).toBe('V1');
    expect(out.rows[0]['违规编号']).toBeUndefined();
    // 字典归一是调用方的事：归一后两行键同名同构。
    expect(out.rows.map((r) => normalizeViolationRow(r)['违规编号'])).toEqual(['V1', 'V2']);
    const body = JSON.parse(fetchMock.mock.calls[1][1].body);
    expect(body.params.request.teamIds).toEqual([9]);
    expect(body.params.request.knightInfo).toBe('张三');
  });

  it('命中限流时直接报出真实错误，不退避重试', async () => {
    const cookies = makeCookies();
    const svc = new ViolationListFetchService(cookies as any);
    const fetchMock = jest.fn().mockRejectedValueOnce(new Error('FREQUENT'));
    (global as any).fetch = fetchMock;

    await expect(svc.queryList(1, 2, 1, 10)).rejects.toThrow(/FREQUENT/);
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });
});
