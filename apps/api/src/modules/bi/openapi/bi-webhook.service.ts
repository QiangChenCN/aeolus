import { Injectable, Logger } from '@nestjs/common';
import { createHmac, randomUUID } from 'node:crypto';
import { BI_WEBHOOK_EVENTS } from '@aeolus/shared';
import { BizError } from '../../../common/biz.error.js';
import { PgService } from '../../pg/pg.service.js';
import { BiAuditService } from '../governance/bi-audit.service.js';

interface WebhookRow {
  id: string;
  event: string;
  url: string;
  secret: string | null;
  enabled: boolean;
  owner: string;
  created_at: string;
}

/** BI 事件 Webhook 订阅与分发（dataset.updated / alert.fired / dashboard.published）。 */
@Injectable()
export class BiWebhookService {
  private readonly logger = new Logger(BiWebhookService.name);

  constructor(
    private readonly pg: PgService,
    private readonly audit: BiAuditService,
  ) {}

  async list(): Promise<Record<string, unknown>[]> {
    const rows = await this.pg.query<WebhookRow>(
      `SELECT id, event, url, secret IS NOT NULL AS has_secret, enabled, owner, created_at::text
         FROM bi_webhook ORDER BY created_at DESC`,
    );
    return rows.map((r) => ({
      id: r.id, event: r.event, url: r.url, hasSecret: !!(r as any).has_secret,
      enabled: !!r.enabled, owner: r.owner, createdAt: r.created_at,
    }));
  }

  async create(input: Record<string, any>, actor: string): Promise<Record<string, unknown>> {
    const event = String(input?.event || '');
    if (!(BI_WEBHOOK_EVENTS as readonly string[]).includes(event)) {
      throw new BizError(`不支持的事件：${event}`);
    }
    const url = String(input?.url || '').trim();
    if (!/^https?:\/\//i.test(url)) throw new BizError('Webhook URL 必须以 http(s):// 开头');
    const id = String(input?.id || '').trim() || randomUUID();
    if (await this.pg.queryOne('SELECT 1 FROM bi_webhook WHERE id = $1', [id])) throw new BizError('Webhook ID 已存在');
    const secret = input?.secret ? String(input.secret).slice(0, 500) : null;
    await this.pg.query(
      `INSERT INTO bi_webhook (id, event, url, secret, enabled, owner) VALUES ($1,$2,$3,$4,$5,$6)`,
      [id, event, url, secret, input?.enabled !== false, actor],
    );
    await this.audit.record({
      username: actor, action: 'webhook.create', objectType: 'webhook', objectId: id,
      detail: { event, url },
    });
    return (await this.list()).find((w) => w.id === id) || { id, event, url };
  }

  async remove(id: string, actor: string): Promise<{ ok: true }> {
    await this.pg.query('DELETE FROM bi_webhook WHERE id = $1', [id]);
    await this.audit.record({ username: actor, action: 'webhook.delete', objectType: 'webhook', objectId: id });
    return { ok: true };
  }

  async toggle(id: string, enabled: boolean, actor: string): Promise<Record<string, unknown>> {
    await this.pg.query('UPDATE bi_webhook SET enabled=$2 WHERE id=$1', [id, enabled]);
    await this.audit.record({
      username: actor, action: enabled ? 'webhook.enable' : 'webhook.disable',
      objectType: 'webhook', objectId: id,
    });
    return (await this.list()).find((w) => w.id === id) || { id, enabled };
  }

  /** 发布事件；单个订阅失败不影响主流程，失败留审计。 */
  async publish(event: string, data: Record<string, unknown>): Promise<void> {
    const rows = await this.pg.query<WebhookRow>(
      'SELECT id, event, url, secret, enabled FROM bi_webhook WHERE event=$1 AND enabled=true',
      [event],
    );
    for (const row of rows) {
      const body = JSON.stringify({ event, timestamp: new Date().toISOString(), data });
      const headers: Record<string, string> = { 'Content-Type': 'application/json' };
      if (row.secret) {
        headers['X-BI-Signature'] = createHmac('sha256', row.secret).update(body).digest('hex');
      }
      try {
        const res = await fetch(row.url, {
          method: 'POST', headers, body, signal: AbortSignal.timeout(5000),
        });
        if (!res.ok) throw new Error(`HTTP ${res.status}`);
        await this.audit.record({
          username: 'system', action: 'webhook.delivered', objectType: 'webhook', objectId: row.id,
          detail: { event, url: row.url },
        });
      } catch (e) {
        this.logger.warn(`Webhook ${event} 投递失败：${(e as Error).message}`);
        await this.audit.record({
          username: 'system', action: 'webhook.failed', objectType: 'webhook', objectId: row.id,
          detail: { event, error: (e as Error).message.slice(0, 200) },
        });
      }
    }
  }
}
