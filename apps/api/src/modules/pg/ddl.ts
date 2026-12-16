/**
 * 共享表的唯一 DDL 来源。
 *
 * 背景：同一次迁移把 `delivery_realtime` / `violation` / `violation_realtime` / `cron_kv`
 * 交给多个看板/进程各自 `OnModuleInit` 建表（CREATE TABLE IF NOT EXISTS 幂等）。
 * 过去每个写入方各抄一份，且索引定义不一致（有的带 idx_、有的不带），
 * 导致最终表结构取决于哪个模块先初始化 —— 改为集中在此处定义，所有方 import。
 *
 * 约定：
 *  · 只收录「被 ≥2 处建表」的共享表；各模块独占表仍就近定义在本模块。
 *  · 片段同时包含索引，任一模块先初始化都能得到完整结构（IF NOT EXISTS 幂等）。
 *  · 表名/索引归属仍由 schema-map.ts 的 qualifyDdl() 自动加 Schema 前缀。
 */

/** 实时运单明细（配送超时 / 运单明细 / 考核三看板共用）。 */
export const DDL_DELIVERY_REALTIME = `
CREATE TABLE IF NOT EXISTS delivery_realtime (
  id          SERIAL PRIMARY KEY,
  stat_date   TEXT NOT NULL,
  team_id     TEXT NOT NULL,
  order_no    TEXT NOT NULL,
  raw_json    TEXT NOT NULL,
  created_at  TEXT,
  UNIQUE(stat_date, order_no));
CREATE INDEX IF NOT EXISTS idx_delivery_realtime_date_team ON delivery_realtime(stat_date, team_id);
COMMENT ON TABLE delivery_realtime IS '实时运单明细';
`;

/** 违规处罚实时明细（违规处罚看板 / 考核看板共用）。 */
export const DDL_VIOLATION_REALTIME = `
CREATE TABLE IF NOT EXISTS violation_realtime (
  id            SERIAL PRIMARY KEY,
  stat_date     TEXT NOT NULL,
  violation_no  TEXT NOT NULL,
  raw_json      TEXT NOT NULL,
  created_at    TEXT,
  UNIQUE(stat_date, violation_no));
CREATE INDEX IF NOT EXISTS idx_violation_realtime_date ON violation_realtime(stat_date);
COMMENT ON TABLE violation_realtime IS '违规处罚实时明细';
`;

/** 违规处罚历史明细（违规处罚看板 / 考核看板共用）。 */
export const DDL_VIOLATION = `
CREATE TABLE IF NOT EXISTS violation (
  id           SERIAL PRIMARY KEY,
  stat_date    TEXT NOT NULL,
  violation_no TEXT NOT NULL,
  raw_json     TEXT NOT NULL,
  created_at   TEXT,
  UNIQUE(stat_date, violation_no));
CREATE INDEX IF NOT EXISTS idx_violation_date ON violation(stat_date);
COMMENT ON TABLE violation IS '违规处罚明细';
`;

/**
 * 实时考勤快照一行一个（站点 × 日期）。
 *
 * 写入语义固定为「清空重写」：先 DELETE 同 stat_date/team_id 的旧快照，再 INSERT 新快照，
 * 由 AttendanceRealtimeStoreService 在单个事务中完成，不保留历史版本。
 * payload 原样保存 {tc, rows, fetched_at}，任何消费方取到的都是同一次取数的完整快照。
 */
export const DDL_ATTENDANCE_REALTIME = `
CREATE TABLE IF NOT EXISTS attendance_realtime (
  id           BIGSERIAL PRIMARY KEY,
  stat_date    TEXT NOT NULL,
  team_id      TEXT NOT NULL,
  tc           INTEGER,
  fetched_at   TEXT,
  rider_count  INTEGER NOT NULL DEFAULT 0,
  payload      JSONB NOT NULL,
  created_at   TEXT,
  UNIQUE(stat_date, team_id));
CREATE INDEX IF NOT EXISTS idx_attendance_realtime_date ON attendance_realtime(stat_date);
COMMENT ON TABLE attendance_realtime IS '实时考勤明细';
`;

/** 通用 KV（CronStore 与 worker 进程的标准 raw 缓存共用；worker 不加载 CronModule）。 */
export const DDL_CRON_KV = `
CREATE TABLE IF NOT EXISTS cron_kv (
  key   TEXT PRIMARY KEY,
  value TEXT NOT NULL
);
`;
