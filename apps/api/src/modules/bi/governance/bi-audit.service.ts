import { Injectable, Logger } from '@nestjs/common';
import { PgService } from '../../pg/pg.service.js';

export interface BiAuditInput {
  username: string;
  action: string;
  objectType: string;
  objectId?: string | null;
  detail?: unknown;
}

/**
 * BI 操作留痕（规格要求：所有 /api/bi 写操作与元数据读取都写 bi_audit）。
 *
 * 与 OperationLogService 同口径：fail-safe，审计写入失败只告警，绝不拖垮主业务。
 * detail 先 JSON 化再截断到 4000 字符，避免大字段把审计表撑爆。
 */
@Injectable()
export class BiAuditService {
  private readonly logger = new Logger(BiAuditService.name);

  constructor(private readonly pg: PgService) {}

  async record(input: BiAuditInput): Promise<void> {
    if (!this.pg.isEnabled) return;
    let detail = '{}';
    try {
      detail = input.detail == null ? '{}' : JSON.stringify(input.detail);
      if (detail.length > 4000) {
        detail = JSON.stringify({ truncated: true, preview: detail.slice(0, 3500) });
      }
    } catch {
      detail = '{"error":"unserializable"}';
    }
    await this.pg
      .query(
        `INSERT INTO bi_audit (username, action, object_type, object_id, detail)
         VALUES ($1,$2,$3,$4,$5::jsonb)`,
        [input.username, input.action, input.objectType, input.objectId ?? null, detail],
      )
      .catch((e) => this.logger.warn('BI 审计写入失败（已忽略）：' + (e as Error).message));
  }

  /** 最近 N 条审计（倒序），供管理页与本地验收使用。 */
  async list(limit = 100): Promise<
    { id: number; username: string; action: string; object_type: string; object_id: string | null; detail: unknown; created_at: string }[]
  > {
    if (!this.pg.isEnabled) return [];
    const lim = Math.min(Math.max(Number(limit) || 100, 1), 500);
    return this.pg.query(
      `SELECT id, username, action, object_type, object_id, detail, created_at::text
         FROM bi_audit ORDER BY id DESC LIMIT $1`,
      [lim],
    );
  }
}
