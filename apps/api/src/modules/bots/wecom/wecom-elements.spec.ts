import { buildWecomElements, stripBotMention } from './wecom-elements.js';

/**
 * 企微智能机器人入站消息 → 消息组件链（对齐 LangBot 的
 * WecomBotMessageConverter.target2yiri）。
 *
 * 口径要点：Source 在最前；群聊带 At；媒体带 url + aeskey（加密下载）；
 * 引用的原文放 origin；除 Source/At 外没有可见组件时给 Unknown。
 */
describe('企微消息组件链', () => {
  const body = (extra: Record<string, unknown>) => ({
    msgid: 'm1',
    aibotid: 'bot-1',
    chattype: 'single',
    from: { userid: 'u1' },
    create_time: 1700000000,
    ...extra,
  });

  it('文本消息产出 Source + Plain', () => {
    const chain = buildWecomElements(body({ msgtype: 'text', text: { content: '查询运力' } }));
    expect(chain[0]).toEqual({ type: 'Source', id: 'm1', timestamp: 1700000000 });
    expect(chain.find((c) => c.type === 'Plain')?.text).toBe('查询运力');
  });

  it('群聊消息带 At（目标是 ai_bot_id）', () => {
    const chain = buildWecomElements(body({ msgtype: 'text', chattype: 'group', chatid: 'g1', text: { content: '你好' } }));
    expect(chain.find((c) => c.type === 'At')).toEqual({ type: 'At', target: 'bot-1', display: '' });
  });

  it('群聊里 @机器人 的文本被剥掉', () => {
    const chain = buildWecomElements(
      body({ msgtype: 'text', chattype: 'group', chatid: 'g1', text: { content: '@小助手 查询运力' } }),
      { botName: '小助手' },
    );
    expect(chain.find((c) => c.type === 'Plain')?.text).toBe('查询运力');
  });

  it('@ 的名字对不上时不剥离（不丢正文）', () => {
    const chain = buildWecomElements(
      body({ msgtype: 'text', chattype: 'group', chatid: 'g1', text: { content: '@别人 查询运力' } }),
      { botName: '小助手' },
    );
    expect(chain.find((c) => c.type === 'Plain')?.text).toBe('@别人 查询运力');
  });

  it('图片消息带 url 与 aeskey', () => {
    const chain = buildWecomElements(body({
      msgtype: 'image',
      image: { url: 'https://example.com/i', aeskey: 'k1' },
    }));
    const image = chain.find((c) => c.type === 'Image');
    expect(image?.url).toBe('https://example.com/i');
    expect(image?.aesKey).toBe('k1');
  });

  it('图文混排按顺序产出文本与图片', () => {
    const chain = buildWecomElements(body({
      msgtype: 'mixed',
      mixed: {
        msg_item: [
          { msgtype: 'text', text: { content: '看图' } },
          { msgtype: 'image', image: { url: 'https://example.com/i', aeskey: 'k' } },
        ],
      },
    }));
    const visible = chain.filter((c) => c.type !== 'Source');
    expect(visible.map((c) => c.type)).toEqual(['Plain', 'Image']);
  });

  it('文件与语音带 url 与文件名', () => {
    const chain = buildWecomElements(body({
      msgtype: 'file',
      file: { url: 'https://example.com/f', aeskey: 'k', filename: '报表.pdf' },
    }));
    const file = chain.find((c) => c.type === 'File');
    expect(file?.url).toBe('https://example.com/f');
    expect(file?.name).toBe('报表.pdf');
    expect(file?.aesKey).toBe('k');
  });

  it('视频映射成 File（对齐 LangBot）', () => {
    const chain = buildWecomElements(body({
      msgtype: 'video',
      video: { url: 'https://example.com/v', aeskey: 'k' },
    }));
    const file = chain.find((c) => c.type === 'File');
    expect(file?.url).toBe('https://example.com/v');
    expect(file?.name).toBe('video');
  });

  it('引用消息的原文放进 origin', () => {
    const chain = buildWecomElements(body({
      msgtype: 'text',
      text: { content: '这个' },
      quote: { msgtype: 'text', text: { content: '原文' } },
    }));
    const quote = chain.find((c) => c.type === 'Quote');
    expect(quote?.origin?.[0]).toEqual({ type: 'Plain', text: '原文' });
  });

  it('没有可见组件时给 Unknown（对齐 LangBot 兜底文案）', () => {
    const chain = buildWecomElements(body({ msgtype: 'whatever' }));
    expect(chain.find((c) => c.type === 'Unknown')?.text).toBe('[unsupported wecombot msgtype: whatever]');
  });

  it('剥离 @ 的规则只认词首的 @名字', () => {
    expect(stripBotMention('@小助手 查询', '小助手')).toBe('查询');
    // 与 LangBot 一致：词首（空白或开头）的 @机器人 会被剥掉。
    expect(stripBotMention('你好 @小助手', '小助手')).toBe('你好');
    expect(stripBotMention('查询', '小助手')).toBe('查询');
    expect(stripBotMention('@小助手 查询', '')).toBe('@小助手 查询');
  });
});
