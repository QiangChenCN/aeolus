import * as fs from 'fs';
import { fileURLToPath } from 'node:url';
import * as os from 'os';
import * as path from 'path';

/**
 * H1 行为锁定：ConfigService 拆成门面 + 六个领域服务后，以下对外语义必须逐字不变。
 * 测试用临时仓库根隔离所有落盘文件，避免碰真实 runtime / dashboard 配置。
 */
const __dirname = path.dirname(fileURLToPath(import.meta.url));
const REPO_ROOT = path.resolve(__dirname, '../../../../..');

describe('ConfigService 门面行为拆分护栏', () => {
  let tmpRoot: string;
  let originalRepoRoot: string | undefined;
  let svc: any;
  let invalidateAll: jest.Mock;
  let fetchAll: jest.Mock;

  beforeAll(async () => {
    tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'aeolus-config-h1-'));
    fs.mkdirSync(path.join(tmpRoot, 'config'), { recursive: true });
    for (const name of ['paths.json', 'assessment-rules.json']) {
      fs.copyFileSync(path.join(REPO_ROOT, 'config', name), path.join(tmpRoot, 'config', name));
    }
    originalRepoRoot = process.env.AEOLUS_REPO_ROOT;
    process.env.AEOLUS_REPO_ROOT = tmpRoot;

    invalidateAll = jest.fn(async () => undefined);
    fetchAll = jest.fn(async () => ({
      ok: true,
      teams: [],
      fallback: [],
      source: 'test',
      error: null,
    }));

    jest.resetModules();
    const { ConfigService } = (await import('./config.service.js')) as {
      ConfigService: new (...args: any[]) => any;
    };
    svc = new ConfigService(
      { get: () => undefined } as any,
      { fetchAll } as any,
      { invalidateAll } as any,
    );
  });

  afterAll(() => {
    if (originalRepoRoot === undefined) delete process.env.AEOLUS_REPO_ROOT;
    else process.env.AEOLUS_REPO_ROOT = originalRepoRoot;
    if (tmpRoot) fs.rmSync(tmpRoot, { recursive: true, force: true });
  });

  beforeEach(() => invalidateAll.mockClear());

  it('isConfigPath 仍只认八个配置端点', () => {
    const known = [
      '/api/standard/grade-global',
      '/api/service-quality/targets',
      '/api/service-quality/weather',
      '/api/attend-period/config',
      '/api/attend-period/months',
      '/api/delivery-timeout/teams',
      '/api/assessment/teams',
      '/api/im-contact/teams',
    ];
    for (const p of known) expect(svc.isConfigPath(p)).toBe(true);
    expect(svc.isConfigPath('/api/delivery-timeout/orders')).toBe(false);
    expect(svc.isConfigPath('/')).toBe(false);
  });

  it('dispatch 对未知端点与非 GET 的 months 保持原错误文案', async () => {
    await expect(svc.dispatch('GET', '/api/none', {}, {}, 'u', null))
      .resolves.toEqual({ ok: false, error: '未知配置端点' });
    await expect(svc.dispatch('POST', '/api/attend-period/months', {}, {}, 'u', null))
      .resolves.toEqual({ ok: false, error: '不支持的方法' });
    expect(invalidateAll).not.toHaveBeenCalled();
  });

  it('三类 month 校验错误文案不变', async () => {
    await expect(svc.saveStandardGradeSettings({ month: '2026-1' }, 'u'))
      .resolves.toEqual({ ok: false, error: 'month 须为 YYYY-MM 格式' });
    await expect(svc.periodConfigPost({ periods: [], month: '2026-1' }, 'u'))
      .resolves.toEqual({ ok: false, error: 'month 须为 YYYY-MM 格式' });
    await expect(svc.serviceQualityTargetsPost('u', { month: 'not-a-month' }))
      .resolves.toEqual({ ok: false, error: 'month 须为 YYYY-MM 格式' });
  });

  it('历史月份仍不可编辑', async () => {
    await expect(svc.periodConfigPost({ periods: [], month: '2000-01' }, 'u'))
      .resolves.toEqual({ ok: false, error: '历史月份（2000-01）不可编辑' });
  });

  it('旧单套 schema 的 participating_teams 仍迁移，且未配置月份 configured=false', () => {
    const stdDir = path.join(tmpRoot, 'services', 'compute', 'dashboard', 'standard');
    fs.mkdirSync(stdDir, { recursive: true });
    fs.writeFileSync(path.join(stdDir, 'standard_grade_settings.json'), JSON.stringify({
      schema_version: 1,
      participating_teams: [' t1 ', '', 't2'],
      levels: [{ orders: 1, hours: 1 }],
      threshold_pct: 55,
      cap_pct: 130,
      carry_min_hours: 6,
    }), 'utf-8');

    const got = svc.getStandardGradeSettings('2099-12') as any;
    expect(got.configured).toBe(false);
    expect(got.month).toBe('2099-12');
    expect(Object.keys(got.teams)).toEqual(['t1', 't2']);
    expect(got.teams.t1.use_default).toBe(true);
    expect(got.default.threshold_pct).toBe(55);
    expect(got.default.cap_pct).toBe(130);
    expect(got.default.carry_min_hours).toBe(6);
    expect(got.default.levels).toHaveLength(5);
    expect(svc.getStandardGradeParticipating('2099-12')).toEqual(['t1', 't2']);
  });

  it('时段未落盘仍返回空规则并报 configured=false，月份列表含当前月', () => {
    expect(svc.periodConfigGet('2099-11')).toMatchObject({
      ok: true,
      month: '2099-11',
      configured: false,
      periods: [],
    });
    const months = svc.periodMonthsGet() as any;
    expect(months.ok).toBe(true);
    expect(months.months).toContain(months.current);
  });

  it('展示站点为空仍报原错误文案', () => {
    const result = svc.asTeamsPost({ teams: [] });
    expect(result.ok).toBe(false);
    expect(result.error).toBe('站点不能为空');
    expect(fetchAll).not.toHaveBeenCalled();
  });

  it('服务质量档位与权重校验错误文案不变', async () => {
    const month = '2099-12';
    const base = svc.serviceQualityTargetsGet(month) as any;
    const first = base.metrics[0].key;
    const second = base.metrics[1].key;

    const badTier = await svc.serviceQualityTargetsPost('u', {
      month,
      tiers: { [first]: [{ key: 'a', score: 10 }] },
    });
    expect(badTier.ok).toBe(false);
    expect(badTier.error).toContain('档位不合法');

    const badWeight = await svc.serviceQualityTargetsPost('u', {
      month,
      kinds: { [first]: 'weight', [second]: 'weight' },
      weights: { [first]: 40, [second]: 40 },
    });
    expect(badWeight.ok).toBe(false);
    expect(badWeight.error).toContain('权重项合计 80.00%，应为 100%');
  });

  it('服务质量保存保留 weather_layering；天气分层保存不触发缓存失效', async () => {
    const month = '2099-12';
    const weather = svc.weatherLayeringPost('u', {
      month,
      tiers: [{ name: '晴', logic: 'and', conditions: [{ grades: [1], cmp: 'gte', value: 10 }] }],
      tags: [{ label: '标签', name: '晴' }],
      grade_tags: ['晴'],
    }) as any;
    expect(weather.ok).toBe(true);
    expect(invalidateAll).not.toHaveBeenCalled();

    const quality = await svc.serviceQualityTargetsPost('u', { month }) as any;
    expect(quality.ok).toBe(true);
    expect(invalidateAll).toHaveBeenCalledTimes(1);

    const after = svc.weatherLayeringGet(month) as any;
    expect(after.configured).toBe(true);
    expect(after.tiers[0].name).toBe('晴');
    expect(after.tags).toEqual([{ label: '标签', name: '晴' }]);
    expect(after.grade_tags).toEqual(['晴']);
  });
});
