import { Injectable } from '@nestjs/common';
import { randomUUID } from 'node:crypto';
import type { BiPermissionAction } from '@aeolus/shared';
import { BizError } from '../../../common/biz.error.js';
import { PgService } from '../../pg/pg.service.js';
import { BiAuditService } from '../governance/bi-audit.service.js';

const ACTIONS = new Set(['view', 'edit', 'admin', 'sensitive']);
const SUBJECTS = new Set(['user', 'role', 'group']);
const OBJECTS = new Set(['datasource', 'dataset', 'query', 'chart', 'dashboard', 'alert', 'report']);

interface PermRow {
  id: string;
  subject_type: string;
  subject_id: string;
  object_type: string;
  object_id: string;
  action: string;
}

/**
 * 对象级权限（bi_permission）：user/role/group × 对象 × action。
 * 默认开放（无授权记录 = 兼容既有数据）；一旦为对象配置了授权，则仅命中授权的主体放行。
 * 全局 @RequirePerm 仍负责功能级 bi:view/bi:edit/bi:admin，这里是第二道数据对象闸门。
 */
@Injectable()
export class BiPermissionService {
  constructor(
    private readonly pg: PgService,
    private readonly audit: BiAuditService,
  ) {}

  async list(objectType?: string, objectId?: string): Promise<Record<string, unknown>[]> {
    const rows = await this.pg.query<PermRow>(
      `SELECT id, subject_type, subject_id, object_type, object_id, action FROM bi_permission
        WHERE ($1::text IS NULL OR object_type = $1) AND ($2::text IS NULL OR object_id = $2)
        ORDER BY object_type, object_id, subject_type, subject_id`,
      [objectType ?? null, objectId ?? null],
    );
    return rows.map((r) => ({
      id: r.id,
      subjectType: r.subject_type,
      subjectId: r.subject_id,
      objectType: r.object_type,
      objectId: r.object_id,
      action: r.action,
    }));
  }

  async grant(input: Record<string, any>, actor: string): Promise<Record<string, unknown>> {
    const subjectType = String(input?.subjectType || 'user');
    const subjectId = String(input?.subjectId || '').trim();
    const objectType = String(input?.objectType || '').trim();
    const objectId = String(input?.objectId || '*').trim() || '*';
    const action = String(input?.action || 'view');
    if (!SUBJECTS.has(subjectType)) throw new BizError('授权主体类型无效');
    if (!subjectId) throw new BizError('请填写授权主体');
    if (!OBJECTS.has(objectType)) throw new BizError('授权对象类型无效');
    if (!ACTIONS.has(action)) throw new BizError('授权动作无效');
    const id = String(input?.id || '').trim() || randomUUID();
    await this.pg.query(
      `INSERT INTO bi_permission (id, subject_type, subject_id, object_type, object_id, action)
       VALUES ($1,$2,$3,$4,$5,$6)
       ON CONFLICT (subject_type, subject_id, object_type, object_id, action)
       DO UPDATE SET id = bi_permission.id`,
      [id, subjectType, subjectId, objectType, objectId, action],
    );
    await this.audit.record({
      username: actor, action: 'permission.grant', objectType, objectId,
      detail: { subjectType, subjectId, action },
    });
    const rows = await this.pg.query<PermRow>(
      `SELECT id, subject_type, subject_id, object_type, object_id, action FROM bi_permission
        WHERE subject_type=$1 AND subject_id=$2 AND object_type=$3 AND object_id=$4 AND action=$5`,
      [subjectType, subjectId, objectType, objectId, action],
    );
    return {
      id: rows[0]?.id || id,
      subjectType, subjectId, objectType, objectId, action,
    };
  }

  async revoke(id: string, actor: string): Promise<{ ok: true }> {
    const row = await this.pg.queryOne<PermRow>('SELECT * FROM bi_permission WHERE id = $1', [id]);
    await this.pg.query('DELETE FROM bi_permission WHERE id = $1', [id]);
    await this.audit.record({
      username: actor,
      action: 'permission.revoke',
      objectType: row?.object_type || 'permission',
      objectId: row?.object_id || id,
      detail: { subjectType: row?.subject_type, subjectId: row?.subject_id, action: row?.action },
    });
    return { ok: true };
  }

  /** 主体是否拥有指定对象的动作权限；无显式授权时默认放行。 */
  async has(
    user: string,
    role: string,
    objectType: string,
    objectId: string,
    action: BiPermissionAction,
    isAdmin = false,
  ): Promise<boolean> {
    if (isAdmin || role === 'admin' || user === 'system') return true;
    const rows = await this.pg.query<{ action: string }>(
      `SELECT action FROM bi_permission
        WHERE object_type = $1 AND object_id IN ($2, '*')
          AND ((subject_type = 'user' AND subject_id = $3)
            OR (subject_type IN ('role','group') AND subject_id = $4))`,
      [objectType, String(objectId || ''), String(user || ''), String(role || '')],
    );
    if (!rows.length) return true;
    if (action === 'sensitive') return rows.some((r) => r.action === 'sensitive' || r.action === 'admin');
    const rank: Record<string, number> = { view: 1, edit: 2, admin: 3 };
    const needed = rank[action] || 1;
    return rows.some((r) => (rank[r.action] || 0) >= needed);
  }

  async canSeeSensitive(user: string, role: string, objectType: string, objectId: string, isAdmin = false): Promise<boolean> {
    return this.has(user, role, objectType, objectId, 'sensitive', isAdmin);
  }
}
