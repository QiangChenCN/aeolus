import { Injectable } from '@nestjs/common';
import * as fs from 'fs';
import * as path from 'path';
import { CacheGenerationService } from '../../infra/fetch/storage/cache-generation.service.js';

/**
 * 考核看板取数后的 Python 结果缓存失效（controller / 自动刷新共用唯一实现）。
 *
 * teams.json 由 TeamsFetchService 以 process.cwd()/runtime/teams.json 落盘；
 * 读空时退化为全局 generation 递增，否则「刷新了但数字没变」且无任何报错。
 */
@Injectable()
export class AssessmentCacheService {
  constructor(private readonly generation: CacheGenerationService) {}

  async invalidate(date: string): Promise<void> {
    const teams = this.allTeamIds();
    if (teams.length) this.generation.bump(teams, date);
    else this.generation.bumpAll();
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
