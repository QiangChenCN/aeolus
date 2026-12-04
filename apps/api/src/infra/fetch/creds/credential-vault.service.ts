import { Injectable, Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { createCipheriv, createDecipheriv, createHash, randomBytes } from 'crypto';

/**
 * 凭据加密信封（AES-256-GCM）。
 *
 * 设计：未配置 CREDENTIAL_ENCRYPTION_KEY 时原样透传明文，兼容既有部署；
 * 配置后所有新写入的凭据加密落盘，读取时通过 `enc:v1:` 前缀自动识别。
 */
@Injectable()
export class CredentialVaultService {
  private readonly logger = new Logger(CredentialVaultService.name);
  private readonly key: Buffer | null;
  private readonly prefix = 'enc:v1:';

  constructor(config: ConfigService) {
    const raw = String(config.get('CREDENTIAL_ENCRYPTION_KEY') || '').trim();
    this.key = raw ? createHash('sha256').update(raw).digest() : null;
    if (this.key) this.logger.log('凭据加密已启用（CREDENTIAL_ENCRYPTION_KEY）');
    else this.logger.warn('CREDENTIAL_ENCRYPTION_KEY 未配置：凭据仍以明文落盘（兼容模式）');
  }

  get enabled(): boolean {
    return !!this.key;
  }

  encrypt(plain: string): string {
    if (!this.key || !plain) return plain;
    const iv = randomBytes(12);
    const cipher = createCipheriv('aes-256-gcm', this.key, iv);
    const body = Buffer.concat([cipher.update(plain, 'utf-8'), cipher.final()]);
    const tag = cipher.getAuthTag();
    return this.prefix + Buffer.concat([iv, tag, body]).toString('base64');
  }

  decrypt(value: string): string {
    if (!this.key || !value.startsWith(this.prefix)) return value;
    const raw = Buffer.from(value.slice(this.prefix.length), 'base64');
    const iv = raw.subarray(0, 12);
    const tag = raw.subarray(12, 28);
    const body = raw.subarray(28);
    const decipher = createDecipheriv('aes-256-gcm', this.key, iv);
    decipher.setAuthTag(tag);
    return Buffer.concat([decipher.update(body), decipher.final()]).toString('utf-8');
  }
}
