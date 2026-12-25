import { Injectable } from '@nestjs/common';
import { TeamsFetchService, readKnownTeams } from '../../infra/fetch/sources/teams-fetch.service.js';
import { ConfigFileStoreService } from './config-file-store.service.js';

/** 可见站点集合：null 表示不受限（x-scope=*），否则为 id 集合。 */
export type Allowed = Set<string> | null;

function filterIds(ids: string[], allowed: Allowed): string[] {
  if (allowed === null) return ids;
  return ids.filter((i) => allowed.has(String(i)));
}

/** 考核看板「展示站点」配置：只控制前端展示，不影响 Python 全量计算。 */
@Injectable()
export class AssessmentTeamsService {
  constructor(
    private readonly store: ConfigFileStoreService,
    private readonly teams: TeamsFetchService,
  ) {}

  private asGetTeams(): string[] {
    const obj = this.store.readJson(this.store.stdPath('assessment_teams.json'));
    const ids = obj && Array.isArray(obj.teams) ? obj.teams : null;
    if (!ids) return readKnownTeams().map((t) => t.id);
    const out = ids.map((x: unknown) => String(x).trim()).filter((x: string) => x);
    return out.length ? out : readKnownTeams().map((t) => t.id);
  }

  private asSetTeams(ids: unknown): { ok: boolean; teams: string[]; error: string | null } {
    if (!Array.isArray(ids) || !ids.length) {
      return { ok: false, teams: this.asGetTeams(), error: '站点不能为空' };
    }
    const clean: string[] = [];
    const seen = new Set<string>();
    for (const x of ids) {
      const s = String(x).trim();
      if (!s || seen.has(s)) continue;
      seen.add(s);
      clean.push(s);
    }
    if (!clean.length) {
      return { ok: false, teams: this.asGetTeams(), error: '站点不能为空' };
    }
    try {
      this.store.atomicWrite(this.store.stdPath('assessment_teams.json'), { teams: clean });
      return { ok: true, teams: clean, error: null };
    } catch (e) {
      return { ok: false, teams: this.asGetTeams(), error: `写入失败：${(e as Error).message}` };
    }
  }

  async asTeamsGet(allowed: Allowed): Promise<unknown> {
    const payload = await this.teams.fetchAll();
    const list = (payload.teams && payload.teams.length ? payload.teams : payload.fallback) || [];
    const allRefs = list
      .filter((t) => allowed === null || allowed.has(String(t.id)))
      .map((t) => ({ id: String(t.id), name: String(t.name) }));
    const teams = filterIds(this.asGetTeams(), allowed);
    return {
      ok: payload.ok === false ? false : true,
      teams,
      all: allRefs,
      source: payload.source,
      error: payload.error || null,
    };
  }

  asTeamsPost(body: any): unknown {
    const r = this.asSetTeams(body && body.teams);
    return { ok: r.ok, teams: r.teams, error: r.error };
  }
}
