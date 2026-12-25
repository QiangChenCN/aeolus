import { computeStandard, fmtHMS, formatReply } from './format-reply.js';
import { RiderQueryResult } from './rider-query.service.js';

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
    valid_duration_sec: 7 * 3600 + 30 * 60 + 15,
    online_duration_sec: 8 * 3600 + 5 * 60 + 3,
    full_day_carry_sec: 2.5 * 3600,
  };

  it('三项时长按 x小时x分钟x秒 展示', () => {
    const text = formatReply('123', data, true, LEVELS, 4);
    expect(text).toContain('在线总时长：8小时5分钟3秒');
    expect(text).toContain('有效时长：**7小时30分钟15秒**');
    expect(text).toContain('全天背单时长：2小时30分钟0秒');
  });

  it('回复中显示背单时长不足时不给出等级', () => {
    const text = formatReply('123', data, true, LEVELS, 4);
    expect(text).toContain('未达标（背单时长不足）');
    expect(text).toContain('距背单门槛还差：1.5 小时');
  });

  it('背单时长未知时给出对应提示', () => {
    const text = formatReply('123', { ...data, full_day_carry_hours: null, full_day_carry_sec: null }, true, LEVELS, 4);
    expect(text).toContain('全天背单时长：—');
    expect(text).toContain('背单时长未知');
  });
});

describe('fmtHMS', () => {
  it('按时分秒拆分，不足两位不补零', () => {
    expect(fmtHMS(3661)).toBe('1小时1分钟1秒');
    expect(fmtHMS(59)).toBe('0小时0分钟59秒');
    expect(fmtHMS(0)).toBe('0小时0分钟0秒');
  });

  it('缺失或非法值显示 —', () => {
    expect(fmtHMS(null)).toBe('—');
    expect(fmtHMS(undefined)).toBe('—');
    expect(fmtHMS(NaN)).toBe('—');
  });
});
