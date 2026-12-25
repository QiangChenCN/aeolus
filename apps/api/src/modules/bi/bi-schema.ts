import { Injectable, Logger, OnModuleInit } from '@nestjs/common';
import { PgService } from '../pg/pg.service.js';

/**
 * BI 元数据表幂等建表（规格 BI_IMPLEMENTATION_ROADMAP.md 第 4 节）。
 *
 * 与项目其它 store 同范式：OnModuleInit 执行 CREATE TABLE IF NOT EXISTS，
 * 不做版本号迁移脚本。DATABASE_URL 未配置时只告警不崩，避免影响旧部署。
 * 所有表前缀 bi_，集中落在 bi schema；业务表在 biz schema，扫描时不会混入。
 */
const BI_DDL = `
CREATE TABLE IF NOT EXISTS bi_datasource (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  type TEXT NOT NULL,
  config_enc TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'active',
  owner TEXT NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS bi_dataset (
  id TEXT PRIMARY KEY,
  datasource_id TEXT NOT NULL REFERENCES bi_datasource(id),
  name TEXT NOT NULL,
  source_ref TEXT NOT NULL,
  sql_template TEXT,
  yaml TEXT,
  status TEXT NOT NULL DEFAULT 'active',
  owner TEXT NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS bi_field (
  id TEXT PRIMARY KEY,
  dataset_id TEXT NOT NULL REFERENCES bi_dataset(id) ON DELETE CASCADE,
  name TEXT NOT NULL,
  label TEXT NOT NULL,
  kind TEXT NOT NULL,
  data_type TEXT NOT NULL,
  agg TEXT,
  expr TEXT,
  format TEXT,
  sensitive BOOLEAN NOT NULL DEFAULT false,
  field_group TEXT,
  config JSONB NOT NULL DEFAULT '{}'::jsonb
);

CREATE TABLE IF NOT EXISTS bi_relation (
  id TEXT PRIMARY KEY,
  dataset_id TEXT NOT NULL REFERENCES bi_dataset(id) ON DELETE CASCADE,
  from_field TEXT NOT NULL,
  to_dataset TEXT NOT NULL,
  to_field TEXT NOT NULL,
  relation_type TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS bi_query (
  id TEXT PRIMARY KEY,
  name TEXT,
  owner TEXT NOT NULL,
  ast JSONB NOT NULL,
  share_token TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS bi_query_history (
  id BIGSERIAL PRIMARY KEY,
  username TEXT NOT NULL,
  query_id TEXT,
  ast JSONB NOT NULL,
  elapsed_ms INTEGER NOT NULL,
  row_count INTEGER NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS bi_snippet (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  content TEXT NOT NULL,
  folder TEXT NOT NULL DEFAULT '/',
  owner TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS bi_chart (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  query_id TEXT NOT NULL REFERENCES bi_query(id),
  config JSONB NOT NULL,
  owner TEXT NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
ALTER TABLE bi_chart ADD COLUMN IF NOT EXISTS share_token TEXT;
ALTER TABLE bi_chart ADD COLUMN IF NOT EXISTS version INTEGER NOT NULL DEFAULT 1;

CREATE TABLE IF NOT EXISTS bi_dashboard (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  config JSONB NOT NULL,
  version INTEGER NOT NULL DEFAULT 1,
  published BOOLEAN NOT NULL DEFAULT false,
  owner TEXT NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS bi_dashboard_version (
  id BIGSERIAL PRIMARY KEY,
  dashboard_id TEXT NOT NULL REFERENCES bi_dashboard(id) ON DELETE CASCADE,
  version INTEGER NOT NULL,
  config JSONB NOT NULL,
  created_by TEXT NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS bi_alert_rule (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  query_id TEXT NOT NULL REFERENCES bi_query(id),
  condition JSONB NOT NULL,
  channels JSONB NOT NULL,
  enabled BOOLEAN NOT NULL DEFAULT true,
  owner TEXT NOT NULL
);
ALTER TABLE bi_alert_rule ADD COLUMN IF NOT EXISTS last_evaluated_at TIMESTAMPTZ;
ALTER TABLE bi_alert_rule ADD COLUMN IF NOT EXISTS last_fired_at TIMESTAMPTZ;
ALTER TABLE bi_alert_rule ADD COLUMN IF NOT EXISTS silence_until TIMESTAMPTZ;
ALTER TABLE bi_alert_rule ADD COLUMN IF NOT EXISTS state TEXT NOT NULL DEFAULT 'ok';
ALTER TABLE bi_alert_rule ADD COLUMN IF NOT EXISTS last_value JSONB;

CREATE TABLE IF NOT EXISTS bi_alert_event (
  id BIGSERIAL PRIMARY KEY,
  rule_id TEXT NOT NULL REFERENCES bi_alert_rule(id) ON DELETE CASCADE,
  fired_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  value JSONB NOT NULL,
  status TEXT NOT NULL DEFAULT 'fired'
);

CREATE TABLE IF NOT EXISTS bi_report (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  dashboard_id TEXT REFERENCES bi_dashboard(id),
  query_id TEXT REFERENCES bi_query(id),
  cron TEXT,
  recipients JSONB NOT NULL,
  format TEXT NOT NULL DEFAULT 'pdf',
  enabled BOOLEAN NOT NULL DEFAULT true,
  owner TEXT NOT NULL
);
ALTER TABLE bi_report ADD COLUMN IF NOT EXISTS last_run_at TIMESTAMPTZ;
ALTER TABLE bi_report ADD COLUMN IF NOT EXISTS next_run_at TIMESTAMPTZ;

CREATE TABLE IF NOT EXISTS bi_subscription (
  id TEXT PRIMARY KEY,
  object_type TEXT NOT NULL,
  object_id TEXT NOT NULL,
  username TEXT NOT NULL,
  channel TEXT NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS bi_job (
  id BIGSERIAL PRIMARY KEY,
  kind TEXT NOT NULL,
  payload JSONB NOT NULL,
  status TEXT NOT NULL DEFAULT 'pending',
  run_at TIMESTAMPTZ NOT NULL,
  locked_at TIMESTAMPTZ,
  attempts INTEGER NOT NULL DEFAULT 0,
  last_error TEXT
);
CREATE INDEX IF NOT EXISTS idx_bi_job_pending ON bi_job(status, run_at);
CREATE INDEX IF NOT EXISTS idx_bi_alert_event_rule ON bi_alert_event(rule_id, fired_at);
CREATE TABLE IF NOT EXISTS bi_worker_heartbeat (
  id TEXT PRIMARY KEY,
  worker_id TEXT NOT NULL,
  beat_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS bi_permission (
  id TEXT PRIMARY KEY,
  subject_type TEXT NOT NULL,
  subject_id TEXT NOT NULL,
  object_type TEXT NOT NULL,
  object_id TEXT NOT NULL,
  action TEXT NOT NULL
);

CREATE UNIQUE INDEX IF NOT EXISTS idx_bi_permission_unique
  ON bi_permission(subject_type, subject_id, object_type, object_id, action);
CREATE INDEX IF NOT EXISTS idx_bi_permission_object ON bi_permission(object_type, object_id);

CREATE TABLE IF NOT EXISTS bi_rls_rule (
  id TEXT PRIMARY KEY,
  dataset_id TEXT NOT NULL REFERENCES bi_dataset(id) ON DELETE CASCADE,
  field TEXT NOT NULL,
  op TEXT NOT NULL,
  value_expr TEXT NOT NULL,
  enabled BOOLEAN NOT NULL DEFAULT true
);
CREATE UNIQUE INDEX IF NOT EXISTS idx_bi_rls_dataset_field ON bi_rls_rule(dataset_id, field);

CREATE TABLE IF NOT EXISTS bi_audit (
  id BIGSERIAL PRIMARY KEY,
  username TEXT NOT NULL,
  action TEXT NOT NULL,
  object_type TEXT NOT NULL,
  object_id TEXT,
  detail JSONB NOT NULL DEFAULT '{}'::jsonb,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_bi_audit_created_at ON bi_audit(created_at);
CREATE INDEX IF NOT EXISTS idx_bi_audit_object ON bi_audit(object_type, object_id);

CREATE TABLE IF NOT EXISTS bi_cache (
  query_hash TEXT PRIMARY KEY,
  result_ref TEXT,
  dataset_id TEXT,
  expires_at TIMESTAMPTZ NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
ALTER TABLE bi_cache ADD COLUMN IF NOT EXISTS dataset_id TEXT;
CREATE INDEX IF NOT EXISTS idx_bi_cache_dataset ON bi_cache(dataset_id);
CREATE INDEX IF NOT EXISTS idx_bi_cache_expires ON bi_cache(expires_at);

CREATE TABLE IF NOT EXISTS bi_preagg_rule (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  dataset_id TEXT NOT NULL REFERENCES bi_dataset(id) ON DELETE CASCADE,
  ast JSONB NOT NULL,
  cron TEXT NOT NULL DEFAULT '0 * * * *',
  enabled BOOLEAN NOT NULL DEFAULT true,
  owner TEXT NOT NULL,
  last_run_at TIMESTAMPTZ,
  next_run_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS idx_bi_preagg_rule_due ON bi_preagg_rule(enabled, next_run_at);

CREATE TABLE IF NOT EXISTS bi_preagg_result (
  rule_id TEXT NOT NULL REFERENCES bi_preagg_rule(id) ON DELETE CASCADE,
  bucket TEXT NOT NULL,
  value JSONB NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  PRIMARY KEY (rule_id, bucket)
);

CREATE INDEX IF NOT EXISTS idx_bi_query_history_created ON bi_query_history(created_at DESC);
CREATE INDEX IF NOT EXISTS idx_bi_query_history_slow ON bi_query_history(elapsed_ms DESC);
CREATE INDEX IF NOT EXISTS idx_bi_audit_action_created ON bi_audit(action, created_at DESC);
ALTER TABLE bi_job ADD COLUMN IF NOT EXISTS idempotency_key TEXT;
ALTER TABLE bi_job ADD COLUMN IF NOT EXISTS locked_by TEXT;
CREATE UNIQUE INDEX IF NOT EXISTS idx_bi_job_idem ON bi_job(idempotency_key) WHERE idempotency_key IS NOT NULL;
CREATE INDEX IF NOT EXISTS idx_bi_job_lock ON bi_job(status, locked_at);

CREATE TABLE IF NOT EXISTS bi_lineage (
  id BIGSERIAL PRIMARY KEY,
  from_type TEXT NOT NULL,
  from_id TEXT NOT NULL,
  to_type TEXT NOT NULL,
  to_id TEXT NOT NULL
);
CREATE UNIQUE INDEX IF NOT EXISTS idx_bi_lineage_unique
  ON bi_lineage(from_type, from_id, to_type, to_id);

-- Phase 6 治理：内容验证、审核、评论与图表版本。
CREATE TABLE IF NOT EXISTS bi_verification (
  object_type TEXT NOT NULL,
  object_id TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'unverified',
  note TEXT,
  verified_by TEXT,
  verified_at TIMESTAMPTZ,
  PRIMARY KEY (object_type, object_id)
);

CREATE TABLE IF NOT EXISTS bi_review (
  id TEXT PRIMARY KEY,
  object_type TEXT NOT NULL,
  object_id TEXT NOT NULL,
  version INTEGER NOT NULL DEFAULT 1,
  status TEXT NOT NULL DEFAULT 'pending',
  requester TEXT NOT NULL,
  reviewer TEXT,
  note TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  decided_at TIMESTAMPTZ
);
CREATE INDEX IF NOT EXISTS idx_bi_review_object ON bi_review(object_type, object_id, created_at DESC);

CREATE TABLE IF NOT EXISTS bi_comment (
  id BIGSERIAL PRIMARY KEY,
  object_type TEXT NOT NULL,
  object_id TEXT NOT NULL,
  username TEXT NOT NULL,
  content TEXT NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS idx_bi_comment_object ON bi_comment(object_type, object_id, created_at DESC);

CREATE TABLE IF NOT EXISTS bi_chart_version (
  id BIGSERIAL PRIMARY KEY,
  chart_id TEXT NOT NULL REFERENCES bi_chart(id) ON DELETE CASCADE,
  version INTEGER NOT NULL,
  config JSONB NOT NULL,
  created_by TEXT NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE UNIQUE INDEX IF NOT EXISTS idx_bi_chart_version_unique ON bi_chart_version(chart_id, version);

CREATE TABLE IF NOT EXISTS bi_api_key (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  prefix TEXT NOT NULL,
  key_hash TEXT NOT NULL UNIQUE,
  scopes JSONB NOT NULL,
  owner TEXT NOT NULL,
  expires_at TIMESTAMPTZ,
  last_used_at TIMESTAMPTZ,
  use_count INTEGER NOT NULL DEFAULT 0,
  revoked BOOLEAN NOT NULL DEFAULT false,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS idx_bi_api_key_hash ON bi_api_key(key_hash);

CREATE TABLE IF NOT EXISTS bi_webhook (
  id TEXT PRIMARY KEY,
  event TEXT NOT NULL,
  url TEXT NOT NULL,
  secret TEXT,
  enabled BOOLEAN NOT NULL DEFAULT true,
  owner TEXT NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS idx_bi_webhook_event ON bi_webhook(event, enabled);

CREATE TABLE IF NOT EXISTS bi_plugin (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  version TEXT NOT NULL,
  kind TEXT NOT NULL,
  manifest JSONB NOT NULL,
  enabled BOOLEAN NOT NULL DEFAULT true,
  owner TEXT NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS bi_nl_query (
  id BIGSERIAL PRIMARY KEY,
  username TEXT NOT NULL,
  question TEXT NOT NULL,
  dataset_id TEXT,
  ast JSONB,
  confidence NUMERIC NOT NULL DEFAULT 0,
  needs_builder BOOLEAN NOT NULL DEFAULT false,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS bi_ai_agent (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  description TEXT NOT NULL DEFAULT '',
  actions JSONB NOT NULL DEFAULT '[]'::jsonb,
  dataset_ids JSONB NOT NULL DEFAULT '[]'::jsonb,
  enabled BOOLEAN NOT NULL DEFAULT true,
  owner TEXT NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS idx_bi_ai_agent_owner ON bi_ai_agent(owner, enabled);

CREATE TABLE IF NOT EXISTS bi_ai_setting (
  key TEXT PRIMARY KEY,
  value JSONB NOT NULL,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
`;

@Injectable()
export class BiSchemaService implements OnModuleInit {
  private readonly logger = new Logger(BiSchemaService.name);

  constructor(private readonly pg: PgService) {}

  async onModuleInit(): Promise<void> {
    if (!this.pg.isEnabled) {
      this.logger.warn('DATABASE_URL 未配置，BI 元数据表未创建');
      return;
    }
    try {
      await this.pg.query(BI_DDL);
      this.logger.log('BI 元数据表 bi_* 已就绪');
    } catch (e) {
      this.logger.error('BI 元数据表初始化失败：' + (e as Error).message);
    }
  }
}
