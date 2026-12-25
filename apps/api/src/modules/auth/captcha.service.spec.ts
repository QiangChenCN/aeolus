import { CaptchaService } from './captcha.service.js';

describe('CaptchaService', () => {
  it('发放的验证码带 id 与 SVG，答案为 4 位数字', () => {
    const c = new CaptchaService();
    const r = c.issue('1.2.3.4');
    expect(r.id).toMatch(/^[0-9a-f]{24}$/);
    expect(r.svg.startsWith('<svg')).toBe(true);
    // SVG 里应包含 4 个数字文本节点
    expect((r.svg.match(/<text/g) || []).length).toBe(4);
    expect(r.expiresAt).toBeGreaterThan(Date.now());
  });

  it('正确答案通过校验', () => {
    const c = new CaptchaService();
    const r = c.issue('1.2.3.4');
    const answer = (r.svg.match(/>([0-9])<\/text>/g) || [])
      .map((s) => s.replace(/[><]/g, '').replace('/text', ''))
      .join('');
    expect(answer).toHaveLength(4);
    expect(c.verify(r.id, answer, '1.2.3.4')).toBe(true);
  });

  it('一次性：校验通过后同一 id 不能复用', () => {
    const c = new CaptchaService();
    const r = c.issue('1.2.3.4');
    const answer = (r.svg.match(/>([0-9])<\/text>/g) || [])
      .map((s) => s.replace(/[><]/g, '').replace('/text', ''))
      .join('');
    expect(c.verify(r.id, answer, '1.2.3.4')).toBe(true);
    expect(c.verify(r.id, answer, '1.2.3.4')).toBe(false);
  });

  it('错误答案失败，且同样被消费（防止反复试答案）', () => {
    const c = new CaptchaService();
    const r = c.issue('1.2.3.4');
    expect(c.verify(r.id, '0000', '1.2.3.4')).toBe(false);
    // 已消费：即便这次填对正确码也不再生效
    const answer = (r.svg.match(/>([0-9])<\/text>/g) || [])
      .map((s) => s.replace(/[><]/g, '').replace('/text', ''))
      .join('');
    expect(c.verify(r.id, answer, '1.2.3.4')).toBe(false);
  });

  it('未知 id 校验失败', () => {
    const c = new CaptchaService();
    expect(c.verify('nope', '1234', '1.2.3.4')).toBe(false);
  });

  it('过期后校验失败', () => {
    const c = new CaptchaService();
    const r = c.issue('1.2.3.4');
    const answer = (r.svg.match(/>([0-9])<\/text>/g) || [])
      .map((s) => s.replace(/[><]/g, '').replace('/text', ''))
      .join('');
    jest.spyOn(Date, 'now').mockReturnValue(Date.now() + 10 * 60_000);
    expect(c.verify(r.id, answer, '1.2.3.4')).toBe(false);
    jest.restoreAllMocks();
  });
});
