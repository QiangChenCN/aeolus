import { Injectable } from '@nestjs/common';
import { currentMonth, nowStamp } from '../../common/date.util.js';
import { ConfigFileStoreService } from './config-file-store.service.js';

/**
 * 天气分层设置（考核设置 → 天气分层设置）。
 * 与服务质量设置共用 .service_quality_targets.json 的 months["<YYYY-MM>"] 条目，
 * 但只写 weather_layering 子块，且不触发 rawCache.invalidateAll（原行为如此，勿改）。
 */
@Injectable()
export class WeatherLayeringService {
  private static readonly WL_GRADES = [1, 2, 3, 4];
  private static readonly WL_CMP = ['lte', 'lt', 'gte', 'gt'];
  private static readonly WL_METRIC_GRADES: Record<string, number[]> = {
    r1234: [1, 2, 3, 4],
    r234: [2, 3, 4],
    r34: [3, 4],
    r4: [4],
  };
  private static readonly WL_CMP_SIGNS: Record<string, string> = {
    lte: '≤', lt: '<', gte: '≥', gt: '>',
  };

  constructor(private readonly store: ConfigFileStoreService) {}

  private sqPath(): string {
    return this.store.runtimePath('.service_quality_targets.json');
  }

  private readAll(): any {
    const d = this.store.readJson(this.sqPath());
    return d && typeof d === 'object' ? d : {};
  }

  private wlNorm(v: unknown): number | null {
    const n = Number(v);
    return Number.isFinite(n) && n >= 0 && n <= 100 ? n : null;
  }

  private wlGrades(v: unknown): number[] {
    const out: number[] = [];
    if (Array.isArray(v)) {
      for (const g of v) {
        const n = Number(g);
        if (WeatherLayeringService.WL_GRADES.includes(n) && !out.includes(n)) out.push(n);
      }
    }
    return out.sort((a, b) => a - b);
  }

  private wlTags(v: unknown): string[] {
    const out: string[] = [];
    if (Array.isArray(v)) {
      for (const t of v) {
        const s = String(t ?? '').trim();
        if (!s || s.length > 20 || out.includes(s)) continue;
        out.push(s);
      }
    }
    return out;
  }

  private wlTierConditions(t: any): Array<Record<string, unknown>> {
    const out: Array<Record<string, unknown>> = [];
    const one = (c: any): Record<string, unknown> | null => {
      if (!c || typeof c !== 'object') return null;
      const tags = this.wlTags(c.tags);
      const grades = this.wlGrades(c.grades).length
        ? this.wlGrades(c.grades)
        : (WeatherLayeringService.WL_METRIC_GRADES[String(c.metric ?? '')] || []);
      const cmp = String(c.cmp ?? '');
      const value = this.wlNorm(c.value);
      if ((!tags.length && !grades.length) || !WeatherLayeringService.WL_CMP.includes(cmp) || value === null) {
        return null;
      }
      return { tags, grades, cmp, value };
    };
    const raw = Array.isArray(t && t.conditions) ? t.conditions : [];
    for (const c of raw) {
      const o = one(c);
      if (o) out.push(o);
    }
    if (!out.length) {
      const o = one(t);
      if (o) out.push(o);
    }
    return out;
  }

  monthTiers(month: string): {
    tiers: Array<Record<string, unknown>>;
    tags: Array<Record<string, unknown>>;
    gradeTags: string[];
    updated_at: string;
    updated_by: string;
  } {
    const all = this.readAll();
    const months = all.months && typeof all.months === 'object' ? all.months : {};
    const entry = months[month] && typeof months[month] === 'object' ? months[month] : {};
    const wl = entry.weather_layering && typeof entry.weather_layering === 'object' ? entry.weather_layering : {};
    const raw = Array.isArray(wl.tiers) ? wl.tiers : [];
    const tiers: Array<Record<string, unknown>> = [];
    for (const t of raw) {
      if (!t || typeof t !== 'object') continue;
      const name = String((t as any).name ?? '').trim();
      if (!name) continue;
      const conditions = this.wlTierConditions(t);
      if (!conditions.length) continue;
      const logic = String((t as any).logic ?? '') === 'or' ? 'or' : 'and';
      tiers.push({ name, logic, conditions });
    }
    const tags: Array<Record<string, unknown>> = [];
    if (Array.isArray(wl.tags)) {
      for (const t of wl.tags) {
        if (!t || typeof t !== 'object') continue;
        const label = String((t as any).label ?? '').trim();
        const name = String((t as any).name ?? '').trim();
        if (!label || label.length > 20 || !name || name.length > 20) continue;
        tags.push({ label, name });
      }
    } else {
      for (const t of raw) {
        if (!t || typeof t !== 'object') continue;
        const name = String((t as any).name ?? '').trim();
        if (!name) continue;
        const label = String((t as any).label ?? '').trim() || name;
        if (label.length > 20 || name.length > 20) continue;
        tags.push({ label, name });
      }
    }
    const gradeTags: string[] = [];
    const rawTags = Array.isArray(wl.grade_tags) ? wl.grade_tags : [];
    for (const g of rawTags) {
      const n = String(g ?? '').trim();
      if (!n || n.length > 20 || gradeTags.includes(n)) continue;
      gradeTags.push(n);
    }
    return {
      tiers,
      tags,
      gradeTags,
      updated_at: (wl && wl.updated_at) || '',
      updated_by: (wl && wl.updated_by) || '',
    };
  }

  weatherLayeringGet(month?: string): unknown {
    const m = /^\d{4}-\d{2}$/.test(month || '') ? month as string : currentMonth();
    const st = this.monthTiers(m);
    return {
      ok: true,
      month: m,
      tiers: st.tiers,
      tags: st.tags,
      grade_tags: st.gradeTags,
      configured: st.tiers.length > 0,
      updated_at: st.updated_at,
      updated_by: st.updated_by,
    };
  }

  weatherLayeringPost(user: string, body: any): unknown {
    const month = body && body.month;
    const m = /^\d{4}-\d{2}$/.test(month || '') ? month as string : currentMonth();
    const in0 = Array.isArray(body && body.tiers) ? body.tiers : [];
    const out: Array<Record<string, unknown>> = [];
    const errors: string[] = [];
    const seen = new Set<string>();
    for (let i = 0; i < in0.length; i++) {
      const t = in0[i] || {};
      const name = String(t.name ?? '').trim();
      if (!name) { errors.push(`天气分层第 ${i + 1} 条：请填写天气分层名称`); continue; }
      if (name.length > 20) { errors.push(`天气分层第 ${i + 1} 条：分层名称过长（≤20 字）`); continue; }
      if (seen.has(name)) { errors.push(`天气分层「${name}」重复`); continue; }
      seen.add(name);
      const logic = String(t.logic ?? '') === 'or' ? 'or' : 'and';
      const rawConds: any[] = Array.isArray(t.conditions)
        ? t.conditions
        : (t.metric || t.cmp || t.value !== undefined ? [{ metric: t.metric, cmp: t.cmp, value: t.value }] : []);
      if (!rawConds.length) {
        errors.push(`天气分层第 ${i + 1} 条（${name}）：至少配置一个判定条件`);
        continue;
      }
      if (rawConds.length > 10) {
        errors.push(`天气分层第 ${i + 1} 条（${name}）：判定条件最多 10 个`);
        continue;
      }
      const conditions: Array<Record<string, unknown>> = [];
      let bad = false;
      for (let j = 0; j < rawConds.length; j++) {
        const c = rawConds[j] || {};
        const tags = this.wlTags(c.tags);
        const grades = this.wlGrades(c.grades).length
          ? this.wlGrades(c.grades)
          : (WeatherLayeringService.WL_METRIC_GRADES[String(c.metric ?? '')] || []);
        const cmp = String(c.cmp ?? '');
        const value = this.wlNorm(c.value);
        if (!tags.length && !grades.length) {
          errors.push(`天气分层第 ${i + 1} 条（${name}）第 ${j + 1} 个条件：请勾选天气标签`);
          bad = true;
          break;
        }
        if (!WeatherLayeringService.WL_CMP.includes(cmp)) {
          errors.push(`天气分层第 ${i + 1} 条（${name}）第 ${j + 1} 个条件：判定符无效`);
          bad = true;
          break;
        }
        if (value === null) {
          errors.push(`天气分层第 ${i + 1} 条（${name}）第 ${j + 1} 个条件：阈值须为 0~100 的数字`);
          bad = true;
          break;
        }
        conditions.push({ tags, grades, cmp, value });
      }
      if (bad) continue;
      out.push({ name, logic, conditions });
    }
    const inTagRows = Array.isArray(body && body.tags) ? body.tags : [];
    const tagRows: Array<Record<string, unknown>> = [];
    for (let i = 0; i < inTagRows.length; i++) {
      const t = inTagRows[i] || {};
      const label = String(t.label ?? '').trim();
      const name = String(t.name ?? '').trim();
      if (!label) { errors.push(`天气标签第 ${i + 1} 行：天气标签不能为空`); continue; }
      if (label.length > 20) { errors.push(`天气标签「${label}」过长（≤20 字）`); continue; }
      if (!name) { errors.push(`天气标签「${label}」：未选择天气等级`); continue; }
      if (name.length > 20) { errors.push(`天气标签「${label}」：天气等级名称过长（≤20 字）`); continue; }
      tagRows.push({ label, name });
    }
    const inTags = Array.isArray(body && body.grade_tags) ? body.grade_tags : [];
    const tags: string[] = [];
    for (let i = 0; i < inTags.length; i++) {
      const n = String(inTags[i] ?? '').trim();
      if (!n) continue;
      if (n.length > 20) { errors.push(`天气等级「${n}」名称过长（≤20 字）`); continue; }
      if (tags.includes(n)) { errors.push(`天气等级「${n}」重复`); continue; }
      tags.push(n);
    }
    if (errors.length) return { ok: false, error: errors[0], errors };
    const all = this.readAll();
    all.months = all.months && typeof all.months === 'object' ? all.months : {};
    const entry = all.months[m] && typeof all.months[m] === 'object' ? all.months[m] : {};
    all.months[m] = {
      ...entry,
      weather_layering: {
        tiers: out,
        tags: tagRows,
        grade_tags: tags,
        updated_at: nowStamp(),
        updated_by: user || '',
      },
    };
    try {
      this.store.atomicWrite(this.sqPath(), all);
      return { ok: true, ...(this.weatherLayeringGet(m) as Record<string, unknown>) };
    } catch (e) {
      return { ok: false, error: `写入失败：${(e as Error).message}` };
    }
  }
}
