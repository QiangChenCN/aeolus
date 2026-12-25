import { elementOfItem, parseInbound } from './weixin-messages.js';
import { ITEM_TYPE } from './weixin-client.js';

/**
 * 微信入站消息 → 统一消息模型（对齐 LangBot 的 OpenClawWeixinEventConverter）。
 *
 * 关键口径：只处理用户消息；一条消息可能同时含文本与图片。
 */
describe('微信入站消息解析', () => {
  it('文本消息 → Plain', () => {
    const out = parseInbound({
      message_type: 1,
      from_user_id: 'u1',
      message_id: 42,
      item_list: [{ type: ITEM_TYPE.TEXT, text_item: { text: '查询运力' } }],
    });
    expect(out?.rawText).toBe('查询运力');
    expect(out?.elements).toEqual([{ type: 'Plain', text: '查询运力' }]);
    expect(out?.senderId).toBe('u1');
    expect(out?.msgId).toBe('42');
    expect(out?.conversationType).toBe('1');
    expect(out?.conversationId).toBe('u1');
  });

  it('图片消息 → Image', () => {
    const out = parseInbound({
      message_type: 1,
      from_user_id: 'u1',
      item_list: [{ type: ITEM_TYPE.IMAGE, image_item: { url: 'https://x/a.jpg' } }],
    });
    expect(out?.elements).toEqual([{ type: 'Image', url: 'https://x/a.jpg' }]);
    expect(out?.rawText).toBe('');
  });

  it('语音消息带时长', () => {
    const el = elementOfItem({
      type: ITEM_TYPE.VOICE,
      voice_item: { playtime: 7, text: '语音转文字' },
    });
    expect(el?.type).toBe('Voice');
    expect(el?.length).toBe(7);
    expect(el?.text).toBe('语音转文字');
  });

  it('文件消息带文件名', () => {
    const el = elementOfItem({ type: ITEM_TYPE.FILE, file_item: { file_name: '报表.pdf' } });
    expect(el).toEqual({ type: 'File', name: '报表.pdf' });
  });

  it('群聊按 group_id 归会话', () => {
    const out = parseInbound({
      message_type: 1,
      from_user_id: 'u1',
      group_id: 'g1',
      item_list: [{ type: ITEM_TYPE.TEXT, text_item: { text: 'hi' } }],
    });
    expect(out?.conversationType).toBe('2');
    expect(out?.conversationId).toBe('g1');
  });

  it('机器人自己发的消息被忽略（避免自问自答）', () => {
    expect(
      parseInbound({
        message_type: 2,
        from_user_id: 'bot',
        item_list: [{ type: ITEM_TYPE.TEXT, text_item: { text: 'hi' } }],
      }),
    ).toBeNull();
  });

  it('没有可还原内容的消息返回 null', () => {
    expect(parseInbound({ message_type: 1, from_user_id: 'u1', item_list: [] })).toBeNull();
    expect(parseInbound({ message_type: 1, from_user_id: 'u1' })).toBeNull();
  });

  it('context_token 原样带回（回复时微信侧要求）', () => {
    const out = parseInbound({
      message_type: 1,
      from_user_id: 'u1',
      context_token: 'ct-1',
      item_list: [{ type: ITEM_TYPE.TEXT, text_item: { text: 'hi' } }],
    });
    expect(out?.contextToken).toBe('ct-1');
  });

  it('文本与图片混合时按顺序还原', () => {
    const out = parseInbound({
      message_type: 1,
      from_user_id: 'u1',
      item_list: [
        { type: ITEM_TYPE.TEXT, text_item: { text: '看这个' } },
        { type: ITEM_TYPE.IMAGE, image_item: { url: 'https://x/a.jpg' } },
      ],
    });
    expect(out?.elements.map((e) => e.type)).toEqual(['Plain', 'Image']);
    expect(out?.rawText).toBe('看这个');
  });
});
