import { CHANNEL_VERSION, ITEM_TYPE, WeixinClient, chunkText } from './weixin-client.js';

/**
 * 微信协议客户端（对齐 LangBot libs/openclaw_weixin_api/client.py）。
 *
 * 覆盖请求体形状、鉴权头、长文本分片与超时降级。
 */
describe('微信协议客户端', () => {
  const realFetch = global.fetch;
  afterEach(() => {
    global.fetch = realFetch;
    jest.restoreAllMocks();
  });

  const mockFetch = (body: unknown, status = 200) => {
    const calls: Array<{ url: string; init: RequestInit }> = [];
    global.fetch = jest.fn(async (url: string, init: RequestInit) => {
      calls.push({ url: String(url), init });
      return {
        ok: status >= 200 && status < 300,
        status,
        text: async () => JSON.stringify(body),
      };
    }) as never;
    return calls;
  };

  it('长文本按 2000 字分片', () => {
    const long = 'a'.repeat(4500);
    const chunks = chunkText(long);
    expect(chunks).toHaveLength(3);
    expect(chunks[0]).toHaveLength(2000);
    expect(chunks[2]).toHaveLength(500);
  });

  it('短文本不分片', () => {
    expect(chunkText('短')).toEqual(['短']);
    expect(chunkText('')).toEqual([]);
  });

  it('getUpdates 带游标与 base_info', async () => {
    const calls = mockFetch({ ret: 0, get_updates_buf: 'buf-2', msgs: [] });
    const client = new WeixinClient('https://ilinkai.weixin.qq.com', 'tok');
    const resp = await client.getUpdates('buf-1');
    expect(resp.get_updates_buf).toBe('buf-2');
    expect(calls[0].url).toBe('https://ilinkai.weixin.qq.com/ilink/bot/getupdates');
    const body = JSON.parse(String(calls[0].init.body));
    expect(body.get_updates_buf).toBe('buf-1');
    expect(body.base_info).toEqual({ channel_version: CHANNEL_VERSION });
  });

  it('请求头带 Bearer 令牌与 AuthorizationType', async () => {
    const calls = mockFetch({ ret: 0, msgs: [] });
    const client = new WeixinClient('https://ilinkai.weixin.qq.com', 'tok');
    await client.getUpdates('');
    const headers = calls[0].init.headers as Record<string, string>;
    expect(headers.Authorization).toBe('Bearer tok');
    expect(headers.AuthorizationType).toBe('ilink_bot_token');
    expect(headers['X-WECHAT-UIN']).toBeTruthy();
  });

  it('sendMessage 带机器人消息类型与 context_token', async () => {
    const calls = mockFetch({ ret: 0 });
    const client = new WeixinClient('https://ilinkai.weixin.qq.com', 'tok');
    await client.sendMessage(
      'u1',
      [{ type: ITEM_TYPE.TEXT, text_item: { text: '回复' } }],
      'ct-1',
    );
    const body = JSON.parse(String(calls[0].init.body));
    expect(body.msg.to_user_id).toBe('u1');
    expect(body.msg.message_type).toBe(2);
    expect(body.msg.message_state).toBe(2);
    expect(body.msg.context_token).toBe('ct-1');
    expect(body.msg.item_list[0].text_item.text).toBe('回复');
  });

  it('长轮询超时按「无新消息」处理，不抛错', async () => {
    global.fetch = jest.fn(async () => {
      throw new Error('The operation was aborted due to timeout');
    }) as never;
    const client = new WeixinClient('https://ilinkai.weixin.qq.com', 'tok');
    const resp = await client.getUpdates('buf-1');
    expect(resp.msgs).toEqual([]);
    expect(resp.get_updates_buf).toBe('buf-1');
  });

  it('HTTP 错误抛出，附带状态码', async () => {
    mockFetch({ ret: -1 }, 500);
    const client = new WeixinClient('https://ilinkai.weixin.qq.com', 'tok');
    await expect(client.getUpdates('')).rejects.toThrow(/500/);
  });
});
