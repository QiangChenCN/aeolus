import { Injectable } from '@nestjs/common';
import { randomUUID } from 'node:crypto';
import type {
  BiCatalogEntry, BiComment, BiLineageEdge, BiReview, BiReviewStatus, BiVerificationStatus,
} from '@aeolus/shared';
import { BizError } from '../../../common/biz.error.js';
import { PgService } from '../../pg/pg.service.js';
import { BiAuditService } from './bi-audit.service.js';

const STATUSES: BiReviewStatus[] = ['pending', 'approved', 'rejected'];
const VERIFY_STATUSES: BiVerificationStatus[] = ['unverified', 'verified', 'rejected'];

/** Phase 6 治理：审计检索、使用分析、血缘、指标目录、验证标记、审核与评论。 */
@Injectable()
export class BiGovernanceService {
  constructor(
    private readonly pg: PgService,
    private readonly audit: BiAuditService,
  ) {}

  async listAudit(filters: Record<string, string | undefined> = {}): Promise<unknown[]> {
    const clauses: string[] = [];
    const params: unknown[] = [];
    const add = (sql: string, value: unknown): void => {
      params.push(value);
      clauses.push(sql.replace('?', `$${params.length}`));
    };
    if (filters.username) add('username = ?', filters.username);
    if (filters.action) add('action ILIKE ?', `%${filters.action}%`);
    if (filters.objectType) add('object_type = ?', filters.objectType);
    if (filters.objectId) add('object_id = ?', filters.objectId);
    if (filters.from) add('created_at >= ?::timestamptz', filters.from);
    if (filters.to) add('created_at <= ?::timestamptz', filters.to);
    const limit = Math.min(Math.max(Number(filters.limit) || 200, 1), 500);
    params.push(limit);
    return this.pg.query(
      `SELECT id, username, action, object_type, object_id, detail, created_at::text
         FROM bi_audit ${clauses.length ? `WHERE ${clauses.join(' AND ')}` : ''}
        ORDER BY id DESC LIMIT $${params.length}`,
      params,
    );
  }

  async usageAnalytics(): Promise<Record<string, unknown>> {
    const [byDay, byAction, byUser] = await Promise.all([
      this.pg.query(`SELECT to_char(created_at,'YYYY-MM-DD') AS day, count(*)::int AS count
                       FROM bi_audit GROUP BY 1 ORDER BY 1 DESC LIMIT 30`),
      this.pg.query(`SELECT action, count(*)::int AS count FROM bi_audit GROUP BY 1 ORDER BY 2 DESC LIMIT 30`),
      this.pg.query(`SELECT username, count(*)::int AS count FROM bi_audit GROUP BY 1 ORDER BY 2 DESC LIMIT 20`),
    ]);
    return { byDay, byAction, byUser };
  }

  async listLineage(): Promise<BiLineageEdge[]> {
    const rows = await this.pg.query<any>(
      `SELECT id, from_type, from_id, to_type, to_id FROM bi_lineage ORDER BY id`,
    );
    return rows.map((r) => ({
      id: r.id, fromType: r.from_type, fromId: r.from_id, toType: r.to_type, toId: r.to_id,
    }));
  }

  async addLineage(input: Record<string, any>, actor: string): Promise<BiLineageEdge> {
    const fromType = String(input?.fromType || '').trim();
    const fromId = String(input?.fromId || '').trim();
    const toType = String(input?.toType || '').trim();
    const toId = String(input?.toId || '').trim();
    if (!fromType || !fromId || !toType || !toId) throw new BizError('血缘边四个字段都不能为空');
    await this.pg.query(
      `INSERT INTO bi_lineage (from_type, from_id, to_type, to_id) VALUES ($1,$2,$3,$4)
       ON CONFLICT (from_type, from_id, to_type, to_id) DO NOTHING`,
      [fromType, fromId, toType, toId],
    );
    await this.audit.record({
      username: actor, action: 'lineage.add', objectType: toType, objectId: toId,
      detail: { fromType, fromId },
    });
    const row = await this.pg.queryOne<any>(
      `SELECT id, from_type, from_id, to_type, to_id FROM bi_lineage
        WHERE from_type=$1 AND from_id=$2 AND to_type=$3 AND to_id=$4`,
      [fromType, fromId, toType, toId],
    );
    return {
      id: Number(row?.id || 0),
      fromType: fromType, fromId, toType, toId,
    };
  }

  async removeLineage(id: number, actor: string): Promise<{ ok: true }> {
    await this.pg.query('DELETE FROM bi_lineage WHERE id = $1', [id]);
    await this.audit.record({ username: actor, action: 'lineage.remove', objectType: 'lineage', objectId: String(id) });
    return { ok: true };
  }

  async catalog(): Promise<BiCatalogEntry[]> {
    const [datasets, fields, verifications] = await Promise.all([
      this.pg.query<{ id: string; name: string; source_ref: string; owner: string }>(
        `SELECT id, name, source_ref, owner FROM bi_dataset ORDER BY name`,
      ),
      this.pg.query<{
        dataset_id: string; name: string; label: string; kind: string; data_type: string;
        agg: string | null; sensitive: boolean;
      }>(`SELECT dataset_id, name, label, kind, data_type, agg, sensitive FROM bi_field ORDER BY dataset_id, name`),
      this.pg.query<{ object_id: string; status: BiVerificationStatus }>(
        `SELECT object_id, status FROM bi_verification WHERE object_type='dataset'`,
      ),
    ]);
    const verified = new Map(verifications.map((v) => [v.object_id, v.status]));
    return datasets.map((d) => ({
      id: d.id,
      name: d.name,
      sourceRef: d.source_ref,
      owner: d.owner,
      verified: verified.get(d.id) || 'unverified',
      fields: fields
        .filter((f) => f.dataset_id === d.id)
        .map((f) => ({
          name: f.name, label: f.label, kind: f.kind, dataType: f.data_type,
          sensitive: !!f.sensitive, agg: f.agg,
        })),
    }));
  }

  async listVerifications(): Promise<unknown[]> {
    return this.pg.query(
      `SELECT object_type, object_id, status, note, verified_by, verified_at::text
         FROM bi_verification ORDER BY object_type, object_id`,
    );
  }

  async setVerification(
    objectType: string,
    objectId: string,
    status: BiVerificationStatus,
    note: string | null,
    actor: string,
  ): Promise<unknown> {
    if (!VERIFY_STATUSES.includes(status)) throw new BizError('验证状态无效');
    await this.pg.query(
      `INSERT INTO bi_verification (object_type, object_id, status, note, verified_by, verified_at)
       VALUES ($1,$2,$3,$4,$5,now())
       ON CONFLICT (object_type, object_id) DO UPDATE SET status=excluded.status,
         note=excluded.note, verified_by=excluded.verified_by, verified_at=excluded.verified_at`,
      [objectType, objectId, status, note, actor],
    );
    await this.audit.record({
      username: actor, action: 'verification.set', objectType, objectId, detail: { status },
    });
    return this.pg.queryOne(
      `SELECT object_type, object_id, status, note, verified_by, verified_at::text
         FROM bi_verification WHERE object_type=$1 AND object_id=$2`,
      [objectType, objectId],
    );
  }

  async listReviews(objectType?: string, objectId?: string): Promise<BiReview[]> {
    const rows = await this.pg.query<any>(
      `SELECT id, object_type, object_id, version, status, requester, reviewer, note,
              created_at::text, decided_at::text
         FROM bi_review
        WHERE ($1::text IS NULL OR object_type=$1) AND ($2::text IS NULL OR object_id=$2)
        ORDER BY created_at DESC LIMIT 200`,
      [objectType ?? null, objectId ?? null],
    );
    return rows.map((r) => ({
      id: r.id, objectType: r.object_type, objectId: r.object_id, version: r.version,
      status: r.status, requester: r.requester, reviewer: r.reviewer, note: r.note,
      createdAt: r.created_at, decidedAt: r.decided_at,
    }));
  }

  async createReview(input: Record<string, any>, actor: string): Promise<BiReview> {
    const objectType = String(input?.objectType || '').trim();
    const objectId = String(input?.objectId || '').trim();
    if (!objectType || !objectId) throw new BizError('请填写审核对象');
    const id = randomUUID();
    await this.pg.query(
      `INSERT INTO bi_review (id, object_type, object_id, version, status, requester, note)
       VALUES ($1,$2,$3,$4,'pending',$5,$6)`,
      [id, objectType, objectId, Math.max(1, Number(input?.version) || 1), actor, String(input?.note || '').slice(0, 2000)],
    );
    await this.audit.record({
      username: actor, action: 'review.request', objectType, objectId, detail: { version: input?.version || 1 },
    });
    return (await this.listReviews(objectType, objectId)).find((r) => r.id === id)!;
  }

  async decideReview(id: string, status: BiReviewStatus, note: string | null, actor: string): Promise<BiReview> {
    if (!STATUSES.includes(status)) throw new BizError('审核状态无效');
    await this.pg.query(
      `UPDATE bi_review SET status=$2, reviewer=$3, note=COALESCE($4, note), decided_at=now() WHERE id=$1`,
      [id, status, actor, note],
    );
    await this.audit.record({ username: actor, action: 'review.decide', objectType: 'review', objectId: id, detail: { status } });
    return (await this.listReviews()).find((r) => r.id === id)!;
  }

  async listComments(objectType: string, objectId: string): Promise<BiComment[]> {
    const rows = await this.pg.query<any>(
      `SELECT id, object_type, object_id, username, content, created_at::text
         FROM bi_comment WHERE object_type=$1 AND object_id=$2 ORDER BY id DESC LIMIT 200`,
      [objectType, objectId],
    );
    return rows.map((r) => ({
      id: r.id, objectType: r.object_type, objectId: r.object_id,
      username: r.username, content: r.content, createdAt: r.created_at,
    }));
  }

  async addComment(input: Record<string, any>, actor: string): Promise<BiComment> {
    const objectType = String(input?.objectType || '').trim();
    const objectId = String(input?.objectId || '').trim();
    const content = String(input?.content || '').trim();
    if (!objectType || !objectId || !content) throw new BizError('评论对象和内容不能为空');
    await this.pg.query(
      `INSERT INTO bi_comment (object_type, object_id, username, content) VALUES ($1,$2,$3,$4)`,
      [objectType, objectId, actor, content.slice(0, 4000)],
    );
    await this.audit.record({
      username: actor, action: 'comment.add', objectType, objectId, detail: { length: content.length },
    });
    return (await this.listComments(objectType, objectId))[0];
  }

  async removeComment(id: number, actor: string): Promise<{ ok: true }> {
    await this.pg.query('DELETE FROM bi_comment WHERE id=$1', [id]);
    await this.audit.record({ username: actor, action: 'comment.remove', objectType: 'comment', objectId: String(id) });
    return { ok: true };
  }

  /**
   * 对外展示当前鉴权能力，不让 BI 另造账号。
   *
   * apiKey 按 bi_api_key 表里「已发放且未撤销/未过期」的真实数量计算：
   * 此前硬编码 false，开放平台明明已经发了 Key，态势页却仍显示「未启用」。
   */
  async securityStatus(): Promise<Record<string, unknown>> {
    let activeKeys = 0;
    try {
      const rows = await this.pg.query<{ n: number }>(
        `SELECT count(*)::int AS n FROM bi_api_key
          WHERE revoked=false AND (expires_at IS NULL OR expires_at > now())`,
      );
      activeKeys = Number(rows?.[0]?.n || 0);
    } catch {
      // PG 未启用或表未建：按「未发放」展示，不影响其它字段
      activeKeys = 0;
    }
    return {
      sso: 'dingtalk',
      machineToken: true,
      mfa: false,
      apiKey: activeKeys > 0,
      apiKeyActiveCount: activeKeys,
      note: 'BI 复用 Aeolus 统一登录与机器令牌；2FA 依赖平台统一能力，BI 不另建账号体系；API Key 在「开放平台」发放，仅可访问 BI 开放接口。',
    };
  }
}
