import { StdAchievementBot } from './std-achievement.bot.js';
import { IncomingMessage } from '../../bot.interface.js';
import { RiderQueryResult } from './rider-query.service.js';

const LEVELS = [
  { level: 1, orders: 18, hours: 6 },
  { level: 2, orders: 21, hours: 6 },
];

const rider: RiderQueryResult = {
  status: 'ok',
  rider_name: '张三',
  knight_id: '123',
  team_id: 917521130,
  team_name: '黄江镇站',
  order_detail: { total_success: 25, valid: 25, reverse: 0, reassign: 0 },
  valid_duration_hours: 7,
  online_duration_hours: 8,
  full_day_carry_hours: 2.5,
  valid_duration_sec: 7 * 3600 + 30 * 60 + 15,
  online_duration_sec: 8 * 3600 + 5 * 60 + 3,
  full_day_carry_sec: 2.5 * 3600,
};

const msg = { rawText: '张三' } as IncomingMessage;

/** 构造只依赖「考核设置」桩的 bot，避免触达数据库/网关。 */
function makeBot(settings: Record<string, unknown>, data: RiderQueryResult = rider) {
  const riderQuery = { query: jest.fn().mockResolvedValue(data) };
  const appConfig = {
    getStandardGradeSettings: () => settings,
    getStandardGradeLevels: () => LEVELS,
  };
  return new StdAchievementBot(
    { get: () => undefined } as any,
    riderQuery as any,
    appConfig as any,
    { get: () => 'cookie', file: () => '/tmp/cookie.txt' } as any,
  );
}

/** 全天背单门槛来自「实时监控 → 考核设置 → 标准达成设置」，不再由实例覆盖。 */
describe('StdAchievementBot 背单时长门槛', () => {
  it('按 (月,站) 读取 carry_min_hours 并据此评级', async () => {
    const bot = makeBot({
      default: { carry_min_hours: 4 },
      teams: { '917521130': { carry_min_hours: 6 } },
    });
    const reply = await bot.onMessage(msg);
    expect(reply).toBeDefined();
    expect(reply!.content).toContain('距背单门槛还差：3.5 小时');
  });

  it('站点使用默认模板时取 default.carry_min_hours', async () => {
    const bot = makeBot({
      default: { carry_min_hours: 2 },
      teams: { '917521130': {} },
    });
    const reply = await bot.onMessage(msg);
    expect(reply!.content).not.toContain('背单时长不足');
    expect(reply!.content).toContain('运力等级：**标准 2**');
  });

  it('站点未配置考核标准时仍提示先去考核设置维护', async () => {
    const bot = makeBot({ default: { carry_min_hours: 4 }, teams: {} });
    const reply = await bot.onMessage(msg);
    expect(reply!.state).toBe('error');
    expect(reply!.content).toContain('考核设置');
  });

  it('自检列出未配置考核标准与风神 Cookie 缺失', async () => {
    const okBot = makeBot({ default: { carry_min_hours: 4 }, teams: { '917521130': {} } });
    const ok = await okBot.check();
    expect(ok.ok).toBe(true);
    expect(ok.detail).toContain('风神 Cookie 已就绪');

    const badBot = new StdAchievementBot(
      { get: () => undefined } as any,
      { query: jest.fn() } as any,
      { getStandardGradeSettings: () => ({ default: {}, teams: {} }), getStandardGradeLevels: () => LEVELS } as any,
      { get: () => null, file: () => '/tmp/cookie.txt' } as any,
    );
    const bad = await badBot.check();
    expect(bad.ok).toBe(false);
    expect(bad.detail).toContain('考核设置未配置站点档位');
    expect(bad.detail).toContain('风神 Cookie 未就绪');
    const diag = await badBot.diag();
    expect((diag.grade as any).expectedTeamIds).toContain('917521130');
  });
});
