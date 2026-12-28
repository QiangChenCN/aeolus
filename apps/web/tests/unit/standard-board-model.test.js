import { describe, it, expect } from 'vitest';
import {
  ALL_SENTINEL, apiErrorOf, boundsFor, cmpVal, countBounds, fmtDur, fmtPct,
  gradientRateColor, humanizeErr, riderSortVal, sortOverview, sortRows, totalRowOf,
} from '../../src/features/standard/standard-board-model.js';

const GRADE_CFG = {
  default: { threshold: 80, cap: 110 },
  teams: { '11': { threshold: 80, cap: 110 }, '12': { threshold: 80, cap: 110 } },
};

const ROWS = [
  {
    team_id: '11', team_name: '黄江镇站', scale_target: 100, scheduled_num: 90, schedule_rate: 90,
    rider_with_order: 88, achieved_num: 70, achieved_rate: 70,
    expected_achievable_num: 80, expected_scheduled_num: 60, expected_unscheduled_num: 20,
    expected_achievable_rate: 80, scheduled_expected_achievable_rate: 60,
    threshold_count: 80, cap_count: 110, std1: 10, std2: 20, std3: 15, std4: 5, std5: 1,
  },
  {
    team_id: '12', team_name: '松山湖站', scale_target: 50, scheduled_num: 50, schedule_rate: 100,
    rider_with_order: 50, achieved_num: 45, achieved_rate: 90,
    expected_achievable_num: 48, expected_scheduled_num: 44, expected_unscheduled_num: 4,
    expected_achievable_rate: 96, scheduled_expected_achievable_rate: 88,
    threshold_count: 40, cap_count: 55,
  },
];

describe('标准达成看板派生模型', () => {
  it('合计行按分子/分母汇总，门槛/封顶对未配置站点跳过', () => {
    const t = totalRowOf(ROWS);
    expect(t.scale_target).toBe(150);
    expect(t.scheduled_num).toBe(140);
    expect(t.schedule_rate).toBe(93.3);
    expect(t.achieved_num).toBe(115);
    expect(t.achieved_rate).toBe(76.7);
    expect(t.expected_achievable_num).toBe(128);
    expect(t.expected_scheduled_num).toBe(104);
    expect(t.expected_unscheduled_num).toBe(24);
    expect(t.expected_achievable_rate).toBe(85.3);
    expect(t.scheduled_expected_achievable_rate).toBe(74.3);
    expect(t.threshold_count).toBe(120);
    expect(t.cap_count).toBe(165);
    expect(t._isTotal).toBe(true);

    const partial = totalRowOf([{ ...ROWS[0], cap_count: null }]);
    expect(partial.threshold_count).toBe(80);
    expect(partial.cap_count).toBe(null);
  });

  it('渐变配色沿用门槛/封顶百分比配置，合计行按人数换算', () => {
    expect(countBounds(ROWS[0]).threshold).toBeCloseTo(80);
    expect(countBounds(ROWS[0]).cap).toBeCloseTo(110);
    expect(boundsFor(totalRowOf(ROWS), GRADE_CFG).threshold).toBeCloseTo(80);
    expect(boundsFor(totalRowOf(ROWS), GRADE_CFG).cap).toBeCloseTo(110);
    expect(gradientRateColor(ROWS[0], 'achieved_rate', GRADE_CFG)).toBe('#f56c6c');
    expect(gradientRateColor(ROWS[1], 'achieved_rate', GRADE_CFG)).toMatch(/^rgb\(/);
    expect(gradientRateColor(
      { ...ROWS[0], threshold_count: null, cap_count: null },
      'achieved_rate',
      { default: { threshold: null, cap: null }, teams: {} },
    )).toBe(null);
  });

  it('风险优先排序把低于门槛的站点置顶，并支持其他排序键', () => {
    expect(sortOverview(ROWS, 'risk', GRADE_CFG).map((r) => r.team_id)).toEqual(['11', '12']);
    expect(sortOverview(ROWS, 'achieved_desc', GRADE_CFG).map((r) => r.team_id)).toEqual(['12', '11']);
    expect(sortOverview(ROWS, 'target_desc', GRADE_CFG).map((r) => r.team_id)).toEqual(['11', '12']);
    expect(sortRows(ROWS, 'achieved_rate', 'ascending').map((r) => r.team_id)).toEqual(['11', '12']);
  });

  it('格式化与骑手排序维持原口径', () => {
    expect(fmtPct(null)).toBe('—');
    expect(fmtPct(76.67)).toBe('76.7%');
    expect(fmtDur(130)).toBe('02小时10分钟');
    expect(cmpVal('松山湖站', '黄江镇站')).toBeGreaterThan(0);
    expect(riderSortVal({ achieved_standard: '标准4' }, 'achieved_standard')).toBe(4);
    expect(riderSortVal({ online_status_code: 3 }, 'online_status_code')).toBe(0);
    expect(ALL_SENTINEL).toBe('__all__');
  });

  it('HTTP 200 的 ok:false / data_status:error 被提取为明确错误，网络异常保留原始码', () => {
    expect(apiErrorOf({ ok: false, error: 'Python traceback', code: 'E' })).toBe('Python traceback（E）');
    expect(apiErrorOf({ ok: true, data_status: 'error', error: '计算失败' })).toBe('计算失败');
    expect(apiErrorOf({ ok: true, rows: [] })).toBe('');
    expect(humanizeErr('refresh failed: EAI_AGAIN')).toContain('DNS 解析失败');
  });
});
