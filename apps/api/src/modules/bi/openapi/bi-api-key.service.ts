import { Injectable } from '@nestjs/common';
import { createHash, randomBytes, randomUUID } from 'node:crypto';
import type { BiApiKey, BiApiKeyScope } from '@aeolus/shared';
import { BizError } from '../../../common/biz.error.js';
import { AuthService } from '../../auth/auth.service.js';
import { PgService } from '../../pg/pg.service.js';
import { BiAuditService } from '../governance/bi-audit.service.js';

const SCOPES = new Set(['view', 'edit', 'admin']);
const ROLE_OF: Record<BiApiKeyScope, string> = { view: 'viewer', edit: 'operator', admin: 'admin' };
const RATE_LIMIT_PER_MIN = 120;
const hits = new Map<string, { minute: number; count: number }>();

interface KeyRow {
  id: string;
  name: string;
  prefix: string;
  key_hash: string;
  scopes: string | string[];
  owner: string;
  expires_at: string | null;
  last_used_at: string | null;
  use_count: number;
  revoked: boolean;
  created_at: string;
}

const KEY_COLUMNS = `id, name, prefix, key_hash, scopes, owner, expires_at,
  last_used_at, use_count, revoked, created_at::text`;

/** BI 开放平台 API Key：只存哈希，注册为 RBAC 受限会话，并按 key 限流。 */
@Injectable()
export class BiApiKeyService {
  constructor(
    private readonly pg: PgService,
    private readonly auth: AuthService,
    private readonly audit: BiAuditService,
  ) {}

  async list(): Promise<Record<string, unknown>[]> {
    const rows = await this.pg.query<KeyRow>(`SELECT ${KEY_COLUMNS} FROM bi_api_key ORDER BY created_at DESC`);
    return rows.map((r) => this.mapRow(r));
  }

  async create(input: Record<string, any>, actor: string): Promise<Record<string, unknown>> {
    const name = String(input?.name || '').trim() || '未命名 API Key';
    const scopes = (Array.isArray(input?.scopes) ? input.scopes : ['view'])
      .map((s: unknown) => String(s))
      .filter((s) => SCOPES.has(s));
    if (!scopes.length) throw new BizError('请至少选择一个 scope（view/edit/admin）');
    const id = String(input?.id || '').trim() || randomUUID();
    if (await this.pg.queryOne('SELECT 1 FROM bi_api_key WHERE id = $1', [id])) throw new BizError('API Key ID 已存在');

    const token = `bi_${randomBytes(24).toString('hex')}`;
    const hash = createHash('sha256').update(token).digest('hex');
    const days = Math.min(90, Math.max(1, Math.floor(Number(input?.expiresInDays) || 30)));
    const role = ROLE_OF[scopes.includes('admin') ? 'admin' : scopes.includes('edit') ? 'edit' : 'view'];
    await this.pg.query(
      `INSERT INTO bi_api_key (id, name, prefix, key_hash, scopes, owner, expires_at)
       VALUES ($1,$2,$3,$4,$5::jsonb,$6,now() + ($7::int || ' days')::interval)`,
      [id, name, token.slice(0, 12), hash, JSON.stringify(scopes), actor, days],
    );
    this.auth.issueApiKeySession(token, actor, role, days * 86400);
    await this.audit.record({
      username: actor, action: 'apikey.create', objectType: 'apikey', objectId: id,
      detail: { name, scopes, role, expiresInDays: days },
    });
    return { ...(await this.get(id)), token };
  }

  async get(id: string): Promise<Record<string, unknown>> {
    const row = await this.pg.queryOne<KeyRow>(`SELECT ${KEY_COLUMNS} FROM bi_api_key WHERE id = $1`, [id]);
    if (!row) throw new BizError('API Key 不存在');
    return this.mapRow(row);
  }

  async revoke(id: string, actor: string): Promise<{ ok: true }> {
    const row = await this.pg.queryOne<KeyRow>('SELECT key_hash FROM bi_api_key WHERE id = $1', [id]);
    if (!row) throw new BizError('API Key 不存在');
    await this.pg.query('UPDATE bi_api_key SET revoked=true WHERE id=$1', [id]);
    this.auth.revokeSessionByFingerprint(row.key_hash);
    await this.audit.record({ username: actor, action: 'apikey.revoke', objectType: 'apikey', objectId: id });
    return { ok: true };
  }

  /** 由开放 API guard 调用：校验哈希、过期、撤销与每分钟限流。 */
  async verify(token: string): Promise<{ id: string; owner: string; scopes: BiApiKeyScope[]; role: string } | null> {
    const key = String(token || '');
    if (!key.startsWith('bi_')) return null;
    const hash = createHash('sha256').update(key).digest('hex');
    const row = await this.pg.queryOne<KeyRow>(
      `SELECT ${KEY_COLUMNS} FROM bi_api_key
        WHERE key_hash=$1 AND revoked=false AND (expires_at IS NULL OR expires_at > now())`,
      [hash],
    );
    if (!row) return null;
    const scopes = (Array.isArray(row.scopes) ? row.scopes : JSON.parse(String(row.scopes || '[]'))) as BiApiKeyScope[];
    const nowMinute = Math.floor(Date.now() / 60000);
    const state = hits.get(row.id);
    if (state && state.minute === nowMinute) {
      if (state.count >= RATE_LIMIT_PER_MIN) return null;
      state.count += 1;
    } else {
      hits.set(row.id, { minute: nowMinute, count: 1 });
    }
    await this.pg.query(
      'UPDATE bi_api_key SET last_used_at=now(), use_count=use_count+1 WHERE id=$1',
      [row.id],
    );
    return {
      id: row.id,
      owner: row.owner,
      scopes,
      role: scopes.includes('admin') ? 'admin' : scopes.includes('edit') ? 'operator' : 'viewer',
    };
  }

  private mapRow(row: KeyRow): Record<string, unknown> {
    let scopes: string[] = [];
    try {
      scopes = Array.isArray(row.scopes) ? row.scopes : JSON.parse(String(row.scopes || '[]'));
    } catch {
      scopes = [];
    }
    return {
      id: row.id,
      name: row.name,
      prefix: row.prefix,
      scopes,
      owner: row.owner,
      expiresAt: row.expires_at,
      lastUsedAt: row.last_used_at,
      useCount: row.use_count,
      revoked: !!row.revoked,
      createdAt: row.created_at,
    };
  }
}
