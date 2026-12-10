// 一次性迁移脚本：把 public 下的存量表按归属迁入 biz / platform / bi Schema。
//
// 用法（apps/api/ 目录下）：
//   DATABASE_URL=postgresql://aeolus:密码@localhost:5432/aeolus node scripts/migrate-pg-schemas.mjs
// 未传 DATABASE_URL 时自动读取仓库根 .env 或 apps/api/.env。
//
// 幂等：目标 Schema 已存在同名表时跳过；public 与目标同时存在时只告警，不自动删除。
// 新增表后请把表名加入对应清单，再运行本脚本。
import { existsSync, readFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import pg from 'pg';

const __dirname = dirname(fileURLToPath(import.meta.url));
const API_DIR = resolve(__dirname, '..');
const ROOT_DIR = resolve(API_DIR, '..', '..');
const SEARCH_PATH = 'biz,platform,bi,public';
const SCHEMAS = ['biz', 'platform', 'bi'];

const TABLES = {
  biz: [
    'delivery_realtime',
    'delivery_history',
    'delivery_history_meta',
    'delivery',
    'visit_history',
    'violation',
    'violation_realtime',
    'assessment_backfill_state',
    'im_contact_records',
    'im_contact_meta',
    'attend_period_feedback',
    'staff_roster',
    'position_dict',
    'rider_roster',
    'rider_employment_event',
    'rider_upstream_snapshot',
    'personnel_changes',
  ],
  platform: [
    'fetch_request',
    'fetch_pace_state',
    'fetch_user_credentials',
    'source_config',
    'source_config_history',
    'operation_log',
    'cron_list',
    'cron_item',
    'cron_run',
    'cron_kv',
    'task_job',
    'worker_heartbeat',
    'rbac_users',
    'rbac_roles',
    'rbac_policy',
    'rbac_sessions',
    'rbac_audit',
  ],
  bi: [
    'bi_datasource',
    'bi_dataset',
    'bi_field',
    'bi_relation',
    'bi_query',
    'bi_query_history',
    'bi_snippet',
    'bi_chart',
    'bi_dashboard',
    'bi_dashboard_version',
    'bi_alert_rule',
    'bi_alert_event',
    'bi_report',
    'bi_subscription',
    'bi_job',
    'bi_worker_heartbeat',
    'bi_permission',
    'bi_rls_rule',
    'bi_audit',
    'bi_cache',
    'bi_preagg_rule',
    'bi_preagg_result',
    'bi_lineage',
    'bi_verification',
    'bi_review',
    'bi_comment',
    'bi_chart_version',
    'bi_api_key',
    'bi_webhook',
    'bi_plugin',
    'bi_nl_query',
    'bi_ai_agent',
    'bi_ai_setting',
  ],
};

function readEnvFile(path) {
  if (!existsSync(path)) return null;
  try {
    const text = readFileSync(path, 'utf8');
    const line = text.split(/\r?\n/).find((l) => l.trim().startsWith('DATABASE_URL='));
    if (!line) return null;
    return line.trim().slice('DATABASE_URL='.length).trim().replace(/^['"]|['"]$/g, '');
  } catch {
    return null;
  }
}

const databaseUrl = process.env.DATABASE_URL
  || readEnvFile(resolve(ROOT_DIR, '.env'))
  || readEnvFile(resolve(API_DIR, '.env'));

if (!databaseUrl) {
  console.error('[schema-migrate] 缺少 DATABASE_URL，退出。');
  process.exit(2);
}

const client = new pg.Client({
  connectionString: databaseUrl,
  options: `-c search_path=${SEARCH_PATH}`,
});

async function existsIn(schema, name) {
  const res = await client.query(
    'SELECT 1 FROM information_schema.tables WHERE table_schema = $1 AND table_name = $2',
    [schema, name],
  );
  return res.rowCount > 0;
}

let moved = 0;
let skipped = 0;
const missingNames = [];
const conflicts = [];

try {
  await client.connect();
  await client.query('BEGIN');

  for (const schema of SCHEMAS) {
    await client.query(`CREATE SCHEMA IF NOT EXISTS ${schema}`);
  }

  for (const [schema, names] of Object.entries(TABLES)) {
    for (const name of names) {
      const targetExists = await existsIn(schema, name);
      const publicExists = await existsIn('public', name);
      if (targetExists && publicExists) conflicts.push(`${name}: public + ${schema}`);
      if (targetExists) {
        skipped += 1;
        continue;
      }
      if (!publicExists) {
        missingNames.push(`${schema}.${name}`);
        continue;
      }
      await client.query(`ALTER TABLE public."${name}" SET SCHEMA ${schema}`);
      moved += 1;
    }
  }

  await client.query('COMMIT');
  console.log(`[schema-migrate] 完成：moved=${moved} skipped=${skipped} missing=${missingNames.length} conflicts=${conflicts.length}`);
  if (conflicts.length) {
    console.warn('[schema-migrate] 同名表同时存在，已保留两边、未自动删除：');
    for (const item of conflicts) console.warn(`  - ${item}`);
  }
  if (missingNames.length) {
    console.log('[schema-migrate] 尚未创建的表（首次运行时由应用 DDL 创建，后续再迁移）：');
    for (const name of missingNames) console.log(`  - ${name}`);
  }
} catch (e) {
  await client.query('ROLLBACK').catch(() => undefined);
  console.error('[schema-migrate] 失败：', e.message);
  process.exitCode = 1;
} finally {
  await client.end();
}
