import { Injectable } from '@nestjs/common';
import { currentMonth, nowIso } from '../../common/date.util.js';
import {
  SG_DEFAULT_CAP,
  SG_DEFAULT_CARRY_HOURS,
  SG_DEFAULT_LEVELS,
  SG_DEFAULT_THRESHOLD,
} from '../../config/assessment-rules.js';
import { RawCacheService } from '../../infra/fetch/storage/raw-cache.service.js';
import { ConfigFileStoreService } from './config-file-store.service.js';

/**
 * 标准达成设置（按月份 × 站点）。逻辑从原 ConfigService 原样迁出，
 * 落盘路径、旧单套 schema 迁移、错误文案、缓存失效时机均不变。
 */
@Injectable()
export class StandardGradeService {
  constructor(
    private readonly store: ConfigFileStoreService,
    private readonly rawCache: RawCacheService,
  ) {}

  private sgLegacyTeams(d: any): string[] {
    const p = d && d.participating_teams;
    if (!Array.isArray(p)) return [];
    return p.map((x: unknown) => String(x).trim()).filter((x: string) => x);
  }

  private sgRead(): any {
    return this.store.readJson(this.store.stdPath('standard_grade_settings.json'));
  }

  private sgNormLevel(src: any, idx: number): { level: number; orders: number; hours: number } {
    const o = src && typeof src === 'object' ? src : {};
    const orders = Math.max(0, parseInt(String(o.orders ?? 0), 10) || 0);
    const hours = Math.max(0, Math.min(24, parseFloat(String(o.hours ?? 0)) || 0));
    return { level: idx + 1, orders, hours: Math.round(hours * 100) / 100 };
  }

  private sgNormLevels(d: any): { level: number; orders: number; hours: number }[] {
    const raw: any[] = Array.isArray(d && d.levels) ? d.levels : [];
    const out: { level: number; orders: number; hours: number }[] = [];
    for (let i = 0; i < 5; i++) {
      out.push(this.sgNormLevel(raw[i] || SG_DEFAULT_LEVELS[i], i));
    }
    return out;
  }

  private sgNormThreshold(v: unknown): number | null {
    if (v === null || v === undefined || v === '') return null;
    const f = parseFloat(String(v));
    if (isNaN(f) || f < 0 || f > 100) throw new Error('门槛值须在 0~100 之间');
    return f;
  }

  private sgNormCap(v: unknown): number | null {
    if (v === null || v === undefined || v === '') return null;
    const f = parseFloat(String(v));
    if (isNaN(f) || f < 0) throw new Error('封顶值不能为负数');
    return f;
  }

  private sgNormCarry(v: unknown): number {
    if (v === null || v === undefined || v === '') return SG_DEFAULT_CARRY_HOURS;
    const f = parseFloat(String(v));
    if (!Number.isFinite(f)) return SG_DEFAULT_CARRY_HOURS;
    return Math.max(0, Math.min(24, Math.round(f * 100) / 100));
  }

  private sgTemplate(d: any): {
    levels: any[];
    threshold_pct: number | null;
    cap_pct: number | null;
    carry_min_hours: number;
  } {
    const tmpl = d && d.default;
    if (
      tmpl && typeof tmpl === 'object' &&
      (Array.isArray(tmpl.levels) || tmpl.threshold_pct != null || tmpl.cap_pct != null)
    ) {
      return {
        levels: this.sgNormLevels(tmpl),
        threshold_pct: this.sgNormThreshold(tmpl.threshold_pct),
        cap_pct: this.sgNormCap(tmpl.cap_pct),
        carry_min_hours: this.sgNormCarry(tmpl.carry_min_hours),
      };
    }
    if (d && (Array.isArray(d.levels) || d.threshold_pct != null || d.cap_pct != null)) {
      return {
        levels: this.sgNormLevels(d),
        threshold_pct: this.sgNormThreshold(d.threshold_pct),
        cap_pct: this.sgNormCap(d.cap_pct),
        carry_min_hours: this.sgNormCarry(d.carry_min_hours),
      };
    }
    return {
      levels: SG_DEFAULT_LEVELS.map((l) => ({ ...l })),
      threshold_pct: SG_DEFAULT_THRESHOLD,
      cap_pct: SG_DEFAULT_CAP,
      carry_min_hours: SG_DEFAULT_CARRY_HOURS,
    };
  }

  private sgNormSite(cfg: any, dflt: any): any {
    if (cfg && cfg.use_default) {
      return {
        levels: dflt.levels.map((l: any) => ({ ...l })),
        threshold_pct: dflt.threshold_pct,
        cap_pct: dflt.cap_pct,
        carry_min_hours: dflt.carry_min_hours,
        use_default: true,
      };
    }
    const c = cfg || {};
    return {
      levels: this.sgNormLevels(c),
      threshold_pct: this.sgNormThreshold(c.threshold_pct),
      cap_pct: this.sgNormCap(c.cap_pct),
      carry_min_hours: this.sgNormCarry(c.carry_min_hours ?? dflt.carry_min_hours),
      use_default: false,
    };
  }

  getStandardGradeSettings(month?: string): unknown {
    month = month || currentMonth();
    const raw = this.sgRead();
    const empty = !raw || typeof raw !== 'object';
    const dflt = this.sgTemplate(empty ? null : raw);
    const months = empty ? {} : (raw.months && typeof raw.months === 'object' ? raw.months : {});
    const entry = months[month] && typeof months[month] === 'object' ? months[month] : null;
    const teams: Record<string, any> = {};
    if (entry) {
      for (const [tid, cfg] of Object.entries(entry)) {
        teams[String(tid)] = this.sgNormSite(cfg, dflt);
      }
    } else {
      for (const tid of empty ? [] : this.sgLegacyTeams(raw)) {
        teams[tid] = {
          levels: dflt.levels.map((l) => ({ ...l })),
          threshold_pct: dflt.threshold_pct,
          cap_pct: dflt.cap_pct,
          carry_min_hours: dflt.carry_min_hours,
          use_default: true,
        };
      }
    }
    return {
      ok: true,
      schema_version: empty ? 2 : raw.schema_version || 2,
      updated_at: empty ? null : (raw.updated_at ?? null),
      updated_by: empty ? null : (raw.updated_by ?? null),
      month,
      configured: !!entry,
      default: dflt,
      teams,
    };
  }

  getStandardGradeLevels(month?: string, teamId?: string | number | null): {
    level: number; orders: number; hours: number;
  }[] {
    month = month || currentMonth();
    const s = this.getStandardGradeSettings(month) as any;
    const t = teamId != null ? s.teams[String(teamId)] : null;
    return this.sgNormLevels(t || s.default);
  }

  getStandardGradeParticipating(month?: string): string[] {
    const s = this.getStandardGradeSettings(month) as any;
    return Object.keys(s.teams);
  }

  async saveStandardGradeSettings(body: any, user: string): Promise<unknown> {
    let data: any = this.sgRead();
    if (!data || typeof data !== 'object' || Array.isArray(data)) {
      data = { schema_version: 2, months: {} };
    }
    data.schema_version = 2;
    if (body && typeof body.default === 'object' && body.default !== null) {
      data.default = {
        levels: this.sgNormLevels(body.default),
        threshold_pct: this.sgNormThreshold(body.default.threshold_pct),
        cap_pct: this.sgNormCap(body.default.cap_pct),
        carry_min_hours: this.sgNormCarry(body.default.carry_min_hours),
      };
    }
    const month = String((body && body.month) || currentMonth());
    if (!/^\d{4}-\d{2}$/.test(month)) return { ok: false, error: 'month 须为 YYYY-MM 格式' };
    const teamsIn = (body && body.teams) || {};
    const outTeams: Record<string, any> = {};
    if (teamsIn && typeof teamsIn === 'object') {
      for (const [tid, cfg] of Object.entries(teamsIn)) {
        const id = String(tid).trim();
        if (!id) continue;
        const c = cfg as any;
        if (c && c.use_default) {
          outTeams[id] = { use_default: true };
        } else {
          outTeams[id] = {
            levels: this.sgNormLevels(c || {}),
            threshold_pct: this.sgNormThreshold(c && c.threshold_pct),
            cap_pct: this.sgNormCap(c && c.cap_pct),
            carry_min_hours: this.sgNormCarry(c && c.carry_min_hours),
          };
        }
      }
    }
    data.months = data.months && typeof data.months === 'object' ? data.months : {};
    data.months[month] = outTeams;
    data.updated_at = nowIso();
    data.updated_by = user || '';
    try {
      this.store.atomicWrite(this.store.stdPath('standard_grade_settings.json'), data);
      await this.rawCache.invalidateAll();
      return { ok: true, ...(this.getStandardGradeSettings(month) as Record<string, unknown>) };
    } catch (e) {
      return { ok: false, error: `写入失败：${(e as Error).message}` };
    }
  }
}
