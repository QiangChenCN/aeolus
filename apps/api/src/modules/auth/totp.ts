import { createHash, createHmac, randomBytes, timingSafeEqual } from 'node:crypto';

/**
 * TOTP（RFC 6238）最小实现：HMAC-SHA1 / 6 位 / 30 秒步长。
 *
 * 为什么不引第三方库：本模块只需要 30 行算法，却能省掉一个运行时依赖与一份
 * 供应链审计面；标准算法（RFC 4226/6238）用 node:crypto 即可完整实现，
 * 与主流验证器（阿里云、Google Authenticator、1Password）兼容。
 */

const BASE32_ALPHABET = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567';
export const TOTP_STEP_SECONDS = 30;
export const TOTP_DIGITS = 6;

/** 生成 base32 密钥（默认 20 字节，160 位，符合 RFC 4226 建议）。 */
export function generateTotpSecret(bytes = 20): string {
  const raw = randomBytes(bytes);
  let bits = 0;
  let value = 0;
  let out = '';
  for (const b of raw) {
    value = (value << 8) | b;
    bits += 8;
    while (bits >= 5) {
      out += BASE32_ALPHABET[(value >>> (bits - 5)) & 31];
      bits -= 5;
    }
  }
  if (bits > 0) out += BASE32_ALPHABET[(value << (5 - bits)) & 31];
  return out;
}

/** base32 解码（忽略大小写与分隔符，容忍用户粘贴时的空格/连字符）。 */
export function base32Decode(secret: string): Buffer {
  const clean = String(secret || '').toUpperCase().replace(/[\s-]/g, '');
  let bits = 0;
  let value = 0;
  const out: number[] = [];
  for (const ch of clean) {
    const idx = BASE32_ALPHABET.indexOf(ch);
    if (idx < 0) continue; // 跳过非法字符（'=' 填充等）
    value = (value << 5) | idx;
    bits += 5;
    if (bits >= 8) {
      out.push((value >>> (bits - 8)) & 0xff);
      bits -= 8;
    }
  }
  return Buffer.from(out);
}

/** 计算某个时间步的动态口令。 */
export function totpCode(
  secret: string,
  counter: number,
  digits = TOTP_DIGITS,
  step = TOTP_STEP_SECONDS,
): string {
  const key = base32Decode(secret);
  const buf = Buffer.alloc(8);
  buf.writeBigUInt64BE(BigInt(Math.max(0, Math.floor(counter))));
  const hmac = createHmac('sha1', key).update(buf).digest();
  const offset = hmac[hmac.length - 1] & 0x0f;
  const bin =
    ((hmac[offset] & 0x7f) << 24) |
    (hmac[offset + 1] << 16) |
    (hmac[offset + 2] << 8) |
    hmac[offset + 3];
  return String(bin % 10 ** digits).padStart(digits, '0');
}

/**
 * 校验动态口令。默认允许 ±1 个时间步（前后各 30 秒），容忍客户端时钟偏差；
 * window=0 则严格只接受当前步。
 */
export function verifyTotp(
  secret: string,
  code: string,
  opts: { window?: number; now?: number; step?: number; digits?: number } = {},
): boolean {
  const step = opts.step ?? TOTP_STEP_SECONDS;
  const digits = opts.digits ?? TOTP_DIGITS;
  const given = String(code || '').trim();
  if (!/^\d+$/.test(given) || given.length !== digits) return false;
  const counter = Math.floor((opts.now ?? Date.now()) / 1000 / step);
  const win = Math.max(0, opts.window ?? 1);
  for (let i = -win; i <= win; i++) {
    const expected = totpCode(secret, counter + i, digits, step);
    const a = Buffer.from(expected);
    const b = Buffer.from(given);
    if (a.length === b.length && timingSafeEqual(a, b)) return true;
  }
  return false;
}

/** 验证器 App 扫码用的 otpauth:// URI。 */
export function otpauthUri(secret: string, account: string, issuer = 'Aeolus'): string {
  const label = `${encodeURIComponent(issuer)}:${encodeURIComponent(account)}`;
  const params = new URLSearchParams({
    secret,
    issuer,
    algorithm: 'SHA1',
    digits: String(TOTP_DIGITS),
    period: String(TOTP_STEP_SECONDS),
  });
  return `otpauth://totp/${label}?${params.toString()}`;
}

/** 恢复码哈希：与密码同口径存哈希，库里不落明文。 */
export function hashRecoveryCode(code: string): string {
  return createHash('sha256').update(String(code || '').trim().toUpperCase()).digest('hex');
}

/** 生成一次性恢复码（8 位，形如 XXXX-XXXX）。 */
export function generateRecoveryCodes(count = 8): string[] {
  const out: string[] = [];
  for (let i = 0; i < count; i++) {
    let s = '';
    for (let j = 0; j < 8; j++) {
      s += BASE32_ALPHABET[randomBytes(1)[0] % 32];
      if (j === 3) s += '-';
    }
    out.push(s);
  }
  return out;
}

/** 恢复码比对（大小写不敏感，忽略空格）。 */
export function matchRecoveryCode(code: string, hashes: string[]): number {
  const h = hashRecoveryCode(code);
  return (hashes || []).findIndex((x) => x === h);
}
