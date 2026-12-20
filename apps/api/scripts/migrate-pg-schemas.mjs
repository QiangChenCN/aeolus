// 一次性迁移脚本：把 public 下的存量表按归属迁入 biz / platform / bi Schema。
//
// 用法（apps/api/ 目录下）：
//   DATABASE_URL=postgresql://aeolus:密码@localhost:5432/aeolus node scripts/migrate-pg-schemas.mjs
// 未传 DATABASE_URL 时自动读取仓库根 .env 或 apps/api/.env。
//
// 幂等：目标 Schema 已存在同名表时，若目标为空且 public 有数据，会按共同列把数据复制过去；
// 目标已有数据时不覆盖，只告警。每次执行都会把各表的自增序列同步到 MAX(id)，
// 因此重复运行本脚本可修复「历史迁移复制了 id 列但没推进序列」导致的主键冲突。
// 迁移完成后 public 同名表需人工核对后再删除。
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
    'personnel_changes',
    'attendance_realtime',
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
    'bot_event_log',
    'bot_tool_call',
    'bot_reminder',
    'bot_pipeline',
    'bot_session',
    'bot_message',
    'bot_llm_call',
    'bot_error',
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

async function countIn(schema, name) {
  const res = await client.query(`SELECT count(*)::int AS n FROM "${schema}"."${name}"`);
  return res.rows[0].n;
}

async function columnsIn(schema, name) {
  const res = await client.query(
    `SELECT column_name FROM information_schema.columns
      WHERE table_schema = $1 AND table_name = $2 ORDER BY ordinal_position`,
    [schema, name],
  );
  return res.rows.map((r) => r.column_name);
}

async function copyFromPublicIfEmpty(schema, name) {
  if ((await countIn(schema, name)) > 0) return false;
  const sourceCount = await countIn('public', name);
  if (sourceCount === 0) return false;
  const targetCols = await columnsIn(schema, name);
  const sourceCols = await columnsIn('public', name);
  const cols = targetCols.filter((c) => sourceCols.includes(c));
  if (!cols.length) throw new Error(`${name}: public 与目标表没有可比列`);
  const quoted = cols.map((c) => `"${c}"`).join(', ');
  await client.query(`INSERT INTO "${schema}"."${name}" (${quoted}) SELECT ${quoted} FROM public."${name}"`);
  const targetCount = await countIn(schema, name);
  if (targetCount !== sourceCount) {
    throw new Error(`${name}: 复制后行数不一致 target=${targetCount} source=${sourceCount}`);
  }
  return true;
}

/**
 * 把带自增列（SERIAL / IDENTITY）的序列推进到表内最大值。
 *
 * 为什么需要：copyFromPublicIfEmpty / mergeBizInto 显式 INSERT 了 id 列，
 * 但显式赋值不会推进 SERIAL 序列。新表序列仍停在 1，后续业务 INSERT
 * 就会撞上已复制进来的主键（典型报错 duplicate key ... violation_realtime_pkey）。
 *
 * 幂等：仅当序列落后于 MAX(id) 时才 setval，避免序列回退；空表设为 1 且 is_called=false。
 */
async function syncSequences(schema, name) {
  const colRes = await client.query(
    `SELECT column_name FROM information_schema.columns
      WHERE table_schema=$1 AND table_name=$2
        AND (column_default LIKE 'nextval(%' OR is_identity='YES')`,
    [schema, name],
  );
  for (const { column_name: column } of colRes.rows) {
    const seqRes = await client.query(
      'SELECT pg_get_serial_sequence($1,$2) AS seq',
      [`${schema}.${name}`, column],
    );
    const seq = seqRes.rows[0]?.seq;
    if (!seq) continue;
    const qcol = `"${String(column).replace(/"/g, '""')}"`;
    await client.query(
      `WITH m AS (
         SELECT COALESCE(MAX(${qcol}),0)::bigint AS n FROM "${schema}"."${name}"
       )
       SELECT setval($1::regclass, GREATEST(m.n,1), m.n > 0)
         FROM m
        WHERE pg_sequence_last_value($1::regclass) IS NULL
           OR pg_sequence_last_value($1::regclass) < m.n`,
      [seq],
    );
  }
}

async function primaryKeyIn(schema, name) {
  const res = await client.query(
    `SELECT kcu.column_name
       FROM information_schema.table_constraints tc
       JOIN information_schema.key_column_usage kcu
         ON tc.constraint_name = kcu.constraint_name
        AND tc.table_schema = kcu.table_schema
      WHERE tc.table_schema = $1 AND tc.table_name = $2
        AND tc.constraint_type = 'PRIMARY KEY'
      ORDER BY kcu.ordinal_position`,
    [schema, name],
  );
  return res.rows.map((r) => r.column_name);
}

async function mergeBizInto(schema, name) {
  const sourceCount = await countIn('biz', name);
  if (sourceCount === 0) return false;
  if (!(await existsIn(schema, name))) throw new Error(`${schema}.${name} 不存在，无法合并 biz 影子表`);
  const targetCols = await columnsIn(schema, name);
  const sourceCols = await columnsIn('biz', name);
  const cols = targetCols.filter((c) => sourceCols.includes(c));
  if (!cols.length) throw new Error(`${name}: biz 与目标表没有可比列`);
  const quoted = cols.map((c) => `"${c}"`).join(', ');
  const pk = (await primaryKeyIn(schema, name)).filter((c) => cols.includes(c));
  const sql = pk.length
    ? `INSERT INTO "${schema}"."${name}" (${quoted}) SELECT ${quoted} FROM biz."${name}" ON CONFLICT (${pk.map((c) => `"${c}"`).join(', ')}) DO NOTHING`
    : `INSERT INTO "${schema}"."${name}" (${quoted}) SELECT ${quoted} FROM biz."${name}" EXCEPT SELECT ${quoted} FROM "${schema}"."${name}"`;
  await client.query(sql);
  return true;
}

let moved = 0;
let skipped = 0;
const copiedNames = [];
const shadowDropped = [];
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
      // 新后端先启动时会在 search_path 第一位的 biz 里建出同名系统/BI 表，
      // 这些影子表会遮蔽 platform/bi 中的真实表。先把影子表数据合并回目标，再清理。
      if (schema !== 'biz' && await existsIn('biz', name)) {
        try {
          const merged = await mergeBizInto(schema, name);
          await client.query(`DROP TABLE biz."${name}" CASCADE`);
          shadowDropped.push(`biz.${name} -> ${schema}${merged ? ' (merged)' : ''}`);
        } catch (e) {
          conflicts.push(`${name}: biz 影子表合并失败：${e.message}`);
        }
      }

      const targetExists = await existsIn(schema, name);
      const publicExists = await existsIn('public', name);
      if (targetExists && publicExists) {
        try {
          if (await copyFromPublicIfEmpty(schema, name)) copiedNames.push(`${schema}.${name}`);
          else conflicts.push(`${name}: public + ${schema}（目标非空或 public 无数据，未覆盖）`);
        } catch (e) {
          conflicts.push(`${name}: public + ${schema}（复制失败：${e.message}）`);
        }
      }
      if (targetExists) {
        // 目标表已存在（含本次刚从 public 复制 / 合并 biz 影子表）：同步自增序列，
        // 修复「显式 INSERT id 后序列未推进」导致的后续写入主键冲突。幂等，可重复执行。
        try {
          await syncSequences(schema, name);
        } catch (e) {
          conflicts.push(`${schema}.${name}：自增序列同步失败：${e.message}`);
        }
        skipped += 1;
        continue;
      }
      if (!publicExists) {
        missingNames.push(`${schema}.${name}`);
        continue;
      }
      await client.query(`ALTER TABLE public."${name}" SET SCHEMA ${schema}`);
      // SET SCHEMA 会把序列一起搬到目标 schema，id 值连续，但保险起见仍同步一次。
      try {
        await syncSequences(schema, name);
      } catch (e) {
        conflicts.push(`${schema}.${name}：自增序列同步失败：${e.message}`);
      }
      moved += 1;
    }
  }

  await client.query('COMMIT');
  console.log(`[schema-migrate] 完成：moved=${moved} skipped=${skipped} copied=${copiedNames.length} shadowDropped=${shadowDropped.length} missing=${missingNames.length} unresolved=${conflicts.length}`);
  if (shadowDropped.length) {
    console.log('[schema-migrate] 已清理 biz 中的空影子表：');
    for (const name of shadowDropped) console.log(`  - ${name}`);
  }
  if (copiedNames.length) {
    console.log('[schema-migrate] 已从 public 复制到目标 Schema（public 原表保留待核对）：');
    for (const name of copiedNames) console.log(`  - ${name}`);
  }
  if (conflicts.length) {
    console.warn('[schema-migrate] 未能自动处理，请人工核对：');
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
