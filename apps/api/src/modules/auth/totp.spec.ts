import {
  base32Decode,
  generateRecoveryCodes,
  generateTotpSecret,
  hashRecoveryCode,
  matchRecoveryCode,
  otpauthUri,
  totpCode,
  verifyTotp,
} from './totp.js';

/**
 * TOTP 实现校验。
 *
 * 用 RFC 6238 附录 B 的官方测试向量（HMAC-SHA1，密钥 = ASCII "12345678901234567890"）
 * 验证算法本身正确 —— 自研实现最容易错在动态截断与 base32 解码这两处，
 * 用官方向量可以一次性排除。
 */
describe('TOTP（RFC 6238）', () => {
  // "12345678901234567890" 的 base32 编码
  const SECRET = 'GEZDGNBVGY3TQOJQGEZDGNBVGY3TQOJQ';

  it('base32 解码与标准编码一致', () => {
    expect(base32Decode(SECRET).toString('utf8')).toBe('12345678901234567890');
  });

  it('RFC 6238 附录 B：SHA1 官方测试向量', () => {
    const vectors: Array<[number, string]> = [
      [59, '94287082'],
      [1111111109, '07081804'],
      [1111111111, '14050471'],
      [1234567890, '89005924'],
      [2000000000, '69279037'],
      [20000000000, '65353130'],
    ];
    for (const [sec, expected] of vectors) {
      const counter = Math.floor(sec / 30);
      expect(totpCode(SECRET, counter, 8)).toBe(expected);
    }
  });

  it('verifyTotp 接受当前时间步，并容忍前后各一个时间步', () => {
    const now = 1_700_000_000_000;
    const counter = Math.floor(now / 1000 / 30);
    const current = totpCode(SECRET, counter);
    const prev = totpCode(SECRET, counter - 1);
    const next = totpCode(SECRET, counter + 1);
    expect(verifyTotp(SECRET, current, { now })).toBe(true);
    expect(verifyTotp(SECRET, prev, { now })).toBe(true);
    expect(verifyTotp(SECRET, next, { now })).toBe(true);
  });

  it('verifyTotp 拒绝过期的口令（窗口外）与错误长度', () => {
    const now = 1_700_000_000_000;
    const old = totpCode(SECRET, Math.floor(now / 1000 / 30) - 5);
    expect(verifyTotp(SECRET, old, { now })).toBe(false);
    expect(verifyTotp(SECRET, '123', { now })).toBe(false);
    expect(verifyTotp(SECRET, '', { now })).toBe(false);
    expect(verifyTotp(SECRET, 'abcdef', { now })).toBe(false);
  });

  it('window=0 时只接受当前时间步', () => {
    const now = 1_700_000_000_000;
    const counter = Math.floor(now / 1000 / 30);
    expect(verifyTotp(SECRET, totpCode(SECRET, counter), { now, window: 0 })).toBe(true);
    expect(verifyTotp(SECRET, totpCode(SECRET, counter - 1), { now, window: 0 })).toBe(false);
  });

  it('生成的密钥长度与字符集合法，且每次都不同', () => {
    const a = generateTotpSecret();
    const b = generateTotpSecret();
    expect(a).not.toBe(b);
    expect(a).toMatch(/^[A-Z2-7]{32}$/);
    expect(verifyTotp(a, totpCode(a, Math.floor(Date.now() / 1000 / 30)))).toBe(true);
  });

  it('otpauth URI 含密钥、发行方与算法参数', () => {
    const uri = otpauthUri(SECRET, 'admin', 'Aeolus');
    expect(uri.startsWith('otpauth://totp/Aeolus:admin')).toBe(true);
    expect(uri).toContain(`secret=${SECRET}`);
    expect(uri).toContain('issuer=Aeolus');
    expect(uri).toContain('algorithm=SHA1');
    expect(uri).toContain('digits=6');
  });

  it('恢复码：格式、唯一性、哈希匹配与一次性定位', () => {
    const codes = generateRecoveryCodes(8);
    expect(codes).toHaveLength(8);
    expect(new Set(codes).size).toBe(8);
    for (const c of codes) expect(c).toMatch(/^[A-Z2-7]{4}-[A-Z2-7]{4}$/);
    const hashes = codes.map(hashRecoveryCode);
    expect(matchRecoveryCode(codes[2], hashes)).toBe(2);
    expect(matchRecoveryCode('ZZZZ-ZZZZ', hashes)).toBe(-1);
    // 大小写不敏感
    expect(matchRecoveryCode(codes[1].toLowerCase(), hashes)).toBe(1);
  });
});
