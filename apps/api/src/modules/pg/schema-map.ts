/**
 * 表 → Schema 映射。
 *
 * 用途：启动期 DDL 统一经 PgService.query() 改写，避免 CREATE TABLE IF NOT EXISTS
 * 只在 search_path 第一个 schema（biz）里建表，导致 platform/bi 的表被空影子表遮蔽。
 * 新增表时请同时更新本文件与 apps/api/scripts/migrate-pg-schemas.mjs。
 */
const BIZ_TABLES = [
  'delivery_realtime', 'delivery_history', 'delivery_history_meta',
  'visit_history', 'violation', 'violation_realtime', 'assessment_backfill_state',
  'im_contact_records', 'im_contact_meta', 'attend_period_feedback', 'staff_roster',
  'position_dict', 'rider_roster', 'rider_employment_event', 'personnel_changes',
  'attendance_realtime',
];

const PLATFORM_TABLES = [
  'fetch_request', 'fetch_pace_state', 'fetch_user_credentials', 'source_config',
  'source_config_history', 'operation_log', 'cron_list', 'cron_item', 'cron_run',
  'cron_kv', 'task_job', 'worker_heartbeat', 'rbac_users', 'rbac_roles', 'rbac_policy',
  'rbac_sessions', 'rbac_audit', 'bot_event_log', 'bot_tool_call', 'bot_reminder', 'bot_pipeline',
  // 会话监控持久化（对齐 LangBot 的 monitoring_sessions / messages / llm_calls / errors）。
  // bot_feedback 暂不在此列：它的存量表已经建在 biz schema，贸然改会在 platform
  // 建出空影子表；等迁移脚本把 biz 里的数据合并过去后再补进来。
  'bot_session', 'bot_message', 'bot_llm_call', 'bot_error',
];

const BI_TABLES = [
  'bi_datasource', 'bi_dataset', 'bi_field', 'bi_relation', 'bi_query', 'bi_query_history',
  'bi_snippet', 'bi_chart', 'bi_dashboard', 'bi_dashboard_version', 'bi_alert_rule',
  'bi_alert_event', 'bi_report', 'bi_subscription', 'bi_job', 'bi_worker_heartbeat',
  'bi_permission', 'bi_rls_rule', 'bi_audit', 'bi_cache', 'bi_preagg_rule',
  'bi_preagg_result', 'bi_lineage', 'bi_verification', 'bi_review', 'bi_comment',
  'bi_chart_version', 'bi_api_key', 'bi_webhook', 'bi_plugin', 'bi_nl_query',
  'bi_ai_agent', 'bi_ai_setting',
];

export const TABLE_SCHEMA: Record<string, string> = {
  ...Object.fromEntries(BIZ_TABLES.map((t) => [t, 'biz'])),
  ...Object.fromEntries(PLATFORM_TABLES.map((t) => [t, 'platform'])),
  ...Object.fromEntries(BI_TABLES.map((t) => [t, 'bi'])),
};

function schemaOf(table: string): string | undefined {
  return TABLE_SCHEMA[table];
}

/** 把裸表名的 CREATE TABLE / CREATE INDEX / COMMENT ON TABLE 改写为显式 Schema，防止启动期影子表。 */
export function qualifyDdl(text: string): string {
  let out = text;
  out = out.replace(
    /CREATE\s+TABLE\s+IF\s+NOT\s+EXISTS\s+([a-zA-Z_][\w]*)(?!\.)/gi,
    (match, table: string) => {
      const schema = schemaOf(table);
      return schema ? `CREATE TABLE IF NOT EXISTS ${schema}.${table}` : match;
    },
  );
  out = out.replace(
    /COMMENT\s+ON\s+TABLE\s+([a-zA-Z_][\w]*)(?!\.)/gi,
    (match, table: string) => {
      const schema = schemaOf(table);
      return schema ? `COMMENT ON TABLE ${schema}.${table}` : match;
    },
  );
  out = out.replace(
    /CREATE\s+(UNIQUE\s+)?INDEX\s+IF\s+NOT\s+EXISTS\s+([a-zA-Z_][\w]*)\s+ON\s+([a-zA-Z_][\w]*)(?!\.)/gi,
    (match, unique: string | undefined, index: string, table: string) => {
      const schema = schemaOf(table);
      return schema
        ? `CREATE ${unique || ''}INDEX IF NOT EXISTS ${index} ON ${schema}.${table}`
        : match;
    },
  );
  return out;
}
