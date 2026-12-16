import { Injectable, Logger, OnModuleInit } from '@nestjs/common';
import { PgService } from '../../../modules/pg/pg.service';
import { DDL_CRON_KV } from '../../../modules/pg/ddl';

/**
 * 标准达成两源（运单 / 排班）的 PostgreSQL 存储 —— 复用现有 `cron_kv` 表，不新建表。
 * 考勤已独立落到 `attendance_realtime`（见 AttendanceRealtimeStoreService），不再走本表。
 *
 * 为什么选 cron_kv：
 *   · 现有表里 `delivery_realtime` 是「一行一单」明细表，且被配送超时/考核看板 `replaceDay`
 *     整日 DELETE 覆盖，写进去会被别的看板清掉、也塞不进排班/考勤；
 *   · `cron_kv(key TEXT PRIMARY KEY, value TEXT)` 是项目已有的通用 KV 表，无定时任务清理；
 *     用 `std_raw:` 前缀做命名空间，与 cron 模块自己的 meta key 完全隔离。
 *
 * 与 `RawCacheService`（写 apps/api/runtime/raw/*.json）**并存**：raw JSON 仍是 Python 计算层的
 * 运单/排班输入端口，本服务是这两源的「落库」通道，供播报任务从数据库读回；考勤则由
 * AttendanceRealtimeStoreService 在同一次取数成功后单独写入专用表。
 *
 * 幂等 DDL 取自共享契约 `modules/pg/ddl.ts` 的 DDL_CRON_KV —— worker 进程
 * 不加载 CronModule，启动时不会建表，故此处补一份幂等建表；表已存在时不会改写。
 */
const PG_DDL = DDL_CRON_KV;

export type StandardRawKind = 'orders' | 'sched';

const KINDS: readonly StandardRawKind[] = ['orders', 'sched'];

/** `std_raw:{kind}:{date}:{team}`，与 cron meta key 不冲突。 */
function rawKey(kind: StandardRawKind, team: string, date: string): string {
  return `std_raw:${kind}:${date}:${team}`;
}

@Injectable()
export class StandardRawStoreService implements OnModuleInit {
  private readonly logger = new Logger(StandardRawStoreService.name);

  constructor(private readonly pg: PgService) {}

  async onModuleInit(): Promise<void> {
    if (!this.pg.isEnabled) {
      this.logger.warn('DATABASE_URL 未配置，标准达成两源落库不可用');
      return;
    }
    await this.pg.query(PG_DDL);
  }

  get ready(): boolean {
    return this.pg.isEnabled;
  }

  /** 写一份两源数据（非空才写；同键覆盖）。 */
  async saveRaw(
    kind: StandardRawKind,
    team: string,
    date: string,
    payload: unknown,
  ): Promise<boolean> {
    if (!(KINDS as readonly string[]).includes(kind)) {
      throw new Error(`未知两源类型: ${kind}（可用 ${KINDS.join('/')}）`);
    }
    if (payload == null) return false;
    if (Array.isArray(payload) && payload.length === 0) return false;
    if (!Array.isArray(payload) && typeof payload === 'object' && Object.keys(payload as object).length === 0) {
      return false;
    }
    const value = JSON.stringify(payload);
    await this.pg.query(
      'INSERT INTO cron_kv(key, value) VALUES($1, $2) ' +
        'ON CONFLICT(key) DO UPDATE SET value = excluded.value',
      [rawKey(kind, String(team), String(date)), value],
    );
    return true;
  }

  /** 批量写同一类数据的多个站点。 */
  async saveMany(
    kind: StandardRawKind,
    date: string,
    items: { team: string; payload: unknown }[],
  ): Promise<number> {
    let n = 0;
    for (const it of items || []) {
      if (await this.saveRaw(kind, it.team, date, it.payload)) n += 1;
    }
    return n;
  }

  /** 读一份两源数据；不存在 / 损坏返回 null。 */
  async loadRaw<T = any>(
    kind: StandardRawKind,
    team: string,
    date: string,
  ): Promise<T | null> {
    const row = await this.pg.queryOne<{ value: string }>(
      'SELECT value FROM cron_kv WHERE key = $1',
      [rawKey(kind, String(team), String(date))],
    );
    if (!row) return null;
    try {
      return JSON.parse(row.value) as T;
    } catch {
      return null;
    }
  }

  /** 一批站点某类数据的最近一次写入时间（北京时间文本，从 cron_kv 无该字段，返回 null）。 */
  /** 一次性读多个站点的同类数据：{ team: payload }。 */
  async loadMany<T = any>(
    kind: StandardRawKind,
    teams: string[],
    date: string,
  ): Promise<Map<string, T>> {
    const out = new Map<string, T>();
    const ids = (teams || []).map(String);
    if (!ids.length) return out;
    const keys = ids.map((t) => rawKey(kind, t, String(date)));
    const rows = await this.pg.query<{ key: string; value: string }>(
      'SELECT key, value FROM cron_kv WHERE key = ANY($1::text[])',
      [keys],
    );
    const byKey = new Map(rows.map((r) => [r.key, r.value]));
    for (const t of ids) {
      const v = byKey.get(rawKey(kind, t, String(date)));
      if (v == null) continue;
      try {
        out.set(t, JSON.parse(v) as T);
      } catch {
        /* 单条损坏跳过 */
      }
    }
    return out;
  }

  /** 两源是否齐全（用于播报前判断该站是否已有新落库数据）。 */
  async hasAll(team: string, date: string): Promise<boolean> {
    for (const k of KINDS) {
      if ((await this.loadRaw(k, team, date)) == null) return false;
    }
    return true;
  }
}
