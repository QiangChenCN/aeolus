import { Injectable, Logger, OnModuleInit } from '@nestjs/common';
import {
  KNIGHT_API_KEY_OVERRIDES,
  KNIGHT_COLUMNS,
  KNIGHT_FIELD_LABELS,
  KNIGHT_LOCAL_FIELDS,
  knightDbColumn,
} from '@aeolus/shared';
import { BizError } from '../../common/biz.error.js';
import { beijingNowStr, escapeLike, maskIdNumber, str } from '../../common/format.util.js';
import { PgService } from '../pg/pg.service.js';
import { readKnownTeams } from '../../infra/fetch/sources/teams-fetch.service.js';
import { RiderEmploymentHistoryService } from './rider-employment-history.service.js';

/**
 * rider_roster：本地维护的骑手名册表（不接入上游取数）。
 *
 * 旧花名册列（name/team_id/status/work_type/note/last_seen 等）不再存在；
 * 列与字段 key camelCase → snake_case 一一对应，另加 updated_at 记录本表写入时间。
 * 数据只来自手动新增/编辑与 CSV 导入；离职原因 dimission_message 与证件类型均为本地维护字段。
 * 启动时检测到旧结构会一次性迁移：能映射的字段尽量带过来，不能映射的旧列丢弃。
 */
const FIELDS = Object.keys(KNIGHT_FIELD_LABELS);
const DB_TO_FIELD = new Map(FIELDS.map((k) => [knightDbColumn(k), k]));
const DETAIL_COLS = [...new Set(FIELDS.map(knightDbColumn))];
const REFRESHED = 'updated_at';
/** 字段列 + 写入时间列。 */
const ALL_COLS = [...DETAIL_COLS, REFRESHED];
/** 本地人工维护列（定义收口在 @aeolus/shared）。 */
const LOCAL_FIELDS = KNIGHT_LOCAL_FIELDS;
const LOCAL_COLS = LOCAL_FIELDS.map((f) => f.col);
const TABLE_COLS = [...ALL_COLS, ...LOCAL_COLS];
/** 真正按 PostgreSQL DATE 存储的列。 */
const DATE_COLS = new Set([
  'entry_date', 'leave_date', 'pre_leave_date', 'apply_date', 'delete_account_date', 'transfer_date',
]);
/** 参与字段变更留痕的业务列（排除主键 knight_id 与元数据 updated_at）。 */
const AUDIT_COLS = [...DETAIL_COLS, ...LOCAL_COLS].filter((c) => c !== 'knight_id');
/** 敏感字段只记录「有变更」，不把明文写进事件表。 */
const SENSITIVE_COLS = new Set(['id_number', 'settlement_price']);
/** DB 列名 → 中文标签，供历史事件面板展示变更字段名。 */
const COL_LABELS = new Map<string, string>([
  ...Object.entries(KNIGHT_FIELD_LABELS).map(([k, label]) => [knightDbColumn(k), label] as const),
  ...LOCAL_FIELDS.map((f) => [f.col, f.label] as const),
]);
const apiKey = (field: string) => KNIGHT_API_KEY_OVERRIDES[field] || field;

const colDef = (c: string) =>
  c === 'knight_id'
    ? 'knight_id TEXT PRIMARY KEY'
    : DATE_COLS.has(c)
      ? `${c} DATE`
      : `${c} TEXT DEFAULT ''`;
const CREATE_SQL = `CREATE TABLE IF NOT EXISTS rider_roster (
  ${TABLE_COLS.map(colDef).join(',\n  ')}
)`;
const LOCAL_MIGRATE = LOCAL_COLS
  .map((c) => DATE_COLS.has(c)
    ? `ALTER TABLE rider_roster ADD COLUMN IF NOT EXISTS ${c} DATE;`
    : `ALTER TABLE rider_roster ADD COLUMN IF NOT EXISTS ${c} TEXT DEFAULT '';`)
  .join('\n');
const INDEX_SQL = `
CREATE INDEX IF NOT EXISTS idx_rider_roster_department ON rider_roster(department_id);
CREATE INDEX IF NOT EXISTS idx_rider_roster_staff_name ON rider_roster(staff_name);
CREATE INDEX IF NOT EXISTS idx_rider_roster_work_status ON rider_roster(work_status);
CREATE INDEX IF NOT EXISTS idx_rider_roster_updated ON rider_roster(updated_at);
COMMENT ON TABLE rider_roster IS '骑手花名册';
`;

/** 有效在职状态：填了离职但没填实际离职日期，仍算在职。 */
const EFFECTIVE_WORK_STATUS = `CASE WHEN work_status = '2' AND leave_date IS NULL THEN '1' ELSE work_status END`;

const SELECT_COLS = [
  ...FIELDS.flatMap((k) => {
    const col = knightDbColumn(k);
    // 证件号默认只下发脱敏值；原始值用内部别名取出后即剥离，完整值仅走 /riders/id-number。
    if (k === 'idNumber') return ['id_number AS "_idNumberRaw"', `'' AS "idNumber"`];
    const expr = k === 'workStatus'
      ? EFFECTIVE_WORK_STATUS
      : DATE_COLS.has(col) ? `${col}::text` : col;
    return [`${expr} AS "${apiKey(k)}"`];
  }),
  `${REFRESHED} AS "refreshedAt"`,
  ...LOCAL_FIELDS.map((f) => f.key === 'settlementPrice'
    ? `'' AS "settlementPrice",
       CASE WHEN settlement_price IS NOT NULL AND settlement_price <> '' THEN true ELSE false END AS "hasSettlementPrice"`
    : `${DATE_COLS.has(f.col) ? `${f.col}::text` : f.col} AS "${f.key}"`),
].join(', ');
const COLUMNS = [
  ...KNIGHT_COLUMNS.map((c) => ({ ...c, key: apiKey(c.key) })),
  { key: 'refreshedAt', label: '更新时间' },
  ...LOCAL_FIELDS.map((f) => ({ key: f.key, label: f.label })),
];

function raw(v: unknown): string {
  return v === undefined || v === null ? '' : String(v);
}

/** PG DATE 读出来是本地零点 Date，按本地年月日格式化，避免 String(Date) 错位。 */
function ymd(v: unknown): string {
  if (v instanceof Date && !Number.isNaN(v.getTime())) {
    const p = (n: number) => String(n).padStart(2, '0');
    return `${v.getFullYear()}-${p(v.getMonth() + 1)}-${p(v.getDate())}`;
  }
  return str(v).slice(0, 10);
}

/** 日期列空字符串写 NULL；其余列保持空字符串。 */
function dbVal(col: string, v: unknown): string | null {
  const s = raw(v);
  return DATE_COLS.has(col) && !s ? null : s;
}

/** 对外日期字段（entryDate/leaveDate）归一化回上游字段名。 */
function pickField(data: Record<string, unknown>, field: string): unknown {
  const alias = apiKey(field);
  return data[field] !== undefined ? data[field] : data[alias];
}

/** 站点名称兜底：忽略误当成名称的站点 ID，按风神站点目录落盘解析真实名称。 */
function resolveDeptName(deptId: string, provided: unknown): string {
  const name = str(provided);
  if (name && name !== deptId) return name;
  return readKnownTeams().find((t) => String(t.id) === deptId)?.name || name || deptId;
}

interface FieldChange {
  field: string; label: string; oldValue: string; newValue: string; sensitive?: boolean;
}

/** 只取实际落库值发生变化的业务列；敏感字段只标记变更、不记明文。 */
function diffChanges(
  existing: Record<string, string>,
  fields: Record<string, string | null>,
): FieldChange[] {
  const changes: FieldChange[] = [];
  for (const col of AUDIT_COLS) {
    if (fields[col] === undefined) continue;
    const oldValue = DATE_COLS.has(col) ? ymd(existing[col]) : str(existing[col]);
    const newValue = DATE_COLS.has(col) ? ymd(fields[col]) : str(fields[col]);
    if (oldValue === newValue) continue;
    const sensitive = SENSITIVE_COLS.has(col);
    changes.push({
      field: col,
      label: COL_LABELS.get(col) || col,
      oldValue: sensitive ? '***' : oldValue,
      newValue: sensitive ? '***' : newValue,
      ...(sensitive ? { sensitive: true } : {}),
    });
  }
  return changes;
}

@Injectable()
export class RiderRosterDetailStoreService implements OnModuleInit {
  private readonly logger = new Logger(RiderRosterDetailStoreService.name);
  private tableReady = false;

  constructor(
    private readonly pg: PgService,
    private readonly history: RiderEmploymentHistoryService,
  ) {}

  async onModuleInit(): Promise<void> {
    try {
      const rows = await this.pg.query<{ column_name: string; data_type: string }>(
        `SELECT column_name, data_type FROM information_schema.columns WHERE table_name = 'rider_roster'`,
      );
      const cols = new Set((rows || []).map((r) => r.column_name));
      const types = new Map((rows || []).map((r) => [r.column_name, r.data_type] as const));
      let legacyMigrated = false;
      if (cols.has('status')) {
        await this.migrateLegacy();
        legacyMigrated = true;
      } else if (cols.has('refreshed_at')) await this.renameUpdatedColumns();
      if (!legacyMigrated) {
        if (cols.has('entry_time')) await this.migrateDateColumn('entry_time', 'entry_date');
        if (cols.has('leave_time')) await this.migrateDateColumn('leave_time', 'leave_date');
        for (const col of ['entry_date', 'leave_date', 'pre_leave_date', 'apply_date', 'delete_account_date', 'transfer_date']) {
          if (types.get(col) === 'text') await this.convertDateColumn(col);
        }
      }
      if (cols.has('rider_source') && !cols.has('entry_source')) {
        await this.pg.query('ALTER TABLE rider_roster RENAME COLUMN rider_source TO entry_source');
      }
      await this.pg.query(CREATE_SQL);
      // created_at（创建时间）为历史遗留列：值来自旧上游毫秒时间戳，新流程不再写入也不展示，
      // 字段定义已从字段字典移除，这里同步把库里的残留列删掉。
      await this.pg.query('ALTER TABLE rider_roster DROP COLUMN IF EXISTS created_at');
      await this.pg.query(LOCAL_MIGRATE);
      await this.pg.query(INDEX_SQL);
      this.tableReady = true;
      await this.history.ensureSchemaAndBackfill();
    } catch (e) {
      this.logger.warn(`rider_roster 初始化失败：${(e as Error).message}`);
    }
  }

  /** 一次性改名（旧结构）：本表 refreshed_at → updated_at。上游 updated_at 已废弃删除。 */
  private async renameUpdatedColumns(): Promise<void> {
    this.logger.warn('检测到 refreshed_at 列，正在更名为 updated_at');
    await this.pg.query('ALTER TABLE rider_roster DROP COLUMN IF EXISTS upstream_updated_at');
    await this.pg.query('ALTER TABLE rider_roster RENAME COLUMN refreshed_at TO updated_at');
  }

  private async migrateDateColumn(from: string, to: string): Promise<void> {
    this.logger.warn(`检测到 ${from} 列，正在更名为 ${to} 并转为 DATE`);
    await this.pg.query(`ALTER TABLE rider_roster RENAME COLUMN ${from} TO ${to}`);
    await this.convertDateColumn(to);
  }

  private async convertDateColumn(col: string): Promise<void> {
    await this.pg.query(`ALTER TABLE rider_roster ALTER COLUMN ${col} DROP DEFAULT`);
    await this.pg.query(
      `ALTER TABLE rider_roster ALTER COLUMN ${col} TYPE DATE
       USING CASE WHEN ${col} ~ '^\\d{4}-\\d{2}-\\d{2}' THEN left(${col}, 10)::date ELSE NULL END`,
    );
  }

  /** 一次性迁移：旧表 → 新结构。旧 note/work_type/last_seen 等无对应列，丢弃。 */
  private async migrateLegacy(): Promise<void> {
    this.logger.warn('检测到旧版 rider_roster 结构，正在按骑手明细字段重建表');
    await this.pg.query(`DROP TABLE IF EXISTS rider_roster_new`);
    await this.pg.query(CREATE_SQL.replace('rider_roster', 'rider_roster_new'));
    await this.pg.query(`
      INSERT INTO rider_roster_new
        (knight_id, staff_name, mobile, department_id, department_name,
         work_status, entry_date, leave_date, updated_at)
      SELECT knight_id, name, mobile, team_id, team_name,
             CASE status WHEN 'quit' THEN '2' ELSE '1' END,
             CASE WHEN hired_at ~ '^\\d{4}-\\d{2}-\\d{2}' THEN left(hired_at, 10)::date ELSE NULL END,
             CASE WHEN left_at ~ '^\\d{4}-\\d{2}-\\d{2}' THEN left(left_at, 10)::date ELSE NULL END,
             ''
      FROM rider_roster
      WHERE knight_id IS NOT NULL AND knight_id <> ''
      ON CONFLICT (knight_id) DO NOTHING
    `);
    await this.pg.query('DROP TABLE rider_roster');
    await this.pg.query('ALTER TABLE rider_roster_new RENAME TO rider_roster');
  }

  private assertReady(): void {
    if (!this.tableReady) throw new Error('rider_roster 不可用（PostgreSQL 未配置或初始化失败）');
  }

  /**
   * 手动新增入职：先按入离职历史事件判定骑手状态。
   * 在职 → 拒绝重复入职；离职 → 按复职更新；无历史 → 全新入职。
   */
  async create(data: Record<string, unknown>, allowed: Set<string> | null = null, actor = '') {
    this.assertReady();
    const knightId = str(data.knightId ?? data.knight_id);
    const staffName = str(data.staffName ?? data.staff_name);
    const departmentId = str(data.departmentId ?? data.department_id);
    if (!knightId) throw new BizError('骑手ID不能为空');
    if (!staffName) throw new BizError('骑手姓名不能为空');
    if (allowed && departmentId && !allowed.has(departmentId)) {
      throw new BizError('该站点不在你的数据权限范围内');
    }

    // 事件流是事实源；没有事件时退回当前态，兼容历史回填缺入职日期的老骑手。
    const histStatus = await this.history.currentStatus(knightId);
    const existing = await this.pg.queryOne<{ work_status: string; leave_date: Date | string | null }>(
      'SELECT work_status, leave_date FROM rider_roster WHERE knight_id = $1',
      [knightId],
    );
    let status: 'active' | 'left' | 'none';
    if (histStatus !== 'none') status = histStatus;
    else if (!existing) status = 'none';
    else status = str(existing.work_status) === '2' && existing.leave_date ? 'left' : 'active';

    if (status === 'active') throw new BizError(`骑手 ${knightId} 当前在职，不能重复入职`);

    if (status === 'left') {
      if (existing) {
        // 已有离职记录：复用编辑路径，2→1 会自动追加 rehire 事件并清空离职字段。
        const r = await this.update(
          {
            ...data,
            knightId,
            staffName,
            workStatus: '1',
            entryDate: str(data.entryDate ?? data.entry_date) || beijingNowStr().slice(0, 10),
            leaveDate: '',
            applyDate: '',
            preLeaveDate: '',
            dimissionMessage: '',
            deleteAccountDate: '',
            deleteOperator: '',
          },
          allowed,
          actor,
        );
        return { ...r, mode: 'rehire' as const };
      }
      // 历史里有离职事件但当前态已无记录：补建在职记录，事件按复职记。
      const values = this.createValues(data, knightId, staffName, departmentId);
      return this.pg.tx(async (client) => {
        await this.insertRow(client, values);
        await this.history.append(client, {
          knightId,
          eventType: 'rehire',
          effectiveFrom: ymd(values.entry_date) || str(values[REFRESHED]).slice(0, 10),
          payload: { staffName, departmentId, departmentName: str(values.department_name) },
          actor,
          source: 'manual',
        });
        return { ok: true as const, knightId, mode: 'rehire' as const };
      });
    }

    // 无历史：全新入职，当前态与 entry 事件在同一事务写入。
    const values = this.createValues(data, knightId, staffName, departmentId);
    return this.pg.tx(async (client) => {
      const dup = await client.query('SELECT knight_id FROM rider_roster WHERE knight_id = $1', [knightId]);
      if (dup.rows.length) throw new BizError(`骑手ID ${knightId} 已存在`);
      await this.insertRow(client, values);
      await this.history.append(client, {
        knightId,
        eventType: 'entry',
        effectiveFrom: ymd(values.entry_date) || str(values[REFRESHED]).slice(0, 10),
        payload: { staffName, departmentId, departmentName: str(values.department_name) },
        actor,
        source: 'manual',
      });
      return { ok: true as const, knightId, mode: 'create' as const };
    });
  }

  /** 汇总新增/复职补建所需的当前态字段。 */
  private createValues(
    data: Record<string, unknown>,
    knightId: string,
    staffName: string,
    departmentId: string,
  ): Record<string, string | null> {
    const values: Record<string, string | null> = {};
    for (const [col, field] of DB_TO_FIELD) values[col] = dbVal(col, pickField(data, field));
    values.knight_id = knightId;
    values.staff_name = staffName;
    values.department_id = departmentId;
    values.department_name = resolveDeptName(departmentId, data.departmentName ?? data.department_name);
    values.work_status = '1';
    values[REFRESHED] = beijingNowStr();
    for (const f of LOCAL_FIELDS) values[f.col] = dbVal(f.col, data[f.key]);
    // 证件类型录入默认「身份证」（API 直连/CSV 导入未带该字段时兜底）。
    if (!str(values.id_type)) values.id_type = '身份证';
    return values;
  }

  /** 整行写入 rider_roster（全新入职与复职补建共用）。 */
  private async insertRow(
    client: import('pg').PoolClient,
    values: Record<string, string | null>,
  ): Promise<void> {
    await client.query(
      `INSERT INTO rider_roster (${TABLE_COLS.join(', ')})
       VALUES (${TABLE_COLS.map((_, i) => `$${i + 1}`).join(', ')})`,
      TABLE_COLS.map((c) => values[c] ?? (DATE_COLS.has(c) ? null : '')),
    );
  }

  /** 手动编辑：当前态更新与生命周期事件在同一事务写入。 */
  async update(data: Record<string, unknown>, allowed: Set<string> | null = null, actor = '') {
    this.assertReady();
    const knightId = str(data.knightId ?? data.knight_id);
    if (!knightId) throw new BizError('骑手ID不能为空');

    return this.pg.tx(async (client) => {
      const found = await client.query<Record<string, string>>(
        'SELECT * FROM rider_roster WHERE knight_id = $1',
        [knightId],
      );
      const existing = found.rows[0];
      if (!existing) throw new BizError('骑手不存在');
      const currentDept = str(existing.department_id);
      if (allowed && currentDept && !allowed.has(currentDept)) {
        throw new BizError('该站点不在你的数据权限范围内');
      }
      const deptProvided = data.departmentId !== undefined || data.department_id !== undefined;
      const nextDept = deptProvided ? str(data.departmentId ?? data.department_id) : currentDept;
      if (allowed && nextDept && !allowed.has(nextDept)) {
        throw new BizError('该站点不在你的数据权限范围内');
      }

      const fields: Record<string, string | null> = {};
      for (const [col, field] of DB_TO_FIELD) {
        const v = pickField(data, field);
        if (v !== undefined) fields[col] = dbVal(col, v);
      }
      const staffName = str(data.staffName ?? data.staff_name) || str(existing.staff_name);
      if (!staffName) throw new BizError('骑手姓名不能为空');
      fields.knight_id = knightId;
      fields.staff_name = staffName;
      fields.department_id = nextDept;
      fields.department_name = resolveDeptName(
        nextDept,
        deptProvided ? (data.departmentName ?? data.department_name) : str(existing.department_name),
      );

      if (data.workStatus !== undefined || data.work_status !== undefined) {
        const ws = str(data.workStatus ?? data.work_status);
        if (!['1', '2'].includes(ws)) throw new BizError('在职状态只能是 1 或 2');
        const leaveDate = str(pickField(data, 'leaveTime'));
        // 填了离职但没填实际离职日期：保留在职，申请/预离职日期照常记录。
        fields.work_status = ws === '2' && !leaveDate ? '1' : ws;
        if (fields.work_status === '1') fields.leave_date = null;
      }
      for (const f of LOCAL_FIELDS) {
        if (data[f.key] !== undefined) fields[f.col] = dbVal(f.col, data[f.key]);
      }
      // 落库更新与变更留痕共用同一份 diff：只写、只记实际发生变化的列。
      const changes = diffChanges(existing, fields);
      if (!changes.length) {
        return { ok: true as const, knightId, workStatus: str(fields.work_status || existing.work_status) };
      }
      fields[REFRESHED] = beijingNowStr();
      const cols = [...changes.map((c) => c.field), REFRESHED];
      await client.query(
        `UPDATE rider_roster SET ${cols.map((c, i) => `${c} = $${i + 2}`).join(', ')}
         WHERE knight_id = $1`,
        [knightId, ...cols.map((c) => fields[c] ?? (DATE_COLS.has(c) ? null : ''))],
      );
      await this.appendManualEvents(client, existing, fields, data, actor, changes);
      return { ok: true as const, knightId, workStatus: str(fields.work_status || existing.work_status) };
    });
  }

  /** 从新旧值差异推导人工操作产生的生命周期事件。 */
  private async appendManualEvents(
    client: import('pg').PoolClient,
    existing: Record<string, string>,
    fields: Record<string, string | null>,
    data: Record<string, unknown>,
    actor: string,
    changes: FieldChange[],
  ): Promise<void> {
    const kid = str(existing.knight_id);
    const dateVal = (col: string, fallback: string) =>
      fields[col] !== undefined ? ymd(fields[col]) : fallback;
    const old = {
      status: str(existing.work_status),
      entry: ymd(existing.entry_date),
      leave: ymd(existing.leave_date),
      apply: ymd(existing.apply_date),
      pre: ymd(existing.pre_leave_date),
      dept: str(existing.department_id),
      reason: str(existing.dimission_message),
    };
    const next = {
      status: fields.work_status !== undefined ? str(fields.work_status) : old.status,
      entry: dateVal('entry_date', old.entry),
      leave: dateVal('leave_date', old.leave),
      apply: dateVal('apply_date', old.apply),
      pre: dateVal('pre_leave_date', old.pre),
      dept: fields.department_id !== undefined ? str(fields.department_id) : old.dept,
      reason: fields.dimission_message !== undefined ? str(fields.dimission_message) : old.reason,
    };
    const base = {
      staffName: str(fields.staff_name || existing.staff_name),
      departmentId: next.dept,
      departmentName: str(fields.department_name || existing.department_name),
    };
    const now = beijingNowStr();
    const common = { knightId: kid, actor, source: 'manual' };

    if (next.status === '2' && old.status !== '2' && next.leave) {
      await this.history.append(client, {
        ...common, eventType: 'leave', effectiveFrom: next.leave,
        payload: { ...base, applyDate: next.apply, preLeaveDate: next.pre, dimissionMessage: next.reason },
      });
    }
    if (next.status === '1' && old.status === '2') {
      await this.history.append(client, {
        ...common, eventType: 'rehire',
        effectiveFrom: fields.entry_date !== undefined && next.entry ? next.entry : now.slice(0, 10),
        payload: base,
      });
    }
    if (next.status === '1' && !next.leave && (next.apply || next.pre)
      && (next.apply !== old.apply || next.pre !== old.pre)) {
      await this.history.append(client, {
        ...common, eventType: 'leave_apply', effectiveFrom: next.apply || next.pre,
        payload: { ...base, applyDate: next.apply, preLeaveDate: next.pre },
      });
    }
    if (next.dept && next.dept !== old.dept) {
      await this.history.append(client, {
        ...common, eventType: 'transfer',
        effectiveFrom: str(pickField(data, 'transferDate')).slice(0, 10) || now.slice(0, 10),
        payload: { ...base, fromDepartmentId: old.dept, toDepartmentId: next.dept },
      });
    }
    if (changes.length) {
      await this.history.append(client, {
        ...common, eventType: 'correction', effectiveFrom: now.slice(0, 10),
        payload: { ...base, changes },
      });
    }
  }

  /** 单独查看结算单价真实值（列表只返回打码占位）。 */
  async settlement(knightId: string, allowed: Set<string> | null = null) {
    this.assertReady();
    const kid = str(knightId);
    if (!kid) throw new BizError('骑手ID不能为空');
    const row = await this.pg.queryOne<{ department_id: string; settlement_price: string }>(
      'SELECT department_id, settlement_price FROM rider_roster WHERE knight_id = $1',
      [kid],
    );
    if (!row) throw new BizError('骑手不存在');
    if (allowed && str(row.department_id) && !allowed.has(str(row.department_id))) {
      throw new BizError('该站点不在你的数据权限范围内');
    }
    return { ok: true as const, knightId: kid, settlementPrice: str(row.settlement_price) };
  }

  /** 单独查看证件号完整值（列表只展示脱敏值时按需请求）。 */
  async idNumber(knightId: string, allowed: Set<string> | null = null) {
    this.assertReady();
    const kid = str(knightId);
    if (!kid) throw new BizError('骑手ID不能为空');
    const row = await this.pg.queryOne<{ department_id: string; id_number: string }>(
      'SELECT department_id, id_number FROM rider_roster WHERE knight_id = $1',
      [kid],
    );
    if (!row) throw new BizError('骑手不存在');
    if (allowed && str(row.department_id) && !allowed.has(str(row.department_id))) {
      throw new BizError('该站点不在你的数据权限范围内');
    }
    return { ok: true as const, knightId: kid, idNumber: str(row.id_number) };
  }

  /** 页面读库：筛选/权限/分页都在 SQL 层。 */
  async list(opts: {
    keyword?: string;
    team?: string;
    workStatus?: string;
    page?: number;
    pageSize?: number;
    allowed?: Set<string> | null;
  }) {
    this.assertReady();
    const where: string[] = [];
    const params: unknown[] = [];
    const kw = str(opts.keyword);
    if (kw) {
      params.push(`%${escapeLike(kw)}%`);
      const i = params.length;
      where.push(`(staff_name ILIKE $${i} OR knight_id ILIKE $${i} OR mobile ILIKE $${i})`);
    }
    const team = str(opts.team);
    if (team) {
      params.push(team);
      where.push(`department_id = $${params.length}`);
    }
    const workStatus = str(opts.workStatus);
    if (workStatus === '1') {
      // 在职：含已申请但未填实际离职日期的记录。
      where.push(`(work_status = '1' OR (work_status = '2' AND leave_date IS NULL))`);
    } else if (workStatus === 'applied') {
      where.push(`work_status = '1' AND leave_date IS NULL
                  AND (apply_date IS NOT NULL OR pre_leave_date IS NOT NULL)`);
    } else if (workStatus === '2') {
      where.push(`work_status = '2' AND leave_date IS NOT NULL`);
    } else if (workStatus) {
      params.push(workStatus);
      where.push(`work_status = $${params.length}`);
    }
    const allowed = opts.allowed || null;
    if (allowed && allowed.size === 0) {
      return { ok: true as const, total: 0, page: 1, pageSize: 50, rows: [], columns: COLUMNS };
    }
    if (allowed) {
      params.push([...allowed]);
      where.push(`department_id = ANY($${params.length})`);
    }
    const whereSql = where.length ? 'WHERE ' + where.join(' AND ') : '';
    const entryOrder = `entry_date DESC NULLS LAST,
         CASE WHEN knight_id ~ '^\\d+$' THEN knight_id::bigint END DESC NULLS LAST,
         knight_id DESC`;
    const orderBy = workStatus === '2'
      ? 'leave_date DESC NULLS LAST, department_name, staff_name'
      : workStatus === '1' || workStatus === 'applied' || !workStatus
        ? entryOrder
        : 'department_name, staff_name';
    const page = Math.max(1, Number(opts.page) || 1);
    const pageSize = Math.min(500, Math.max(1, Number(opts.pageSize) || 50));
    params.push(pageSize, (page - 1) * pageSize);

    const [rows, cnt] = await Promise.all([
      this.pg.query<Record<string, unknown>>(
        `SELECT ${SELECT_COLS} FROM rider_roster ${whereSql}
         ORDER BY ${orderBy} LIMIT $${params.length - 1} OFFSET $${params.length}`,
        params,
      ),
      this.pg.queryOne<{ cnt: string }>(
        `SELECT count(*)::text cnt FROM rider_roster ${whereSql}`,
        params.slice(0, params.length - 2),
      ),
    ]);
    const maskedRows = (rows || []).map(({ _idNumberRaw, ...row }) => ({
      ...row,
      idNumber: maskIdNumber(str(_idNumberRaw)),
    }));
    return { ok: true as const, total: Number(cnt?.cnt || 0), page, pageSize, rows: maskedRows, columns: COLUMNS };
  }
}
