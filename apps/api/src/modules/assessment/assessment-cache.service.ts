import { Injectable, Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import * as fs from 'fs';
import * as path from 'path';

/**
 * 考核看板取数后的 Python 结果缓存失效（controller / 自动刷新共用唯一实现）。
 *
 * teams.json 由 TeamsFetchService 以 process.cwd()/runtime/teams.json 落盘；
 * 读空时必须退化为 {all:true}，否则「刷新了但数字没变」且无任何报错。
 */
@Injectable()
export class AssessmentCacheService {
  private readonly logger = new Logger(AssessmentCacheService.name);

  constructor(private readonly config: ConfigService) {}

  async invalidate(date: string): Promise<void> {
    const base = this.config.get<string>('PYTHON_COMPUTE_URL');
    if (!base) return;
    const teams = this.allTeamIds();
    const payload = teams.length ? { teams, date } : { all: true, date };
    try {
      const r = await fetch(`${base}/api/cache/invalidate`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify(payload),
      });
      if (!r.ok) {
        this.logger.warn(`考核缓存失效回调异常 HTTP ${r.status} payload=${JSON.stringify(payload)}`);
      }
    } catch (e) {
      this.logger.warn(`考核缓存失效回调失败（计算服务不可达？）: ${(e as Error).message}`);
    }
  }

  private allTeamIds(): string[] {
    try {
      const p = path.join(process.cwd(), 'runtime', 'teams.json');
      const d = JSON.parse(fs.readFileSync(p, 'utf-8'));
      const list = Array.isArray(d) ? d : d.teams;
      if (Array.isArray(list)) {
        return list
          .map((t: { id?: string | number }) => String(t.id))
          .filter(Boolean);
      }
    } catch {
      /* 缺失/损坏时返回空，invalidate 退化为整体清缓存 */
    }
    return [];
  }
}
