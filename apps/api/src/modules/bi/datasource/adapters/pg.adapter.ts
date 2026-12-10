import { BizError } from '../../../../common/biz.error';
import { PgService } from '../../../pg/pg.service';
import {
  BiColumnMeta,
  BiDatasourceAdapter,
  BiPgConfig,
  BiTableMeta,
  BiTestResult,
  fieldLabel,
  isSafeIdentifier,
  suggestFieldKind,
} from '../bi-datasource-adapter';

/**
 * PostgreSQL 数据源适配器：复用 PgService 连接池，连接串只从后端 .env 读取。
 * 前端拿到的只有表/字段元数据，永远看不到连接串或密码。
 */
export class PgAdapter implements BiDatasourceAdapter {
  readonly type = 'postgresql' as const;

  constructor(
    private readonly pg: PgService,
    private readonly config: BiPgConfig,
  ) {}

  async test(): Promise<BiTestResult> {
    const started = Date.now();
    try {
      const row = await this.pg.queryOne<{ ok: number }>('SELECT 1 AS ok');
      return {
        ok: row?.ok === 1,
        message: row?.ok === 1 ? '连接正常' : '连接返回异常',
        elapsedMs: Date.now() - started,
      };
    } catch (e) {
      return { ok: false, message: (e as Error).message, elapsedMs: Date.now() - started };
    }
  }

  async listSchemas(): Promise<BiTableMeta[]> {
    const rows = await this.pg.query<{ table_name: string; table_type: string }>(
      `SELECT table_name, table_type
         FROM information_schema.tables
        WHERE table_schema = COALESCE($1, current_schema())
          AND table_name NOT LIKE $2
          AND table_type IN ('BASE TABLE', 'VIEW')
        ORDER BY table_name`,
      [this.config.schema ?? null, 'bi\\_%'],
    );
    const tables: BiTableMeta[] = [];
    for (const r of rows) {
      tables.push({
        name: r.table_name,
        kind: r.table_type === 'VIEW' ? 'view' : 'table',
        columns: await this.listFields(r.table_name),
      });
    }
    return tables;
  }

  async listFields(table: string): Promise<BiColumnMeta[]> {
    assertTable(table);
    const rows = await this.pg.query<{
      column_name: string;
      data_type: string;
      is_nullable: string;
      column_default: string | null;
    }>(
      `SELECT column_name, data_type, is_nullable, column_default
         FROM information_schema.columns
        WHERE table_schema = COALESCE($1, current_schema()) AND table_name = $2
        ORDER BY ordinal_position`,
      [this.config.schema ?? null, table],
    );
    return rows.map((r) => {
      const suggestion = suggestFieldKind(r.column_name, r.data_type);
      return {
        name: r.column_name,
        label: fieldLabel(r.column_name),
        dataType: r.data_type,
        nullable: r.is_nullable === 'YES',
        defaultValue: r.column_default,
        suggestedKind: suggestion.kind,
        ...(suggestion.agg ? { suggestedAgg: suggestion.agg } : {}),
      };
    });
  }

  async sample(table: string, limit: number): Promise<Record<string, unknown>[]> {
    assertTable(table);
    const n = Math.min(Math.max(Number(limit) || 10, 1), 100);
    return this.pg.query(`SELECT * FROM "${table}" LIMIT $1`, [n]) as Promise<
      Record<string, unknown>[]
    >;
  }

  /** 只读 SQL；原生 SQL 编辑器（Phase 2）在此之上再叠加只读账号与 statement_timeout。 */
  async run(sql: string, params: unknown[] = []): Promise<Record<string, unknown>[]> {
    const trimmed = String(sql || '').trim();
    if (!/^(select|with)\b/i.test(trimmed)) {
      throw new BizError('BI 数据源只接受 SELECT / WITH 只读查询');
    }
    if (trimmed.replace(/;$/, '').includes(';')) {
      throw new BizError('BI 数据源不允许执行多条语句');
    }
    return this.pg.query(trimmed, params) as Promise<Record<string, unknown>[]>;
  }
}

function assertTable(table: string): void {
  if (!isSafeIdentifier(String(table || ''))) {
    throw new BizError('非法表名：只允许字母、数字与下划线，且不能以数字开头');
  }
}
