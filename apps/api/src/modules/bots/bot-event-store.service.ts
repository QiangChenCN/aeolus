import { Injectable, OnModuleInit, Logger } from '@nestjs/common';
import { PgService } from '../pg/pg.service.js';
import {
  RouteCountCategory, BotRouteCounts, emptyRouteCounts,
} from './bot-route-status.js';

const TABLE = 'bot_event_log';
/** 24h 窗口（对齐 LangBot route_counts_24h 的 created_at >= now - 1 day）。 */
const WINDOW_MS = 24 * 3600 * 1000;

/**
 * 机器人入站事件日志（PG `bot_event_log` 表）。
 *
 * 这是 LangBot 持久化 event_log 的最小等价物：一条入站消息一行，按 msg_id 去重，
 * 各决策点（策略/命令/规则/LLM）覆盖式更新最终分类，供近 24h 四类计数聚合。
 * 与内存计数不同，这里的数据在进程重启后仍准确——这是相对内存诊断的 1:1 补齐。
 *
 * 无 PG（DATABASE_URL 未配置）时全部方法静默降级：建表跳过、读写 no-op，
 * 由 BotDiagnosticsService 的内存桶兜底，不影响机器人消息处理。
 */
@Injectable()
export class BotEventStoreService implements OnModuleInit {
  private readonly logger = new Logger(BotEventStoreService.name);

  constructor(private readonly pg: PgService) {}

  async onModuleInit(): Promise<void> {
    if (!this.pg.isEnabled) {
      this.logger.warn('PgService 未启用，bot_event_log 不建表，24h 计数退回内存桶');
      return;
    }
    await this.pg.query(`
      CREATE TABLE IF NOT EXISTS ${TABLE} (
        msg_id      TEXT PRIMARY KEY,
        bot_id      TEXT NOT NULL,
        binding_id  TEXT NOT NULL,
        category    TEXT NOT NULL,
        ts          BIGINT NOT NULL
      )
    `);
    await this.pg.query(
      `CREATE INDEX IF NOT EXISTS idx_bot_event_log_bot_ts ON ${TABLE} (bot_id, ts)`,
    );
  }

  /**
   * 记一次路由处理分类（一条消息一行，后写覆盖前写）。
   * 失败不抛出——PG 不可用时应由内存桶继续工作。
   */
  async record(params: {
    msgId: string;
    botId: string;
    bindingId: string;
    category: RouteCountCategory;
    ts?: number;
  }): Promise<void> {
    if (!this.pg.isEnabled || !params.msgId || !params.bindingId || !params.category) return;
    const ts = params.ts ?? Date.now();
    try {
      await this.pg.query(
        `INSERT INTO ${TABLE} (msg_id, bot_id, binding_id, category, ts)
         VALUES ($1,$2,$3,$4,$5)
         ON CONFLICT (msg_id) DO UPDATE SET
           bot_id=EXCLUDED.bot_id, binding_id=EXCLUDED.binding_id,
           category=EXCLUDED.category, ts=EXCLUDED.ts`,
        [params.msgId, params.botId, params.bindingId, params.category, ts],
      );
    } catch (e) {
      this.logger.warn(`写入 bot_event_log 失败，24h 计数本次退回内存桶：${(e as Error).message}`);
    }
  }

  /**
   * 近 24h 四类计数，按 binding_id 分组（对齐 LangBot route_counts_24h）。
   * 滚动窗口按真实 ts 过滤；聚合在 SQL 侧完成，一条消息只落一行一类。
   */
  async countsByBinding(botId: string, now = Date.now()): Promise<Record<string, BotRouteCounts>> {
    if (!this.pg.isEnabled) return {};
    const cutoff = now - WINDOW_MS;
    try {
      const rows = await this.pg.query<{ binding_id: string; category: string; n: string }>(
        `SELECT binding_id, category, COUNT(*)::text AS n
         FROM ${TABLE}
         WHERE bot_id = $1 AND ts >= $2 AND ts <= $3
         GROUP BY binding_id, category`,
        [botId, cutoff, now],
      );
      const out: Record<string, BotRouteCounts> = {};
      for (const row of rows || []) {
        const bindingId = String(row.binding_id);
        const category = String(row.category) as RouteCountCategory;
        if (!bindingId || !['ai', 'command', 'plugin', 'policy'].includes(category)) continue;
        if (!out[bindingId]) out[bindingId] = emptyRouteCounts();
        out[bindingId][category] = Number(row.n) || 0;
      }
      return out;
    } catch (e) {
      this.logger.warn(`读取 bot_event_log 失败，24h 计数退回内存桶：${(e as Error).message}`);
      return {};
    }
  }
}
