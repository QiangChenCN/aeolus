import { buildDingtalkElements } from './dingtalk-elements.js';

/**
 * 钉钉入站负载 → 消息组件链（对齐 LangBot 的 MessageChain）。
 *
 * 各 msgtype 的组件形态不同，漏一种就等于该类型的消息在监控里只剩空白。
 */
describe('钉钉消息组件链还原', () => {
  it('文本消息 → Plain', () => {
    expect(buildDingtalkElements({ msgtype: 'text', text: { content: '你好' } })).toEqual([
      { type: 'Plain', text: '你好' },
    ]);
  });

  it('缺省按文本处理', () => {
    expect(buildDingtalkElements({ text: { content: 'hi' } })).toEqual([{ type: 'Plain', text: 'hi' }]);
  });

  it('图片消息 → Image（取 pictureDownloadUrl）', () => {
    expect(
      buildDingtalkElements({ msgtype: 'image', pictureDownloadUrl: 'https://x/a.png' }),
    ).toEqual([{ type: 'Image', url: 'https://x/a.png' }]);
  });

  it('相册消息 → Image（取 photoURL）', () => {
    expect(buildDingtalkElements({ msgtype: 'photo', photoURL: 'https://x/p.jpg' })).toEqual([
      { type: 'Image', url: 'https://x/p.jpg' },
    ]);
  });

  it('文件消息 → File（带文件名）', () => {
    expect(
      buildDingtalkElements({
        msgtype: 'file',
        file: { downloadUrl: 'https://x/f.pdf', fileName: '报表.pdf' },
      }),
    ).toEqual([{ type: 'File', url: 'https://x/f.pdf', name: '报表.pdf' }]);
  });

  it('语音消息 → Voice（带时长）', () => {
    expect(
      buildDingtalkElements({
        msgtype: 'audio',
        audio: { downloadUrl: 'https://x/a.amr', duration: 5 },
      }),
    ).toEqual([{ type: 'Voice', url: 'https://x/a.amr', length: 5 }]);
  });

  it('@ 消息 → At 组件 + 剩余文本', () => {
    expect(
      buildDingtalkElements({
        msgtype: 'at',
        atUsers: [{ dingtalkId: 'd1', staffId: 's1' }],
        text: { content: ' 在吗' },
      }),
    ).toEqual([
      { type: 'At', target: 'd1', display: '' },
      { type: 'Plain', text: '在吗' },
    ]);
  });

  it('富文本消息 → Plain', () => {
    expect(
      buildDingtalkElements({ msgtype: 'richText', richText: { text: '富文本内容' } }),
    ).toEqual([{ type: 'Plain', text: '富文本内容' }]);
  });

  it('没有可还原内容时返回空链', () => {
    expect(buildDingtalkElements({ msgtype: 'image' })).toEqual([]);
    expect(buildDingtalkElements({ msgtype: 'text', text: { content: '' } })).toEqual([]);
  });
});
