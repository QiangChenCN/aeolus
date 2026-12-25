import { Injectable } from '@nestjs/common';
import * as fs from 'fs';
import { currentMonth, nowIso } from '../../common/date.util.js';
import { dirs } from '../../config/paths.js';
import { RawCacheService } from '../../infra/fetch/storage/raw-cache.service.js';
import { ConfigFileStoreService } from './config-file-store.service.js';

/** 时段配置（按月）。唯一落盘位置仍是 Python 计算侧读取的 analytics/core。 */
@Injectable()
export class PeriodConfigService {
  constructor(
    private readonly store: ConfigFileStoreService,
    private readonly rawCache: RawCacheService,
  ) {}

  private periodDurationH(start: string, end: string): number {
    const [sh, sm] = start.split(':').map(Number);
    const [eh, em] = end.split(':').map(Number);
    let mins = eh * 60 + em - (sh * 60 + sm);
    if (mins <= 0) mins += 1440;
    return Math.round((mins / 60) * 100) / 100;
  }

  private periodEditableFor(month: string): boolean {
    return month >= currentMonth();
  }

  private periodPath(month: string): string {
    return dirs.computeAnalyticsCore(`period_config_${month}.json`);
  }

  private periodRead(month: string): any | null {
    const d = this.store.readJson(this.periodPath(month));
    if (!d || !Array.isArray(d.periods)) return null;
    return d;
  }

  private periodLoad(month?: string) {
    month = month || currentMonth();
    const d = this.periodRead(month);
    let periods: any[];
    let updatedAt: string | null;
    let updatedBy = '';
    if (d === null) {
      periods = [];
      updatedAt = null;
    } else {
      periods = d.periods.map((x: any) => ({ ...x }));
      updatedAt = d.updated_at;
      updatedBy = d.updated_by || '';
    }
    for (const p of periods) {
      try {
        p.period_duration_h = this.periodDurationH(p.start, p.end);
      } catch {
        p.period_duration_h = null;
      }
      if (p.effective_online_req_h === null || p.effective_online_req_h === undefined) {
        p.effective_online_req_h = p.duration_h !== undefined ? p.duration_h : p.period_duration_h;
      }
      try {
        p.effective_online_req_h = Math.round(parseFloat(p.effective_online_req_h) * 100) / 100;
      } catch {
        p.effective_online_req_h = p.period_duration_h;
      }
      try {
        let w = parseFloat(p.weight !== undefined && p.weight !== null ? String(p.weight) : '100');
        if (w < 0 || w > 100) w = 100;
        p.weight = Math.round(w * 100) / 100;
      } catch {
        p.weight = 100;
      }
      try {
        let c = parseFloat(p.coefficient !== undefined && p.coefficient !== null ? String(p.coefficient) : '1');
        if (c < 0 || c > 10) c = 1;
        p.coefficient = Math.round(c * 100) / 100;
      } catch {
        p.coefficient = 1;
      }
    }
    return {
      ok: true,
      schema_version: 3,
      month,
      configured: d !== null,
      updated_at: updatedAt,
      updated_by: updatedBy,
      periods,
      editable: this.periodEditableFor(month),
    };
  }

  private periodNormPeriod(p: any): any {
    if (!p || typeof p !== 'object') throw new Error('时段项须为对象');
    const start = String(p.start || '').trim();
    const end = String(p.end || '').trim();
    const name = String(p.name || '').trim();
    if (!/^([01][0-9]|2[0-3]):[0-5][0-9]$/.test(start)) {
      throw new Error(`开始时间格式须为 HH:MM: ${start}`);
    }
    if (!/^([01][0-9]|2[0-3]):[0-5][0-9]$/.test(end)) {
      throw new Error(`结束时间格式须为 HH:MM: ${end}`);
    }
    if (!name) throw new Error('时段名称不能为空');
    const orders = parseInt(String(p.orders), 10);
    if (isNaN(orders)) throw new Error('单量要求须为整数');
    if (orders < 0) throw new Error('单量要求不能为负数');
    const req = parseFloat(String(p.effective_online_req_h));
    if (isNaN(req)) throw new Error('有效在线时长要求须为数字');
    if (req < 0) throw new Error('有效在线时长要求不能为负数');
    const weight = parseFloat(p.weight !== undefined && p.weight !== null ? String(p.weight) : '100');
    if (isNaN(weight)) throw new Error('时段权重须为数字');
    if (weight < 0 || weight > 100) throw new Error('时段权重须在 0-100 之间（百分比）');
    const coefficient = parseFloat(p.coefficient !== undefined && p.coefficient !== null ? String(p.coefficient) : '1');
    if (isNaN(coefficient)) throw new Error('时段系数须为数字');
    if (coefficient < 0 || coefficient > 10) throw new Error('时段系数须在 0-10 之间');
    return {
      start,
      end,
      name,
      orders,
      weight: Math.round(weight * 100) / 100,
      coefficient: Math.round(coefficient * 100) / 100,
      period_duration_h: this.periodDurationH(start, end),
      effective_online_req_h: Math.round(req * 100) / 100,
    };
  }

  private async periodSave(periods: unknown, month: string | undefined, user: string): Promise<unknown> {
    month = month || currentMonth();
    if (!/^\d{4}-\d{2}$/.test(month)) return { ok: false, error: 'month 须为 YYYY-MM 格式' };
    if (month < currentMonth()) return { ok: false, error: `历史月份（${month}）不可编辑` };
    if (!Array.isArray(periods)) return { ok: false, error: 'periods 须为数组' };
    let normed: any[];
    try {
      normed = (periods as unknown[]).map((x) => this.periodNormPeriod(x));
    } catch (e) {
      return { ok: false, error: (e as Error).message };
    }
    const data = {
      schema_version: 3,
      month,
      updated_at: nowIso(),
      updated_by: user || '',
      periods: normed,
    };
    try {
      this.store.atomicWrite(this.periodPath(month), data);
      await this.rawCache.invalidateAll();
      return { ok: true, ...(this.periodLoad(month) as Record<string, unknown>) };
    } catch (e) {
      return { ok: false, error: `写入失败：${(e as Error).message}` };
    }
  }

  periodConfigGet(month?: string): unknown {
    return this.periodLoad(month);
  }

  async periodConfigPost(body: any, user: string): Promise<unknown> {
    return this.periodSave(body && body.periods, body && body.month, user);
  }

  periodMonthsGet(): unknown {
    let files: string[] = [];
    try {
      files = fs.readdirSync(dirs.computeAnalyticsCore());
    } catch {
      files = [];
    }
    const months: string[] = [];
    for (const f of files) {
      const m = /^period_config_(\d{4}-\d{2})\.json$/.exec(f);
      if (m) months.push(m[1]);
    }
    const cur = currentMonth();
    if (!months.includes(cur)) months.push(cur);
    return { ok: true, months: [...new Set(months)].sort().reverse(), current: cur };
  }
}
