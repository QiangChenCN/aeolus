import { BOOL_EN, CN2EN, TIME_EN, VIOLATION_EN2CN } from '@aeolus/shared';
import type { BiDataSourceType, BiFieldKind } from '@aeolus/shared';

/** 字段名 → 中文标签：优先全项目公共字典，避免 BI 自己再造一份映射。 */
const EN2CN: Record<string, string> = Object.fromEntries(
  Object.entries(CN2EN).map(([cn, en]) => [en, cn]),
);

export function fieldLabel(name: string): string {
  return EN2CN[name] || VIOLATION_EN2CN[name] || name;
}

/** 时间列/布尔列来自全项目公共字典；数值列按 PG 类型判断。 */
export function suggestFieldKind(name: string, dataType: string): { kind: BiFieldKind; agg?: 'avg' } {
  if (TIME_EN.has(name) || /time|date/i.test(name)) return { kind: 'time' };
  if (BOOL_EN.has(name)) return { kind: 'metric', agg: 'avg' };
  if (/^(smallint|integer|bigint|decimal|numeric|real|double precision|money)$/i.test(dataType)) {
    return { kind: 'metric' };
  }
  return { kind: 'dimension' };
}

export interface BiColumnMeta {
  name: string;
  label: string;
  dataType: string;
  nullable: boolean;
  defaultValue: string | null;
  /** 依据公共字段字典/数据类型给出的语义层建议，前端建数据集时可直接采用。 */
  suggestedKind: BiFieldKind;
  suggestedAgg?: 'avg';
}

export interface BiTableMeta {
  name: string;
  /** 表备注（COMMENT ON TABLE），无备注时回退表名。 */
  label: string;
  kind: 'table' | 'view';
  columns: BiColumnMeta[];
}

export interface BiTestResult {
  ok: boolean;
  message: string;
  elapsedMs: number;
}

/**
 * 数据源适配器统一面。Phase 1 只实现 PgAdapter；后续类型按此接口补齐。
 *
 * 关键约束：run() 只允许只读 SQL、必须参数化，且由调用方叠加超时与行数封顶；
 * 连接器配置永不回传前端（连接串只存在于后端 .env）。
 */
export interface BiDatasourceAdapter {
  readonly type: BiDataSourceType;
  test(): Promise<BiTestResult>;
  listSchemas(): Promise<BiTableMeta[]>;
  listFields(table: string): Promise<BiColumnMeta[]>;
  sample(table: string, limit: number): Promise<Record<string, unknown>[]>;
  run(sql: string, params?: unknown[]): Promise<Record<string, unknown>[]>;
}

/** Phase 1 数据源配置：只声明"走后端 .env 的 PG 连接池"，不含任何凭据。 */
export interface BiPgConfig {
  mode: 'env';
  /** 可选：限制扫描可见的 schema，默认当前 schema。 */
  schema?: string;
  /** 可选：单次查询超时（毫秒），默认 5000。 */
  statementTimeoutMs?: number;
}

export function isSafeIdentifier(name: string): boolean {
  return /^[A-Za-z_][A-Za-z0-9_]*$/.test(name);
}
