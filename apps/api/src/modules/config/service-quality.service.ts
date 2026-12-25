import { Injectable } from '@nestjs/common';
import { currentMonth, nowStamp } from '../../common/date.util.js';
import {
  RT_DATE_TYPES,
  RT_METRICS,
  RT_WEATHER,
  SQ_KIND_KEYS,
  SQ_KINDS,
  SQ_LAYERING,
  SQ_LAYERING_KEYS,
  SQ_WEIGHT_SUM,
  SQ_WEIGHT_SUM_TOL,
} from '../../config/assessment-rules.js';
import { RawCacheService } from '../../infra/fetch/storage/raw-cache.service.js';
import { ConfigFileStoreService } from './config-file-store.service.js';
import { WeatherLayeringService } from './weather-layering.service.js';

/**
 * 服务质量考核设置。按月份独立，档位/权重/得分区间/分层方式均按考核项配置。
 * 与天气分层设置共文件同月份条目，保存时必须保留 weather_layering（原行为）。
 */
@Injectable()
export class ServiceQualityService {
  private static readonly SQ_LEGACY_TIERS: Array<{ key: string; score: number }> = [
    { key: 't0', score: 0 }, { key: 't60', score: 60 }, { key: 't100', score: 100 },
  ];

  constructor(
    private readonly store: ConfigFileStoreService,
    private readonly rawCache: RawCacheService,
    private readonly weather: WeatherLayeringService,
  ) {}

  private sqPath(): string {
    return this.store.runtimePath('.service_quality_targets.json');
  }

  private sqLoadAll(): any {
    const d = this.store.readJson(this.sqPath());
    return d && typeof d === 'object' ? d : {};
  }

  private sqNormNum(v: unknown, metric: string): number | null {
    if (v === null || v === undefined || v === '') return null;
    const f = parseFloat(String(v));
    if (isNaN(f) || f < 0) return null;
    const m = RT_METRICS.find((x) => x.key === metric);
    if (m && m.unit === '%' && f > 100) return null;
    return f;
  }

  private sqNormTierList(src: unknown): Array<{ key: string; score: number }> {
    const seen = new Set<string>();
    const out: Array<{ key: string; score: number }> = [];
    if (Array.isArray(src)) {
      for (const t of src) {
        if (!t || typeof t !== 'object') continue;
        const key = String((t as any).key ?? '').trim();
        const score = Number((t as any).score);
        if (!key || seen.has(key) || !Number.isFinite(score) || score < 0 || score > 100) continue;
        seen.add(key);
        out.push({ key, score: Math.round(score * 100) / 100 });
      }
    }
    out.sort((a, b) => a.score - b.score);
    return out;
  }

  private sqNormTierMap(src: unknown): Record<string, Array<{ key: string; score: number }>> {
    const out: Record<string, Array<{ key: string; score: number }>> = {};
    if (Array.isArray(src)) {
      const shared = this.sqNormTierList(src);
      for (const m of RT_METRICS) out[m.key] = shared.map((t) => ({ ...t }));
      return out;
    }
    const d = src && typeof src === 'object' && !Array.isArray(src) ? (src as Record<string, unknown>) : {};
    for (const m of RT_METRICS) out[m.key] = this.sqNormTierList(d[m.key]);
    return out;
  }

  private sqMonthTiers(month: string): Record<string, Array<{ key: string; score: number }>> {
    const all = this.sqLoadAll();
    const months = all.months && typeof all.months === 'object' ? all.months : {};
    const entry = months[month] && typeof months[month] === 'object' ? months[month] : {};
    return this.sqNormTierMap(entry.tiers);
  }

  private sqNormTiers(src: any, metric: string, tierKeys: string[]): Record<string, number | null> {
    const s = src && typeof src === 'object' ? src : {};
    const out: Record<string, number | null> = {};
    for (const k of tierKeys) out[k] = this.sqNormNum(s[k], metric);
    return out;
  }

  private sqValidateTiers(
    cell: Record<string, number | null>,
    direction: string,
    tiers: Array<{ key: string; score: number }>,
  ): string | null {
    const vals = tiers.map((t) => cell[t.key]);
    if (vals.some((v) => v === null || v === undefined)) return null;
    const pairs = tiers.map((t, i) => ({ score: t.score, v: vals[i] as number }));
    for (let i = 1; i < pairs.length; i++) {
      const prev = pairs[i - 1];
      const cur = pairs[i];
      const ok = direction === 'pos' ? cur.v > prev.v : cur.v < prev.v;
      if (!ok) {
        const shown = tiers.map((t) => `${t.score}分=${cell[t.key]}`).join(' / ');
        return direction === 'pos'
          ? `高分档阈值须大于低分档（当前 ${shown}）`
          : `高分档阈值须小于低分档（当前 ${shown}）`;
      }
    }
    return null;
  }

  private sqMonthCells(month: string): Record<string, Record<string, Record<string, Record<string, number | null>>>> {
    const out: Record<string, Record<string, Record<string, Record<string, number | null>>>> = {};
    const all = this.sqLoadAll();
    const months = all.months && typeof all.months === 'object' ? all.months : {};
    const entry = months[month] && typeof months[month] === 'object' ? months[month] : {};
    const wxCols = this.sqWeatherCols(month);
    const tierMap = this.sqMonthTiers(month);
    for (const m of RT_METRICS) {
      const tierKeys = (tierMap[m.key] || []).map((t) => t.key);
      const perMetric: Record<string, Record<string, Record<string, number | null>>> = {};
      for (const dt of RT_DATE_TYPES) {
        const perWx: Record<string, Record<string, number | null>> = {};
        for (const wx of wxCols) {
          const cell = entry[m.key] && entry[m.key][dt.key] ? entry[m.key][dt.key] : {};
          perWx[wx.key] = this.sqNormTiers(cell[wx.key], m.key, tierKeys);
        }
        perMetric[dt.key] = perWx;
      }
      out[m.key] = perMetric;
    }
    return out;
  }

  private sqNormDateOverrides(incoming: any, month: string): Record<string, 'weekday' | 'weekend'> {
    const out: Record<string, 'weekday' | 'weekend'> = {};
    if (!incoming || typeof incoming !== 'object' || Array.isArray(incoming)) return out;
    const prefix = month + '-';
    for (const [k, v] of Object.entries(incoming)) {
      if (typeof k !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(k)) continue;
      if (!k.startsWith(prefix)) continue;
      if (v !== 'weekday' && v !== 'weekend') continue;
      out[k] = v;
    }
    return out;
  }

  private sqMonthDateOverrides(month: string): Record<string, 'weekday' | 'weekend'> {
    const all = this.sqLoadAll();
    const months = all.months && typeof all.months === 'object' ? all.months : {};
    const entry = months[month] && typeof months[month] === 'object' ? months[month] : {};
    return this.sqNormDateOverrides(entry.date_overrides, month);
  }

  private sqWeatherCols(month: string): Array<{ key: string; name: string }> {
    const names = this.weather.monthTiers(month)
      .tiers
      .map((t) => String((t as any).name ?? '').trim())
      .filter(Boolean);
    if (!names.length) return [{ key: 'normal', name: '不分天气' }];
    return names.map((name, i) => ({
      key: i < RT_WEATHER.length ? RT_WEATHER[i].key : `wx${i}`,
      name,
    }));
  }

  private sqNormWeight(v: unknown): number | null {
    if (v && typeof v === 'object' && !Array.isArray(v)) {
      const o = v as Record<string, unknown>;
      return this.sqNormWeight(o.weekday ?? o.weekend);
    }
    if (v === null || v === undefined || v === '') return null;
    const f = parseFloat(String(v));
    if (isNaN(f) || f < 0 || f > 100) return null;
    return Math.round(f * 100) / 100;
  }

  private sqNormRangeNum(v: unknown): number | null {
    if (v === null || v === undefined || v === '') return null;
    const f = parseFloat(String(v));
    if (isNaN(f) || !isFinite(f)) return null;
    return Math.round(f * 100) / 100;
  }

  private sqNormRange(v: unknown): { min: number | null; max: number | null } {
    const o = v && typeof v === 'object' && !Array.isArray(v) ? (v as Record<string, unknown>) : {};
    return { min: this.sqNormRangeNum(o.min), max: this.sqNormRangeNum(o.max) };
  }

  private sqMonthRanges(month: string): Record<string, { min: number | null; max: number | null }> {
    const out: Record<string, { min: number | null; max: number | null }> = {};
    const all = this.sqLoadAll();
    const months = all.months && typeof all.months === 'object' ? all.months : {};
    const entry = months[month] && typeof months[month] === 'object' ? months[month] : {};
    const rs = entry.ranges && typeof entry.ranges === 'object' ? entry.ranges : {};
    for (const m of RT_METRICS) out[m.key] = this.sqNormRange(rs[m.key]);
    return out;
  }

  private sqMonthWeights(month: string): Record<string, number | null> {
    const out: Record<string, number | null> = {};
    const all = this.sqLoadAll();
    const months = all.months && typeof all.months === 'object' ? all.months : {};
    const entry = months[month] && typeof months[month] === 'object' ? months[month] : {};
    const ws = entry.weights && typeof entry.weights === 'object' ? entry.weights : {};
    for (const m of RT_METRICS) out[m.key] = this.sqNormWeight(ws[m.key]);
    return out;
  }

  private sqNormKind(v: unknown): 'weight' | 'adjust' | null {
    const s = v === null || v === undefined ? '' : String(v);
    return SQ_KIND_KEYS.has(s) ? (s as 'weight' | 'adjust') : null;
  }

  private sqMonthKinds(month: string): Record<string, 'weight' | 'adjust' | null> {
    const out: Record<string, 'weight' | 'adjust' | null> = {};
    const all = this.sqLoadAll();
    const months = all.months && typeof all.months === 'object' ? all.months : {};
    const entry = months[month] && typeof months[month] === 'object' ? months[month] : {};
    const ks = entry.kinds && typeof entry.kinds === 'object' ? entry.kinds : {};
    for (const m of RT_METRICS) out[m.key] = this.sqNormKind(ks[m.key]);
    return out;
  }

  private sqNormLayering(v: unknown): string {
    const s = v === null || v === undefined ? '' : String(v);
    return SQ_LAYERING_KEYS.has(s) ? s : 'date_weather';
  }

  private sqMonthLayering(month: string): Record<string, string> {
    const out: Record<string, string> = {};
    const all = this.sqLoadAll();
    const months = all.months && typeof all.months === 'object' ? all.months : {};
    const entry = months[month] && typeof months[month] === 'object' ? months[month] : {};
    const ls = entry.layering && typeof entry.layering === 'object' ? entry.layering : {};
    for (const m of RT_METRICS) out[m.key] = this.sqNormLayering(ls[m.key]);
    return out;
  }

  serviceQualityTargetsGet(month?: string): unknown {
    month = month || currentMonth();
    const all = this.sqLoadAll();
    const months = all.months && typeof all.months === 'object' ? all.months : {};
    return {
      ok: true,
      month,
      configured: !!months[month],
      metrics: RT_METRICS,
      date_types: RT_DATE_TYPES,
      weather: this.sqWeatherCols(month),
      weather_configured: this.weather.monthTiers(month).tiers.length > 0,
      tiers: this.sqMonthTiers(month),
      targets: this.sqMonthCells(month),
      weights: this.sqMonthWeights(month),
      ranges: this.sqMonthRanges(month),
      kinds: this.sqMonthKinds(month),
      kinds_meta: SQ_KINDS,
      layering: this.sqMonthLayering(month),
      layering_meta: SQ_LAYERING,
      date_overrides: this.sqMonthDateOverrides(month),
      updated_at: all.updated_at || '',
      updated_by: all.updated_by || '',
    };
  }

  async serviceQualityTargetsPost(user: string, body: any): Promise<unknown> {
    const month = String((body && body.month) || '').trim();
    if (!/^\d{4}-\d{2}$/.test(month)) return { ok: false, error: 'month 须为 YYYY-MM 格式' };
    const incoming = (body && body.targets) || {};
    const tSrc = body && body.tiers && typeof body.tiers === 'object' && !Array.isArray(body.tiers)
      ? body.tiers as Record<string, unknown> : {};
    const tiersMap: Record<string, Array<{ key: string; score: number }>> = {};
    const tierErr: string[] = [];
    for (const m of RT_METRICS) {
      const raw = Array.isArray(tSrc[m.key]) ? (tSrc[m.key] as any[]) : [];
      if (!raw.length) {
        tiersMap[m.key] = [];
        continue;
      }
      const list: Array<{ key: string; score: number }> = [];
      const keys = new Set<string>();
      const scores: number[] = [];
      let dirty = false;
      for (const t of raw) {
        const key = t && typeof t === 'object' ? String((t as any).key ?? '').trim() : '';
        const score = t && typeof t === 'object' ? Number((t as any).score) : NaN;
        if (!key || keys.has(key) || !Number.isFinite(score) || score < 0 || score > 100) {
          dirty = true;
          break;
        }
        keys.add(key);
        scores.push(Math.round(score * 100) / 100);
        list.push({ key, score: Math.round(score * 100) / 100 });
      }
      if (dirty || list.length < 2 || new Set(scores).size !== scores.length) {
        tierErr.push(`${m.name}：档位不合法（需 ≥2 个档位且各档得分为 0~100 内互不相同的数值，或整体留空表示未设置）`);
        continue;
      }
      list.sort((a, b) => a.score - b.score);
      tiersMap[m.key] = list;
    }
    if (tierErr.length) return { ok: false, error: tierErr[0], errors: tierErr };
    const errors: string[] = [];
    const wxCols = this.sqWeatherCols(month);
    const out: Record<string, Record<string, Record<string, Record<string, number | null>>>> = {};
    for (const m of RT_METRICS) {
      const tiersIn = tiersMap[m.key];
      const tierKeys = tiersIn.map((t) => t.key);
      const perMetric: Record<string, Record<string, Record<string, number | null>>> = {};
      const src = incoming[m.key] && typeof incoming[m.key] === 'object' ? incoming[m.key] : {};
      for (const dt of RT_DATE_TYPES) {
        const perWx: Record<string, Record<string, number | null>> = {};
        const srcDt = src[dt.key] && typeof src[dt.key] === 'object' ? src[dt.key] : {};
        for (const wx of wxCols) {
          const tiers = this.sqNormTiers(srcDt[wx.key], m.key, tierKeys);
          const bad = this.sqValidateTiers(tiers, m.direction, tiersIn);
          if (bad) errors.push(`${m.name} / ${dt.name} / ${wx.name}：${bad}`);
          perWx[wx.key] = tiers;
        }
        perMetric[dt.key] = perWx;
      }
      out[m.key] = perMetric;
    }
    if (errors.length) return { ok: false, error: errors[0], errors };
    const kIn0 = (body && body.kinds) || {};
    const kindsIn: Record<string, 'weight' | 'adjust' | null> = {};
    for (const m of RT_METRICS) kindsIn[m.key] = this.sqNormKind(kIn0[m.key]);
    const wIn = (body && body.weights) || {};
    const weights: Record<string, number | null> = {};
    let weightFilled = 0;
    let weightSum = 0;
    for (const m of RT_METRICS) {
      const w = kindsIn[m.key] === 'adjust' ? null : this.sqNormWeight(wIn[m.key]);
      weights[m.key] = w;
      if (kindsIn[m.key] === 'weight' && w !== null) {
        weightFilled += 1;
        weightSum += w;
      }
    }
    if (weightFilled > 0 && Math.abs(weightSum - SQ_WEIGHT_SUM) > SQ_WEIGHT_SUM_TOL) {
      errors.push(`权重项合计 ${weightSum.toFixed(2)}%，应为 ${SQ_WEIGHT_SUM}%`);
    }
    const rIn = (body && body.ranges) || {};
    const ranges: Record<string, { min: number | null; max: number | null }> = {};
    for (const m of RT_METRICS) {
      const r = this.sqNormRange(rIn[m.key]);
      if (r.min !== null && r.max !== null && r.min > r.max) {
        errors.push(`${m.name}：得分区间下限不能大于上限（当前 ${r.min}~${r.max}）`);
      }
      ranges[m.key] = r;
    }
    if (errors.length) return { ok: false, error: errors[0], errors };
    const kinds: Record<string, 'weight' | 'adjust' | null> = { ...kindsIn };
    const lIn = (body && body.layering) || {};
    const layering: Record<string, string> = {};
    for (const m of RT_METRICS) layering[m.key] = this.sqNormLayering(lIn[m.key]);
    for (const m of RT_METRICS) {
      const L = layering[m.key];
      const rep = (dt: string, wx: string): [string, string] => {
        if (L === 'none') return ['weekday', 'normal'];
        if (L === 'date') return [dt, 'normal'];
        if (L === 'weather') return ['weekday', wx];
        return [dt, wx];
      };
      for (const dt of RT_DATE_TYPES) {
        for (const wx of wxCols) {
          const [rDt, rWx] = rep(dt.key, wx.key);
          if (rDt === dt.key && rWx === wx.key) continue;
          out[m.key][dt.key][wx.key] = { ...out[m.key][rDt][rWx] };
        }
      }
    }
    const dateOverrides = this.sqNormDateOverrides((body && body.date_overrides) || {}, month);
    const all = this.sqLoadAll();
    all.version = 1;
    all.months = all.months && typeof all.months === 'object' ? all.months : {};
    const prev = all.months[month] && typeof all.months[month] === 'object' ? all.months[month] : {};
    all.months[month] = {
      tiers: tiersMap, ...out, weights, ranges, kinds, layering, date_overrides: dateOverrides,
      ...(prev.weather_layering && typeof prev.weather_layering === 'object'
        ? { weather_layering: prev.weather_layering } : {}),
    };
    all.updated_at = nowStamp();
    all.updated_by = user || '';
    try {
      this.store.atomicWrite(this.sqPath(), all);
      await this.rawCache.invalidateAll();
      return { ok: true, ...(this.serviceQualityTargetsGet(month) as Record<string, unknown>) };
    } catch (e) {
      return { ok: false, error: `写入失败：${(e as Error).message}` };
    }
  }
}
