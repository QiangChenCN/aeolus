import { BotMediaService, sniffImageContentType } from './bot-media.service.js';
import { IncomingMessage } from './bot.interface.js';

/**
 * 入站附件落库（对齐 LangBot 的 BotLog.images：存对象键，不存直链）。
 *
 * 覆盖三件事：图片落库后回填键与 images 列表、落库失败时降级保留直链、
 * 对象键白名单拒绝路径穿越。
 */
describe('机器人媒体落库', () => {
  const realFetch = global.fetch;
  let minio: { uploadBuffer: jest.Mock };
  let svc: BotMediaService;

  beforeEach(() => {
    minio = { uploadBuffer: jest.fn(async () => 'bot/media/abc123.png') };
    svc = new BotMediaService(minio as never);
  });

  afterEach(() => {
    global.fetch = realFetch;
    jest.restoreAllMocks();
  });

  const msg = (elements: IncomingMessage['elements']): IncomingMessage => ({
    rawText: '',
    elements,
    conversationId: 'cid',
    msgId: 'mid',
    senderNick: '',
    senderStaffId: '',
    sessionWebhook: '',
    robotCode: '',
    msgtype: 'text',
  });

  const mockFetch = (contentType = 'image/png', body = 'PNGDATA') => {
    global.fetch = jest.fn(async () => ({
      ok: true,
      status: 200,
      headers: {
        get: (k: string) => (k === 'content-length' ? String(body.length) : contentType),
      },
      arrayBuffer: async () => new TextEncoder().encode(body).buffer,
    })) as never;
  };

  it('图片落库后回填对象键并进 images', async () => {
    mockFetch();
    const m = msg([{ type: 'Image', url: 'https://example.com/a.png' }]);
    await svc.enrich(m);
    expect(minio.uploadBuffer).toHaveBeenCalledTimes(1);
    expect(m.elements?.[0].key).toBe('bot/media/abc123.png');
    expect(m.images).toEqual(['bot/media/abc123.png']);
  });

  it('文件落库回填键但不进 images', async () => {
    mockFetch('application/pdf', 'PDFDATA');
    const m = msg([{ type: 'File', url: 'https://example.com/f.pdf', name: '报表.pdf' }]);
    await svc.enrich(m);
    expect(m.elements?.[0].key).toBe('bot/media/abc123.png');
    expect(m.images).toBeUndefined();
  });

  it('落库失败时保留原始直链，不阻断消息处理', async () => {
    global.fetch = jest.fn(async () => {
      throw new Error('network down');
    }) as never;
    const m = msg([{ type: 'Image', url: 'https://example.com/a.png' }]);
    await expect(svc.enrich(m)).resolves.toBeUndefined();
    expect(m.elements?.[0].url).toBe('https://example.com/a.png');
    expect(m.elements?.[0].key).toBeUndefined();
    expect(m.images).toBeUndefined();
  });

  it('非 http(s) 地址不下载', async () => {
    mockFetch();
    const m = msg([{ type: 'Image', url: 'file:///etc/passwd' }]);
    await svc.enrich(m);
    expect(minio.uploadBuffer).not.toHaveBeenCalled();
  });

  it('没有元素链时不做任何事', async () => {
    mockFetch();
    const m = msg(undefined);
    await svc.enrich(m);
    expect(minio.uploadBuffer).not.toHaveBeenCalled();
  });

  it('加密媒体先解密再落库', async () => {
    mockFetch('application/octet-stream', 'ENCRYPTED');
    const decrypt = jest.fn(() => ({ buffer: Buffer.from([0xff, 0xd8, 0xff, 0x00, 0x01]) }));
    const m = msg([{ type: 'Image', url: 'https://example.com/a', aesKey: 'k' }]);
    await svc.enrich(m, { decrypt });
    expect(decrypt).toHaveBeenCalledTimes(1);
    const [buffer, , opts] = minio.uploadBuffer.mock.calls[0] as [Buffer, string, { contentType: string }];
    expect(buffer).toEqual(Buffer.from([0xff, 0xd8, 0xff, 0x00, 0x01]));
    // 解密后按字节头嗅探出图片类型，浏览器才不会裂图。
    expect(opts.contentType).toBe('image/jpeg');
  });

  it('解不开时降级保留直链，不阻断消息处理', async () => {
    mockFetch('application/octet-stream', 'ENCRYPTED');
    const m = msg([{ type: 'Image', url: 'https://example.com/a', aesKey: 'k' }]);
    await expect(svc.enrich(m, { decrypt: () => null })).resolves.toBeUndefined();
    expect(minio.uploadBuffer).not.toHaveBeenCalled();
    expect(m.elements?.[0].url).toBe('https://example.com/a');
    expect(m.images).toBeUndefined();
  });

  it('没有 aesKey 时不调用解密器', async () => {
    mockFetch();
    const decrypt = jest.fn(() => ({ buffer: Buffer.from('x') }));
    const m = msg([{ type: 'Image', url: 'https://example.com/a.png' }]);
    await svc.enrich(m, { decrypt });
    expect(decrypt).not.toHaveBeenCalled();
  });

  it('解密密钥用完即弃，不随组件链落库', async () => {
    mockFetch('application/octet-stream', 'ENCRYPTED');
    const m = msg([{ type: 'Image', url: 'https://example.com/a', aesKey: 'secret-key' }]);
    await svc.enrich(m, { decrypt: () => ({ buffer: Buffer.from([0xff, 0xd8, 0xff, 0x00]) }) });
    expect(m.elements?.[0].aesKey).toBeUndefined();
    expect(JSON.stringify(m.elements)).not.toContain('secret-key');
  });
});

describe('图片类型嗅探', () => {
  it('识别常见图片格式', () => {
    expect(sniffImageContentType(Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0, 0, 0, 0, 0, 0, 0, 0]))).toBe('image/jpeg');
    expect(sniffImageContentType(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0, 0, 0, 0, 0, 0, 0, 0]))).toBe('image/png');
    expect(sniffImageContentType(Buffer.from('GIF89a______', 'ascii'))).toBe('image/gif');
    expect(sniffImageContentType(Buffer.from('BM______', 'ascii'))).toBe('image/bmp');
    expect(sniffImageContentType(Buffer.from('RIFF____WEBP', 'ascii'))).toBe('image/webp');
  });

  it('不是图片返回 null', () => {
    expect(sniffImageContentType(Buffer.from('hello world!!', 'ascii'))).toBeNull();
    expect(sniffImageContentType(Buffer.alloc(0))).toBeNull();
  });
});
