import { Injectable, Logger, OnModuleInit } from '@nestjs/common';
import { PgService } from '../pg/pg.service';

/**
 * BI 元数据表幂等建表（规格 BI_IMPLEMENTATION_ROADMAP.md 第 4 节）。
 *
 * 与项目其它 store 同范式：OnModuleInit 执行 CREATE TABLE IF NOT EXISTS，
 * 不做版本号迁移脚本。DATABASE_URL 未配置时只告警不崩，避免影响旧部署。
 * 所有表前缀 bi_，与业务表物理隔离；schema 扫描时也会排除这些表。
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

CREATE TABLE IF NOT EXISTS bi_rls_rule (
  id TEXT PRIMARY KEY,
  dataset_id TEXT NOT NULL REFERENCES bi_dataset(id) ON DELETE CASCADE,
  field TEXT NOT NULL,
  op TEXT NOT NULL,
  value_expr TEXT NOT NULL,
  enabled BOOLEAN NOT NULL DEFAULT true
);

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
  expires_at TIMESTAMPTZ NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS bi_lineage (
  id BIGSERIAL PRIMARY KEY,
  from_type TEXT NOT NULL,
  from_id TEXT NOT NULL,
  to_type TEXT NOT NULL,
  to_id TEXT NOT NULL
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
