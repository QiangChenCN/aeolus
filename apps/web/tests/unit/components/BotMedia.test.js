import { describe, it, expect } from 'vitest';
import { isRenderableImage, mediaImageUrl } from '../../../src/features/bot-console/bot-media.js';

/**
 * 入站附件的访问地址（对齐 LangBot 的 /api/v1/files/image/<key>）。
 *
 * 后端只给对象键，前端按统一路由取图；直链形态原样透传（落库失败时的降级）。
 */
describe('机器人媒体地址', () => {
  it('对象键转成媒体路由地址', () => {
    expect(mediaImageUrl('bot/media/abc.png')).toBe('/api/bot/media/image?key=bot%2Fmedia%2Fabc.png');
  });

  it('已经是直链时原样返回', () => {
    expect(mediaImageUrl('https://example.com/a.png')).toBe('https://example.com/a.png');
  });

  it('空键返回空串', () => {
    expect(mediaImageUrl('')).toBe('');
    expect(mediaImageUrl(undefined)).toBe('');
  });

  it('只把直链与本项目媒体对象判为可渲染', () => {
    expect(isRenderableImage('bot/media/abc.png')).toBe(true);
    expect(isRenderableImage('https://example.com/a.png')).toBe(true);
    expect(isRenderableImage('some-other-key')).toBe(false);
    expect(isRenderableImage('')).toBe(false);
  });
});
