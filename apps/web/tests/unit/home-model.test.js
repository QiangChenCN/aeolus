import { describe, it, expect } from 'vitest';
import {
  beijingToday, shortTime, greet, formatDate, roleText,
  fmtRate, fmtInt, pct, summarizeAssessment, stationRows,
  summarizeStandard, summarizeRuns, summarizeAutoRuns,
} from '../../src/features/home/home-model.js';

describe('首页时间与文案口径', () => {
  it('归属日按北京时间（UTC+8）计算', () => {
    expect(beijingToday(Date.parse('2026-12-27T15:30:00Z'))).toBe('2026-12-27'); // 北京 23:30
    expect(beijingToday(Date.parse('2026-12-27T16:30:00Z'))).toBe('2026-12-28'); // 北京次日 00:30
    expect(beijingToday(Date.parse('2026-12-27T15:30:00+08:00'))).toBe('2026-12-27');
  });

  it('按北京时间小时问候', () => {
    expect(greet(Date.parse('2026-12-27T02:00:00Z'))).toBe('早上好'); // 北京 10:00
    expect(greet(Date.parse('2026-12-27T12:00:00+08:00'))).toBe('中午好');
    expect(greet(Date.parse('2026-12-27T20:00:00+08:00'))).toBe('晚上好');
  });

  it('日期与时间戳格式化', () => {
    expect(formatDate(Date.parse('2026-12-27T02:00:00+08:00'))).toBe('2026年12月27日 星期日');
    expect(shortTime('2026-12-27 10:24:05')).toBe('12-27 10:24');
  });

  it('角色与数值格式化', () => {
    expect(roleText('station')).toBe('站长');
    expect(roleText(null)).toBe('成员');
    expect(fmtInt(12345)).toBe('12,345');
    expect(fmtRate(null)).toBe('—');
    expect(fmtRate(97.654, 2)).toBe('97.65%');
    expect(pct(0, 0)).toBe(null);
  });
});

describe('服务质量今日汇总口径', () => {
  const rows = [
    {
      team_id: 't1', team_name: '黄江镇', pushed_order_volume: 100, delivery_completed: 90,
      t8_timeout: 5, complaint: 1, bad_review: 2, claim: 1, cancel_liable: 2,
      early_delivered: 1, avg_compound_overtime_sec: 120, total_score: 82.5,
      weather_level: '正常天', weather_key: 'normal',
    },
    {
      team_id: 't2', team_name: '长安万科', pushed_order_volume: 200, delivery_completed: 180,
      t8_timeout: 15, complaint: 2, bad_review: 1, claim: 0, cancel_liable: 3,
      early_delivered: 2, avg_compound_overtime_sec: 200, total_score: 61.2,
      weather_level: '轻微恶天', weather_key: 'light', data_status: 'partial',
    },
  ];

  it('按主看板口径汇总单量、违规、准时率与比率', () => {
    const s = summarizeAssessment(rows, { fetched_at: '2026-12-27 10:24:05', data_status: 'ok' });
    expect(s.pushed).toBe(300);
    expect(s.completed).toBe(270);
    expect(s.t8).toBe(20);
    expect(s.violation).toBe(7); // 投诉 3 + 差评 3 + 索赔 1
    expect(s.ontime).toBeCloseTo((270 - 20) / 270 * 100);
    expect(s.unsat).toBeCloseTo((3 * 5 + 3 * 5 + 1) / 300 * 100);
    expect(s.fulfill).toBeCloseTo(270 / (270 + 5 + 3 * 2) * 100);
    expect(s.avgCompoundOvertime).toBeCloseTo((120 * 90 + 200 * 180) / 270);
    expect(s.stationCount).toBe(2);
    expect(s.fetchedAt).toBe('2026-12-27 10:24:05');
    expect(s.partial).toBe(true);
  });

  it('站点按风险（T8超时 + 违规）降序，异常置顶', () => {
    const list = stationRows(rows);
    expect(list.map((r) => r.teamId)).toEqual(['t2', 't1']);
    expect(list[0].risk).toBe(18);
    expect(list[1].risk).toBe(9);
    expect(list[0].weatherKey).toBe('light');
    expect(list[0].score).toBe(61.2);
  });

  it('空快照返回零值且不抛错', () => {
    const s = summarizeAssessment(null);
    expect(s.pushed).toBe(0);
    expect(s.ontime).toBe(null);
    expect(s.partial).toBe(false);
    expect(stationRows(null)).toEqual([]);
  });
});

describe('标准达成与运行态汇总', () => {
  it('按天应排汇总排班/达标率并排出低达标站点', () => {
    const s = summarizeStandard([
      { team_id: 't1', team_name: '黄江镇', scale_target: 20, scheduled_num: 19, achieved_num: 18, expected_achievable_num: 19, threshold_count: 18, cap_count: 22 },
      { team_id: 't2', team_name: '长安万科', scale_target: 30, scheduled_num: 26, achieved_num: 21, expected_achievable_num: 24, threshold_count: 27, cap_count: 33 },
    ], { data_time: '2026-12-27 09:00:00' });
    expect(s.scaleTarget).toBe(50);
    expect(s.achieved).toBe(39);
    expect(s.achievedRate).toBeCloseTo(39 / 50 * 100);
    expect(s.scheduleRate).toBeCloseTo(45 / 50 * 100);
    expect(s.stations[0].teamId).toBe('t2');
    expect(s.dataTime).toBe('2026-12-27 09:00:00');
  });

  it('自动任务与运行记录汇总', () => {
    expect(summarizeAutoRuns({ stats: { success: 3, failed: 1, running: 1, retrying: 2 }, next: { remind_at: '2026-12-27T10:30:00', title: '早班巡检' } }))
      .toMatchObject({ success: 3, failed: 1, active: 3, next: { time: '2026-12-27 10:30', title: '早班巡检' } });
    expect(summarizeRuns([{ run_id: '1', status: 'success' }], ['a'], null)).toMatchObject({ total: 1, success: 1, active: 1 });
  });
});
