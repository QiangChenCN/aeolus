import { describe, it, expect } from 'vitest';
import {
  TONE_TEXT, metricTone, ratioTone, scoreTone, sortStations, summarizeRows, toneOfTargetCls, violationOf,
} from '../../src/features/assessment-board/service-quality-realtime-model.js';

const row = (over = {}) => ({
  team_id: 1,
  team_name: '甲站',
  pushed_order_volume: 100,
  delivery_completed: 96,
  t8_timeout: 4,
  complaint: 1,
  bad_review: 2,
  claim: 1,
  cancel_liable: 3,
  early_delivered: 2,
  total_score: 92,
  t8_ontime_rate: 98.2,
  fulfillment_rate: 98.5,
  unsat_rate: 0.2,
  t8_ontime_tiers: { t0: 90, t60: 95, t100: 98 },
  fulfillment_tiers: { t0: 92, t60: 96, t100: 98 },
  unsat_tiers: { t0: 1.5, t60: 0.8, t100: 0.2 },
  tier_scores: {
    ontime_rate: { t0: 0, t60: 60, t100: 100 },
    delivery_rate: { t0: 0, t60: 60, t100: 100 },
    unsat_rate: { t0: 0, t60: 60, t100: 100 },
  },
  ...over,
});

describe('服务质量实时看板派生模型', () => {
  it('violationOf 按五类合计（与违规下钻口径一致）', () => {
    expect(violationOf(row())).toBe(9);
    expect(violationOf(row({ complaint: 0, bad_review: 0, claim: 0, cancel_liable: 0, early_delivered: 0 }))).toBe(0);
  });

  it('scoreTone / ratioTone / toneOfTargetCls / TONE_TEXT 档位', () => {
    expect(scoreTone(100)).toBe('ok');
    expect(scoreTone(85)).toBe('warn');
    expect(scoreTone(72)).toBe('bad');
    expect(scoreTone(50)).toBe('deep');
    expect(scoreTone(null)).toBe('none');
    expect(ratioTone(8, 10)).toBe('ok');
    expect(ratioTone(6, 10)).toBe('warn');
    expect(ratioTone(5, 10)).toBe('bad');
    expect(ratioTone(0, 0)).toBe('none');
    expect(toneOfTargetCls('is-ok')).toBe('ok');
    expect(TONE_TEXT.none).toBe('— 未配置');
  });

  it('metricTone 按目标线判档；未配置落 none 不误判风险', () => {
    const tiers = { t0: 90, t60: 95, t100: 98 };
    const scores = { t0: 0, t60: 60, t100: 100 };
    expect(metricTone(98.5, tiers, 'pos', scores)).toBe('ok');
    expect(metricTone(95, tiers, 'pos', scores)).toBe('warn');
    expect(metricTone(92, tiers, 'pos', scores)).toBe('bad');
    expect(metricTone(90, tiers, 'pos', scores)).toBe('deep');
    expect(metricTone(95, null, 'pos', scores)).toBe('none');
  });

  it('summarizeRows 全精度聚合比率、按单量加权总得分、逐站目标线达标数', () => {
    const rows = [
      row(),
      row({ team_id: 2, team_name: '乙站', pushed_order_volume: 300, delivery_completed: 294, t8_timeout: 6,
        total_score: 80, t8_ontime_rate: 98, t8_ontime_tiers: null,
        fulfillment_rate: 98.5, unsat_rate: 0.1 }),
    ];
    const s = summarizeRows(rows);
    expect(s.pushed).toBe(400);
    expect(s.completed).toBe(390);
    expect(s.t8).toBe(10);
    expect(s.violation).toBe(18);
    expect(s.ontime).toBeCloseTo((390 - 10) / 390 * 100, 9);
    expect(s.fulfill).toBeCloseTo(390 / (390 + 6 + 4 * 2) * 100, 9);
    expect(s.unsat).toBeCloseTo((2 * 5 + 4 * 5 + 2) / 400 * 100, 9);
    expect(s.score).toBeCloseTo((92 * 100 + 80 * 300) / 400, 9);
    expect(s.okCount).toBe(1);
    // 甲站三项全达标；乙站 T8 目标线未配置落 none（不达标），另两项按甲站同源目标判档
    expect(s.metricOk.t8_ontime).toBe(1);
    expect(s.metricOk.fulfill).toBe(2);
    expect(s.metricOk.unsat).toBe(2);
  });

  it('sortStations 风险优先与各排序键', () => {
    const a = row({ team_id: 1, team_name: '甲', pushed_order_volume: 100, total_score: 90, t8_timeout: 2, complaint: 1, bad_review: 0, claim: 0, cancel_liable: 0, early_delivered: 0 });
    const b = row({ team_id: 2, team_name: '乙', pushed_order_volume: 300, total_score: 70, t8_timeout: 10, complaint: 2, bad_review: 1, claim: 0, cancel_liable: 1, early_delivered: 0 });
    expect(sortStations([a, b], 'risk').map((r) => r.team_name)).toEqual(['乙', '甲']);
    expect(sortStations([b, a], 'score').map((r) => r.team_name)).toEqual(['乙', '甲']);
    expect(sortStations([a, b], 'pushed').map((r) => r.team_name)).toEqual(['乙', '甲']);
    expect(sortStations([a, b], 't8').map((r) => r.team_name)).toEqual(['乙', '甲']);
    expect(sortStations([a, b], 'violation').map((r) => r.team_name)).toEqual(['乙', '甲']);
  });
});
