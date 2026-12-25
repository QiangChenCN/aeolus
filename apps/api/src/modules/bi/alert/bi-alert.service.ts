import { Injectable } from '@nestjs/common';
import { randomUUID } from 'node:crypto';
import type { BiQuery } from '@aeolus/shared';
import { BizError } from '../../../common/biz.error.js';
import { AuthService } from '../../auth/auth.service.js';
import { DataPermService } from '../../auth/data-perm.service.js';
import { PgService } from '../../pg/pg.service.js';
import { BiAuditService } from '../governance/bi-audit.service.js';
import { BiQueryService, type BiQueryContext } from '../query/bi-query.service.js';
import { BiNotifyService, type BiNotifyChannels } from './bi-notify.service.js';
import { BiWebhookService } from '../openapi/bi-webhook.service.js';

const RULE_COLUMNS = `id, name, query_id, condition, channels, enabled, owner,
  last_evaluated_at, last_fired_at, silence_until, state, last_value`;
const OPS = new Set(['gt', 'gte', 'lt', 'lte', 'eq', 'ne']);
const AGGS = new Set(['last', 'max', 'min', 'avg', 'sum']);

interface RuleRow {
  id: string;
  name: string;
  query_id: string;
  condition: string | Record<string, any>;
  channels: string | BiNotifyChannels;
  enabled: boolean;
  owner: string;
  last_evaluated_at: string | null;
  last_fired_at: string | null;
  silence_until: string | null;
  state: string;
  last_value: unknown;
}

function parseJson<T>(raw: string | T | null | undefined, fallback: T): T {
  if (raw && typeof raw === 'object') return raw as T;
  try {
    return (JSON.parse(String(raw || 'null')) as T) ?? fallback;
  } catch {
    return fallback;
  }
}

/** 告警规则、事件、订阅与条件求值。所有查询仍走统一编译引擎与 RLS/x-scope。 */
@Injectable()
export class BiAlertService {
  constructor(
    private readonly pg: PgService,
    private readonly audit: BiAuditService,
    private readonly auth: AuthService,
    private readonly dataPerm: DataPermService,
    private readonly queries: BiQueryService,
    private readonly notify: BiNotifyService,
    private readonly webhooks: BiWebhookService,
  ) {}

  async list(): Promise<Record<string, unknown>[]> {
    const rows = await this.pg.query<RuleRow>(`SELECT ${RULE_COLUMNS} FROM bi_alert_rule ORDER BY name`);
    return rows.map((r) => this.mapRow(r));
  }

  async get(id: string): Promise<any> {
    const row = await this.pg.queryOne<RuleRow>(`SELECT ${RULE_COLUMNS} FROM bi_alert_rule WHERE id = $1`, [id]);
    if (!row) throw new BizError('告警规则不存在');
    return this.mapRow(row);
  }

  async create(input: Record<string, any>, actor: string): Promise<Record<string, unknown>> {
    const name = String(input?.name || '').trim();
    if (!name) throw new BizError('请填写告警名称');
    const queryId = String(input?.queryId || '').trim();
    if (!queryId) throw new BizError('请选择告警绑定的查询');
    await this.queries.getSaved(queryId);
    const id = String(input?.id || '').trim() || randomUUID();
    if (await this.pg.queryOne('SELECT 1 FROM bi_alert_rule WHERE id = $1', [id])) {
      throw new BizError('告警规则 ID 已存在：' + id);
    }
    const condition = this.normalizeCondition(input?.condition);
    const channels = this.normalizeChannels(input?.channels);
    await this.pg.query(
      `INSERT INTO bi_alert_rule (id, name, query_id, condition, channels, enabled, owner)
       VALUES ($1,$2,$3,$4::jsonb,$5::jsonb,$6,$7)`,
      [id, name, queryId, JSON.stringify(condition), JSON.stringify(channels), input?.enabled !== false, actor],
    );
    await this.audit.record({
      username: actor, action: 'alert.create', objectType: 'alert', objectId: id,
      detail: { name, queryId, type: condition.type },
    });
    return this.get(id);
  }

  async update(id: string, input: Record<string, any>, actor: string): Promise<Record<string, unknown>> {
    const current = await this.get(id);
    const name = input?.name === undefined ? String(current.name) : String(input.name).trim();
    if (!name) throw new BizError('请填写告警名称');
    const queryId = input?.queryId === undefined ? String(current.queryId) : String(input.queryId).trim();
    await this.queries.getSaved(queryId);
    const condition = input?.condition === undefined ? current.condition : this.normalizeCondition(input.condition);
    const channels = input?.channels === undefined ? current.channels : this.normalizeChannels(input.channels);
    await this.pg.query(
      `UPDATE bi_alert_rule SET name=$2, query_id=$3, condition=$4::jsonb, channels=$5::jsonb,
         enabled=$6 WHERE id=$1`,
      [id, name, queryId, JSON.stringify(condition), JSON.stringify(channels), input?.enabled === undefined ? current.enabled : input.enabled !== false],
    );
    await this.audit.record({
      username: actor, action: 'alert.update', objectType: 'alert', objectId: id, detail: { name, queryId },
    });
    return this.get(id);
  }

  async remove(id: string, actor: string): Promise<{ ok: true }> {
    await this.get(id);
    await this.pg.query('DELETE FROM bi_alert_rule WHERE id = $1', [id]);
    await this.audit.record({ username: actor, action: 'alert.delete', objectType: 'alert', objectId: id });
    return { ok: true };
  }

  async listEvents(limit = 100, ruleId?: string): Promise<unknown[]> {
    const lim = Math.min(Math.max(Number(limit) || 100, 1), 500);
    return this.pg.query(
      `SELECT id, rule_id, fired_at::text, value, status FROM bi_alert_event
        WHERE ($2::text IS NULL OR rule_id = $2) ORDER BY id DESC LIMIT $1`,
      [lim, ruleId ?? null],
    );
  }

  async listSubscriptions(): Promise<unknown[]> {
    return this.pg.query(
      `SELECT id, object_type, object_id, username, channel, created_at::text
         FROM bi_subscription ORDER BY created_at DESC`,
    );
  }

  async createSubscription(input: Record<string, any>, actor: string): Promise<unknown> {
    const username = String(input?.username || '').trim();
    if (!username) throw new BizError('请填写订阅用户');
    const id = String(input?.id || '').trim() || randomUUID();
    await this.pg.query(
      `INSERT INTO bi_subscription (id, object_type, object_id, username, channel)
       VALUES ($1,$2,$3,$4,$5)
       ON CONFLICT (id) DO UPDATE SET object_type=excluded.object_type, object_id=excluded.object_id,
         username=excluded.username, channel=excluded.channel`,
      [id, String(input?.objectType || 'dashboard'), String(input?.objectId || ''), username, String(input?.channel || 'dingtalk')],
    );
    await this.audit.record({
      username: actor, action: 'subscription.create', objectType: 'subscription', objectId: id, detail: { username },
    });
    return this.pg.queryOne(
      `SELECT id, object_type, object_id, username, channel, created_at::text FROM bi_subscription WHERE id = $1`,
      [id],
    );
  }

  async removeSubscription(id: string, actor: string): Promise<{ ok: true }> {
    await this.pg.query('DELETE FROM bi_subscription WHERE id = $1', [id]);
    await this.audit.record({ username: actor, action: 'subscription.delete', objectType: 'subscription', objectId: id });
    return { ok: true };
  }

  /** 单条规则求值：命中写事件、按渠道通知，并维护静默/恢复状态。 */
  async evaluate(id: string, actor = 'system'): Promise<Record<string, unknown>> {
    const rule = await this.get(id);
    if (!rule.enabled) return { ruleId: id, skipped: 'disabled' };

    const condition = rule.condition as Record<string, any>;
    const user = String(rule.owner || 'system');
    const account = this.auth.getUser(user);
    const role = String(account?.role || 'user');
    const ctx: BiQueryContext = {
      actor: user,
      user,
      role,
      scope: this.dataPerm.resolveAllowed(user, role, 'team'),
      canSeeSensitive: this.auth.hasPerm(role, 'bi:admin'),
    };
    const saved = await this.queries.getSaved(String(rule.queryId));
    const result = await this.queries.run(saved.ast as BiQuery, ctx, saved.id);
    const value = this.aggregate(result.rows, condition);
    const hit = condition.type === 'empty'
      ? result.rows.length === 0
      : condition.type === 'change'
        ? rule.lastValue !== null && Math.abs(value - Number(rule.lastValue)) >= Number(condition.value || 0)
        : this.compare(value, String(condition.op || 'gte'), Number(condition.value || 0));
    const group = condition.groupBy ? String(result.rows[0]?.[condition.groupBy] ?? '') : '';
    const detail = { value, rowCount: result.rows.length, group, ruleName: rule.name };
    const now = new Date();
    const silenced = !!rule.silenceUntil && new Date(rule.silenceUntil).getTime() > now.getTime();
    let status = 'ok';

    if (hit) {
      status = silenced ? 'suppressed' : 'fired';
      const inserted = await this.pg.queryOne<{ id: number }>(
        `INSERT INTO bi_alert_event (rule_id, fired_at, value, status) VALUES ($1,now(),$2::jsonb,$3) RETURNING id`,
        [id, JSON.stringify(detail), status],
      );
      if (!silenced) {
        const outcome = await this.notify.send(rule.channels as BiNotifyChannels, {
          title: `BI 告警：${rule.name}`,
          text: [
            `规则：**${rule.name}**`,
            `条件：${condition.type} ${condition.field || ''} ${condition.op || ''} ${condition.value ?? ''}`,
            `当前值：${value}`,
            group ? `分组：${group}` : '',
            `结果行数：${result.rows.length}`,
          ].filter(Boolean).join('\n'),
          data: detail,
        });
        status = outcome.failed.length ? 'notify_failed' : 'sent';
        if (inserted?.id) {
          await this.pg.query('UPDATE bi_alert_event SET status=$2 WHERE id=$1', [inserted.id, status]);
        }
        await this.pg.query(
          `UPDATE bi_alert_rule SET state='firing', last_fired_at=now(),
             silence_until=now() + (($2::int) || ' minutes')::interval, last_value=$3::jsonb
           WHERE id=$1`,
          [id, Number(condition.silenceMinutes ?? 30), JSON.stringify(value)],
        );
        await this.webhooks.publish('alert.fired', {
          ruleId: id, ruleName: rule.name, value, group, rowCount: result.rows.length, actor,
        });
      }
    } else {
      if (rule.state === 'firing') {
        await this.pg.query(
          `INSERT INTO bi_alert_event (rule_id, fired_at, value, status) VALUES ($1,now(),$2::jsonb,'resolved')`,
          [id, JSON.stringify({ ...detail, resolved: true })],
        );
      }
      await this.pg.query(
        `UPDATE bi_alert_rule SET state='ok', last_value=$2::jsonb WHERE id=$1`,
        [id, JSON.stringify(value)],
      );
    }

    await this.pg.query('UPDATE bi_alert_rule SET last_evaluated_at=now() WHERE id=$1', [id]);
    await this.audit.record({
      username: actor, action: 'alert.evaluate', objectType: 'alert', objectId: id,
      detail: { hit, status, value, silenced },
    });
    return { ruleId: id, hit, status, value, silenced };
  }

  private mapRow(row: RuleRow): Record<string, unknown> {
    return {
      id: row.id,
      name: row.name,
      queryId: row.query_id,
      condition: parseJson(row.condition, {}),
      channels: parseJson(row.channels, {}),
      enabled: !!row.enabled,
      owner: row.owner,
      lastEvaluatedAt: row.last_evaluated_at,
      lastFiredAt: row.last_fired_at,
      silenceUntil: row.silence_until,
      state: row.state,
      lastValue: row.last_value,
    };
  }

  private normalizeCondition(raw: unknown): Record<string, unknown> {
    const input = (raw && typeof raw === 'object' ? raw : {}) as Record<string, any>;
    const type = ['threshold', 'change', 'empty'].includes(input.type) ? input.type : 'threshold';
    const condition: Record<string, unknown> = {
      type,
      field: String(input.field || '').slice(0, 200),
      op: OPS.has(input.op) ? input.op : 'gte',
      value: Number.isFinite(Number(input.value)) ? Number(input.value) : 0,
      agg: AGGS.has(input.agg) ? input.agg : 'last',
      everyMinutes: Math.min(1440, Math.max(1, Math.floor(Number(input.everyMinutes) || 5))),
      silenceMinutes: Math.min(1440, Math.max(0, Math.floor(Number(input.silenceMinutes) ?? 30))),
    };
    if (type !== 'empty' && !condition.field) throw new BizError('告警条件缺少字段');
    if (input.groupBy) condition.groupBy = String(input.groupBy).slice(0, 200);
    return condition;
  }

  private normalizeChannels(raw: unknown): BiNotifyChannels {
    const input = (raw && typeof raw === 'object' ? raw : {}) as Record<string, any>;
    const channels: BiNotifyChannels = {};
    if (input.dingtalk?.group) channels.dingtalk = { group: String(input.dingtalk.group).slice(0, 200) };
    if (input.webhook?.url) channels.webhook = { url: String(input.webhook.url).slice(0, 1000) };
    if (input.email?.to) {
      const to = Array.isArray(input.email.to) ? input.email.to : [input.email.to];
      channels.email = { to: to.slice(0, 20).map((v: unknown) => String(v).slice(0, 200)) };
    }
    return channels;
  }

  private aggregate(rows: Record<string, unknown>[], condition: Record<string, any>): number {
    const values = condition.field
      ? rows.map((r) => Number(r?.[condition.field])).filter((v) => Number.isFinite(v))
      : [];
    if (!values.length) return 0;
    switch (condition.agg) {
      case 'max': return Math.max(...values);
      case 'min': return Math.min(...values);
      case 'avg': return values.reduce((a, b) => a + b, 0) / values.length;
      case 'sum': return values.reduce((a, b) => a + b, 0);
      default: return values[values.length - 1];
    }
  }

  private compare(value: number, op: string, target: number): boolean {
    switch (op) {
      case 'gt': return value > target;
      case 'lt': return value < target;
      case 'lte': return value <= target;
      case 'eq': return value === target;
      case 'ne': return value !== target;
      default: return value >= target;
    }
  }
}
