import { readFileSync } from 'node:fs';
import * as path from 'node:path';
import { describe, it, expect } from 'vitest';
import {
  num, pct, cardFmt, rateSort, fmtRate, scoreBelowFull,
  weatherSeverityRank, weatherSort, adverseRatioCls, scoreOf, targetCls,
} from '../../src/features/assessment-board/service-quality-helpers.js';

const CROSS_LANG_CASES = JSON.parse(
  readFileSync(path.resolve(process.cwd(), '../../config/tier-score-cases.json'), 'utf-8'),
).cases;

describe('服务质量看板共享工具（实时/历史视图共用）', () => {
  it('num / pct 数值兜底与全精度比率', () => {
    expect(num('12')).toBe(12);
    expect(num(undefined)).toBe(0);
    expect(num('abc')).toBe(0);
    expect(pct(1, 4)).toBe(25);
    expect(pct(1, 0)).toBeNull();
  });

  it('cardFmt / fmtRate 展示精度', () => {
    expect(cardFmt(1.2345, { digits: 2 })).toBe('1.23');
    expect(cardFmt(0, { none: true })).toBe('—');
    expect(fmtRate(97.65, 2)).toBe('97.65%');
    expect(fmtRate(97.654, 2)).toBe('97.65%');
    expect(fmtRate(null)).toBe('—');
  });

  it('rateSort 把 null 沉底（升降序皆然）', () => {
    const rows = [{ r: 1 }, { r: null }, { r: 3 }];
    expect(rows.sort(rateSort('r')).map((x) => x.r)).toEqual([1, 3, null]);
  });

  it('天气严重度排序：固定四级 + wx 扩展 + 未知沉底', () => {
    expect(weatherSeverityRank('normal')).toBe(0);
    expect(weatherSeverityRank('severe')).toBe(3);
    expect(weatherSeverityRank('wx4')).toBe(8);
    expect(weatherSeverityRank('bogus')).toBe(-1);
    const rows = [{ weather_key: 'severe' }, { weather_key: 'normal' }, { weather_key: 'bogus' }];
    // 未知键 rank=-1 排最前（保持既有线上行为，不在本次重构中改变口径）；
    // null（无 weather_key 且 weather_level 未命中）才由 weatherSort 沉底。
    expect(rows.sort(weatherSort).map((r) => r.weather_key)).toEqual(['bogus', 'normal', 'severe']);
  });

  it('scoreBelowFull / adverseRatioCls 阈值', () => {
    expect(scoreBelowFull(99)).toBe(true);
    expect(scoreBelowFull(100)).toBe(false);
    expect(scoreBelowFull(null)).toBe(false);
    expect(adverseRatioCls(36)).toBe('dv-ratio-danger');
    expect(adverseRatioCls(11)).toBe('dv-ratio-warn');
    expect(adverseRatioCls(5)).toBe('dv-ratio-ok');
  });

  describe('scoreOf 跨语言打分夹具（与 Python score_metric 逐例对齐）', () => {
    it.each(CROSS_LANG_CASES.map((c) => [c.name, c]))('%s', (_name, c) => {
      const got = scoreOf(c.value, c.cell, c.tier_scores);
      if (c.expected === null) expect(got).toBeNull();
      else expect(got).toBeCloseTo(c.expected, 9);
    });
  });

  describe('targetCls 分段线性打分着色（与 Python score_metric 同口径）', () => {
    const tiers = { t0: 60, t60: 80, t100: 100 }; // pos：阈值随得分递增

    it('未配置 / 缺锚点 → is-none', () => {
      expect(targetCls(80, null, 'pos')).toBe('is-none');
      expect(targetCls(80, { t0: 60 }, 'pos')).toBe('is-none');
    });

    it('pos：达最高档→ok，中间档→warn，低档→bad/deep', () => {
      expect(targetCls(100, tiers, 'pos')).toBe('is-ok');
      expect(targetCls(80, tiers, 'pos')).toBe('is-warn');
      expect(targetCls(70, tiers, 'pos')).toBe('is-bad');
      expect(targetCls(60, tiers, 'pos')).toBe('is-deep');
    });

    it('neg：阈值随得分递减，方向自动识别', () => {
      const neg = { t0: 10, t60: 5, t100: 1 };
      expect(targetCls(1, neg, 'neg')).toBe('is-ok');
      expect(targetCls(5, neg, 'neg')).toBe('is-warn');
      expect(targetCls(10, neg, 'neg')).toBe('is-deep');
    });

    it('自定义档位得分映射生效', () => {
      const scores = { t0: 0, t60: 50, t100: 90 };
      expect(targetCls(100, tiers, 'pos', scores)).toBe('is-ok');
    });
  });
});
