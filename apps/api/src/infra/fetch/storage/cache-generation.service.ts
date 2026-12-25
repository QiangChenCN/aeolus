import { Injectable, Logger } from '@nestjs/common';
import * as fs from 'fs';
import { dirs } from '../../../config/paths.js';

/**
 * Python 结果缓存的共享失效代号（cross-language cache generation）。
 *
 * 旧方案是 Nest 写完原始层后 HTTP POST /api/cache/invalidate 推给 Python 清进程内缓存；
 * 生产 gunicorn 多 worker 下一次请求只清一个 worker，且回调失败没有重试。
 * 现在改为：Nest 只负责在数据/配置变化后递增这个共享代号，Python 计算侧在命中
 * 进程内结果缓存前自行校验代号，不一致即重算。缓存对象仍留在最适合的 Python 进程内。
 *
 * 落盘 apps/api/runtime/cache-generation.json（0600 非必需，但保持 runtime 目录惯例）：
 *   { "global": <number>, "teams": { "<team>:<date>": <number> } }
 * global 用于配置变更/全量刷新，teams 用于按站点+日期刷新。
 */
interface GenerationState {
  global: number;
  teams: Record<string, number>;
}

@Injectable()
export class CacheGenerationService {
  private readonly logger = new Logger(CacheGenerationService.name);
  private readonly file = dirs.runtime('cache-generation.json');

  /** 按站点+日期递增代号：对应原来的 POST /api/cache/invalidate { teams, date }。 */
  bump(teams: string[], date: string): void {
    const cleanTeams = [...new Set(teams.map((t) => String(t).trim()).filter(Boolean))];
    const cleanDate = String(date).trim();
    if (!cleanTeams.length || !cleanDate) {
      this.logger.warn('cache generation bump 缺少 teams/date，退化为全量递增');
      this.bumpAll();
      return;
    }
    const state = this.read();
    for (const team of cleanTeams) {
      const key = `${team}:${cleanDate}`;
      state.teams[key] = this.asInt(state.teams[key]) + 1;
    }
    this.write(state);
  }

  /** 全量递增代号：对应原来的 POST /api/cache/invalidate { all:true }。 */
  bumpAll(): void {
    const state = this.read();
    state.global = this.asInt(state.global) + 1;
    this.write(state);
  }

  private read(): GenerationState {
    try {
      const raw = JSON.parse(fs.readFileSync(this.file, 'utf-8')) as Record<string, unknown>;
      const teams: Record<string, number> = {};
      const rawTeams = raw?.teams;
      if (rawTeams && typeof rawTeams === 'object' && !Array.isArray(rawTeams)) {
        for (const [key, value] of Object.entries(rawTeams as Record<string, unknown>)) {
          teams[key] = this.asInt(value);
        }
      }
      return { global: this.asInt(raw?.global), teams };
    } catch {
      return { global: 0, teams: {} };
    }
  }

  private write(state: GenerationState): void {
    try {
      fs.mkdirSync(dirs.runtime(), { recursive: true });
      const tmp = `${this.file}.tmp`;
      fs.writeFileSync(tmp, JSON.stringify(state), 'utf-8');
      fs.renameSync(tmp, this.file);
    } catch (e) {
      // generation 写失败时不能中断取数/落盘；Python 侧仍有 60 秒 TTL 兜底。
      this.logger.warn(`cache generation 写入失败：${(e as Error).message}`);
    }
  }

  private asInt(v: unknown): number {
    const n = Number(v);
    return Number.isFinite(n) && n >= 0 ? Math.floor(n) : 0;
  }
}
