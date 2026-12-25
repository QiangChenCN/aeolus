import { Injectable, Logger, OnModuleInit } from '@nestjs/common';
import { randomUUID } from 'node:crypto';
import { PgService } from '../pg/pg.service.js';
import { normalizePipelineConfig } from './bot-pipeline-config.js';

const TABLE = 'bot_pipeline';

/**
 * 独立流水线实体（对齐 LangBot 的 LegacyPipeline：列表 / 多实体 / 绑定）。
 *
 * LangBot 把流水线做成独立实体（legacy_pipelines 表 + /api/v1/pipelines），
 * 机器人通过 event_bindings 里 target_type='pipeline' + target_uuid 绑定某条流水线；
 * 删除流水线时用 require_processor_unbound 阻止删掉仍被引用的实体。
 * 本项目原先只有 bot 定义里的 pipeline_config 嵌套字段（见 bot-pipeline-config.ts），
 * 这里补上独立实体，config 直接复用那套结构，保证 1:1 搬运无需改写。
 *
 * 降级口径（与上游差异，写在注释里）：
 *  - 没有 workspace_uuid（本项目单租户）；
 *  - stages 列只存阶段 id 列表字符串（上游存阶段类名），本项目阶段由 config.stages 表达；
 *  - 运行时按 event_bindings 的 target_type='pipeline' + target_uuid 实时查本实体 config
 *    （见 bot-pipeline-resolve.ts），改配置无需重存机器人；未绑定流水线的机器人仍读 bot.pipeline_config；
 *  - 没有 extensions_preferences / speech / output（本项目无对应运行时）。
 *
 * 双写：内存 Map（快查）+ PG 表（重启后仍在）；PG 未启用时降级为纯内存。
 */
export interface BotPipelineRecord {
  id: string;
  name: string;
  description: string;
  emoji: string;
  is_default: boolean;
  /** 流水线配置（会话作用域 / 阶段开关 / 处理器编排），已归一。 */
  config: Record<string, unknown>;
  /** 阶段名列表（对齐 LangBot stages 列；本项目留作展示，实际开关在 config.stages）。 */
  stages: string[];
  created_at: string;
  updated_at: string;
}

export interface BotPipelineInput {
  name: string;
  description?: string;
  emoji?: string;
  config?: unknown;
  isDefault?: boolean;
}

@Injectable()
export class BotPipelineService implements OnModuleInit {
  private readonly logger = new Logger(BotPipelineService.name);
  private readonly byId = new Map<string, BotPipelineRecord>();

  constructor(private readonly pg: PgService) {}

  async onModuleInit(): Promise<void> {
    if (!this.pg.isEnabled) {
      this.logger.warn('PgService 未启用，bot_pipeline 不建表，流水线仅存内存');
      return;
    }
    await this.pg.query(`
      CREATE TABLE IF NOT EXISTS ${TABLE} (
        id            TEXT PRIMARY KEY,
        name          TEXT NOT NULL,
        description   TEXT NOT NULL DEFAULT '',
        emoji         TEXT NOT NULL DEFAULT '⚙️',
        is_default    INTEGER NOT NULL DEFAULT 0,
        config        TEXT NOT NULL DEFAULT '{}',
        stages        TEXT NOT NULL DEFAULT '[]',
        created_at    TEXT NOT NULL,
        updated_at    TEXT NOT NULL
      )
    `);
    await this.pg.query(
      `CREATE INDEX IF NOT EXISTS idx_bot_pipeline_name ON ${TABLE} (name)`,
    );
  }

  /** 建一条流水线；id 用 uuid（对齐 LangBot 的 uuid）。 */
  async create(input: BotPipelineInput): Promise<BotPipelineRecord> {
    const name = String(input.name || '').trim();
    if (!name) throw new Error('流水线名称不能为空');
    const now = new Date().toISOString();
    const record: BotPipelineRecord = {
      id: randomUUID(),
      name,
      description: String(input.description || ''),
      emoji: String(input.emoji || '⚙️') || '⚙️',
      is_default: !!input.isDefault,
      config: normalizePipelineConfig(input.config) as unknown as Record<string, unknown>,
      stages: [],
      created_at: now,
      updated_at: now,
    };
    this.byId.set(record.id, record);
    await this.persist(record);
    return record;
  }

  /** 列表（按名称排序，对齐 LangBot get_pipelines 的 sort_by=name 默认）。 */
  async list(): Promise<BotPipelineRecord[]> {
    const rows = await this.loadAll();
    return rows.sort((a, b) => a.name.localeCompare(b.name, 'zh-Hans-CN'));
  }

  /** 详情；不存在返回 null。 */
  async get(id: string): Promise<BotPipelineRecord | null> {
    const rows = await this.loadAll();
    return rows.find((r) => r.id === String(id)) || null;
  }

  /** 更新：保护 id / created_at（对齐 LangBot update_pipeline 的保护字段）。 */
  async update(
    id: string,
    patch: Partial<BotPipelineInput>,
  ): Promise<BotPipelineRecord | null> {
    const hit = await this.get(id);
    if (!hit) return null;
    const next: BotPipelineRecord = {
      ...hit,
      name: patch.name !== undefined ? String(patch.name).trim() || hit.name : hit.name,
      description: patch.description !== undefined ? String(patch.description) : hit.description,
      emoji: patch.emoji !== undefined ? String(patch.emoji) || hit.emoji : hit.emoji,
      is_default: patch.isDefault !== undefined ? !!patch.isDefault : hit.is_default,
      config: patch.config !== undefined
        ? normalizePipelineConfig(patch.config) as unknown as Record<string, unknown>
        : hit.config,
      updated_at: new Date().toISOString(),
    };
    this.byId.set(next.id, next);
    await this.persist(next);
    return next;
  }

  /** 复制一条流水线（对齐 LangBot copy_pipeline_result：名字加 (Copy)，非默认）。 */
  async copy(id: string): Promise<BotPipelineRecord | null> {
    const hit = await this.get(id);
    if (!hit) return null;
    return this.create({
      name: `${hit.name} (Copy)`,
      description: hit.description,
      emoji: hit.emoji,
      config: hit.config,
      isDefault: false,
    });
  }

  /** 删除（守卫由 controller 在调用前检查 event_bindings 引用）。 */
  async remove(id: string): Promise<boolean> {
    const hit = await this.get(id);
    if (!hit) return false;
    this.byId.delete(id);
    if (this.pg.isEnabled) {
      try {
        await this.pg.query(`DELETE FROM ${TABLE} WHERE id = $1`, [id]);
      } catch (e) {
        this.logger.warn(`删除 bot_pipeline 失败：${(e as Error).message}`);
      }
    }
    return true;
  }

  /** 从 PG 读全量；失败回落内存。 */
  private async loadAll(): Promise<BotPipelineRecord[]> {
    const memory = Array.from(this.byId.values());
    if (this.pg.isEnabled) {
      try {
        const rows = await this.pg.query<Record<string, unknown>>(`SELECT * FROM ${TABLE}`);
        const fromPg = rows.map((r) => ({
          id: String(r.id),
          name: String(r.name),
          description: String(r.description || ''),
          emoji: String(r.emoji || '⚙️'),
          is_default: Number(r.is_default) === 1,
          config: normalizePipelineConfig(parseJson(r.config)) as unknown as Record<string, unknown>,
          stages: parseJson(r.stages) as string[],
          created_at: String(r.created_at),
          updated_at: String(r.updated_at),
        }));
        const seen = new Set(fromPg.map((r) => r.id));
        return [...fromPg, ...memory.filter((r) => !seen.has(r.id))];
      } catch (e) {
        this.logger.warn(`读取 bot_pipeline 失败，回落内存：${(e as Error).message}`);
      }
    }
    return memory;
  }

  /** 写库（upsert）；失败只记日志，内存里已最新。 */
  private async persist(record: BotPipelineRecord): Promise<void> {
    if (!this.pg.isEnabled) return;
    try {
      await this.pg.query(
        `INSERT INTO ${TABLE} (id, name, description, emoji, is_default, config, stages, created_at, updated_at)
         VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9)
         ON CONFLICT (id) DO UPDATE SET
           name=EXCLUDED.name, description=EXCLUDED.description, emoji=EXCLUDED.emoji,
           is_default=EXCLUDED.is_default, config=EXCLUDED.config, stages=EXCLUDED.stages,
           updated_at=EXCLUDED.updated_at`,
        [
          record.id, record.name, record.description, record.emoji,
          record.is_default ? 1 : 0, JSON.stringify(record.config), JSON.stringify(record.stages),
          record.created_at, record.updated_at,
        ],
      );
    } catch (e) {
      this.logger.warn(`写入 bot_pipeline 失败（内存已记）：${(e as Error).message}`);
    }
  }
}

function parseJson(raw: unknown): unknown {
  if (raw == null) return {};
  if (typeof raw === 'string') {
    try { return JSON.parse(raw); } catch { return {}; }
  }
  return raw;
}
