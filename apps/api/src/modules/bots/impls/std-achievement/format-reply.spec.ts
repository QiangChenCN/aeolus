import { computeStandard, formatReply } from './format-reply';
import { RiderQueryResult } from './rider-query.service';

const LEVELS = [
  { level: 1, orders: 18, hours: 6 },
  { level: 2, orders: 21, hours: 6 },
];

describe('computeStandard 全天背单门槛', () => {
  it('门槛为 0 时不考核背单时长', () => {
    const r = computeStandard(25, 7, LEVELS, null, 0);
    expect(r).not.toBeNull();
    expect(r!.current).toBe(2);
    expect(r!.carry_unknown).toBe(false);
    expect(r!.carry_short).toBe(false);
    expect(r!.gap_carry).toBeNull();
  });

  it('背单时长达到门槛时正常评级', () => {
    const r = computeStandard(25, 7, LEVELS, 5, 4);
    expect(r!.current).toBe(2);
    expect(r!.carry_short).toBe(false);
    expect(r!.gap_carry).toBe(0);
  });

  it('背单时长不足时等级归零并给出缺口', () => {
    const r = computeStandard(25, 7, LEVELS, 2.5, 4);
    expect(r!.current).toBe(0);
    expect(r!.carry_short).toBe(true);
    expect(r!.carry_unknown).toBe(false);
    expect(r!.gap_carry).toBe(1.5);
  });

  it('背单时长缺失时不判达成也不判未达成', () => {
    const r = computeStandard(25, 7, LEVELS, null, 4);
    expect(r!.current).toBe(0);
    expect(r!.carry_unknown).toBe(true);
    expect(r!.carry_short).toBe(false);
    expect(r!.gap_carry).toBeNull();
  });
});

describe('formatReply 背单展示', () => {
  const data: RiderQueryResult = {
    status: 'ok',
    rider_name: '张三',
    knight_id: '123',
    team_name: '黄江镇站',
    order_detail: { total_success: 25, valid: 25, reverse: 0, reassign: 0 },
    valid_duration_hours: 7,
    online_duration_hours: 8,
    full_day_carry_hours: 2.5,
  };

  it('回复中显示背单时长与门槛，且门槛不足时不给出等级', () => {
    const text = formatReply('123', data, true, LEVELS, 4);
    expect(text).toContain('全天背单时长：2.5 小时（门槛 4）');
    expect(text).toContain('未达标（背单时长不足）');
    expect(text).toContain('距背单门槛还差：1.5 小时');
  });

  it('背单时长未知时给出对应提示', () => {
    const text = formatReply('123', { ...data, full_day_carry_hours: null }, true, LEVELS, 4);
    expect(text).toContain('背单时长未知');
  });
});
