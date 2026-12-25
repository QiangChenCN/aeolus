import { Injectable, Logger, OnModuleInit } from '@nestjs/common';
import { PgService } from '../pg/pg.service.js';

/**
 * 考核看板 —— 拜访历史落盘（PostgreSQL only，不再保留 SQLite）。
 *
 * 2026-12-12：原 `delivery` 表（考核侧运单历史）已下线，运单历史统一并入
 * `delivery_history`（由运单明细看板 DeliveryHistoryService 单一写入），
 * 本服务只保留 `visit_history(main_task_id, team_id, date, visited, total, payload)`。
 * 未配置 DATABASE_URL 时 onModuleInit 建表会抛错 → 启动失败（不再静默回退 SQLite）。
 */
const PG_DDL = `
CREATE TABLE IF NOT EXISTS visit_history (
  main_task_id TEXT NOT NULL, team_id TEXT NOT NULL, date TEXT NOT NULL,
  visited TEXT, total TEXT, payload TEXT NOT NULL,
  PRIMARY KEY (main_task_id, team_id, date));
CREATE INDEX IF NOT EXISTS idx_visit_date         ON visit_history (date);
COMMENT ON TABLE visit_history IS '拜访历史记录';
`;

@Injectable()
export class AssessmentHistoryStoreService implements OnModuleInit {
  private readonly logger = new Logger(AssessmentHistoryStoreService.name);

  constructor(private readonly pg: PgService) {}

  async onModuleInit(): Promise<void> {
    await this.pg.query(PG_DDL);
    this.logger.log('考核历史 PG 表已就绪');
  }

  /** UPSERT 商家拜访历史（按 main_task_id × team × date 去重）。 */
  async upsertVisit(
    mainTaskId: string,
    teamId: string,
    date: string,
    visited: number | null,
    total: number | null,
    payload: unknown,
  ): Promise<void> {
    await this.pg.query(
      'INSERT INTO visit_history (main_task_id, team_id, date, visited, total, payload) ' +
        'VALUES ($1,$2,$3,$4,$5,$6) ' +
        'ON CONFLICT(main_task_id, team_id, date) DO UPDATE SET visited=excluded.visited, total=excluded.total, payload=excluded.payload',
      [
        mainTaskId,
        teamId,
        date,
        visited == null ? null : String(visited),
        total == null ? null : String(total),
        JSON.stringify(payload),
      ],
    );
  }
}
