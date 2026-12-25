import { guessContentType, normalizeObjectKey } from '../media/minio.service.js';

/**
 * 媒体对象键的白名单与 MIME 推断。
 *
 * 读取路由按 key 取对象，key 若不做白名单会被构造成任意对象读取，
 * 故此处覆盖路径穿越、绝对路径与非法字符。
 */
describe('媒体对象键', () => {
  it('接受 业务前缀/名字.扩展', () => {
    expect(normalizeObjectKey('bot/media/abc123.png')).toBe('bot/media/abc123.png');
  });

  it('拒绝路径穿越', () => {
    expect(normalizeObjectKey('../../etc/passwd')).toBeNull();
    expect(normalizeObjectKey('bot/../../secret.png')).toBeNull();
  });

  it('拒绝绝对路径与反斜杠', () => {
    expect(normalizeObjectKey('/etc/passwd')).toBeNull();
    expect(normalizeObjectKey('bot\\media\\a.png')).toBeNull();
  });

  it('拒绝空段与无扩展名', () => {
    expect(normalizeObjectKey('bot//a.png')).toBeNull();
    expect(normalizeObjectKey('bot/media/a')).toBeNull();
  });

  it('拒绝空键与超长键', () => {
    expect(normalizeObjectKey('')).toBeNull();
    expect(normalizeObjectKey('a'.repeat(600))).toBeNull();
  });
});

describe('媒体 MIME 推断', () => {
  it('按扩展名给出图片类型', () => {
    expect(guessContentType('bot/media/a.png')).toBe('image/png');
    expect(guessContentType('bot/media/a.jpeg')).toBe('image/jpeg');
    expect(guessContentType('bot/media/a.webp')).toBe('image/webp');
  });

  it('未知扩展名退回二进制流', () => {
    expect(guessContentType('bot/media/a.bin')).toBe('application/octet-stream');
  });
});
