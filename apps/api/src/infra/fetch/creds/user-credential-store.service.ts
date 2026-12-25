import { Injectable, Logger, OnModuleInit } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { PgService } from '../../../modules/pg/pg.service.js';
import { CredentialVaultService } from './credential-vault.service.js';

/**
 * 按用户委托凭据的预备抽象。
 *
 * 默认 FETCH_IDENTITY_MODE=service，不参与登录链路；只有未来确认上游支持
 * 多账号并发且配额按账号算时，才把取数身份切到这里的用户凭据。
 */
const PG_DDL = `
CREATE TABLE IF NOT EXISTS fetch_user_credentials (
  user_id TEXT PRIMARY KEY,
  account_enc TEXT NOT NULL,
  password_enc TEXT NOT NULL,
  updated_at BIGINT NOT NULL
);
`;

@Injectable()
export class UserCredentialStoreService implements OnModuleInit {
  private readonly logger = new Logger(UserCredentialStoreService.name);
  private readonly mode: string;

  constructor(
    private readonly pg: PgService,
    private readonly vault: CredentialVaultService,
    config: ConfigService,
  ) {
    this.mode = String(config.get('FETCH_IDENTITY_MODE') || 'service').toLowerCase();
    if (this.mode === 'user') {
      this.logger.warn('FETCH_IDENTITY_MODE=user：按用户凭据模式已启用（需上游确认支持多账号）');
    }
  }

  get enabled(): boolean {
    return this.mode === 'user' && this.pg.isEnabled;
  }

  async onModuleInit(): Promise<void> {
    if (!this.pg.isEnabled) return;
    await this.pg.query(PG_DDL);
  }

  async save(userId: string, account: string, password: string): Promise<void> {
    if (!this.pg.isEnabled) return;
    await this.pg.query(
      `INSERT INTO fetch_user_credentials(user_id, account_enc, password_enc, updated_at)
       VALUES($1,$2,$3,$4)
       ON CONFLICT (user_id) DO UPDATE SET
         account_enc=EXCLUDED.account_enc,
         password_enc=EXCLUDED.password_enc,
         updated_at=EXCLUDED.updated_at`,
      [userId, this.vault.encrypt(account), this.vault.encrypt(password), Date.now()],
    );
  }

  async read(userId: string): Promise<{ account: string; password: string } | null> {
    if (!this.pg.isEnabled) return null;
    const row = await this.pg.queryOne<{ account_enc: string; password_enc: string }>(
      `SELECT account_enc, password_enc FROM fetch_user_credentials WHERE user_id=$1`,
      [userId],
    );
    if (!row) return null;
    return {
      account: this.vault.decrypt(row.account_enc),
      password: this.vault.decrypt(row.password_enc),
    };
  }

  async masked(userId: string): Promise<{ hasAccount: boolean; hasPassword: boolean } | null> {
    const creds = await this.read(userId);
    return creds ? { hasAccount: !!creds.account, hasPassword: !!creds.password } : null;
  }
}
