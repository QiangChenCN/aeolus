import { describe, it, expect, vi, beforeEach } from 'vitest';
import { mount, flushPromises } from '@vue/test-utils';

import AssessServiceView from '../../src/features/assess-service/AssessServiceView.vue';
import AssessStandardView from '../../src/features/assess-standard/AssessStandardView.vue';
import AssessPeriodView from '../../src/features/assess-period/AssessPeriodView.vue';
import AssessWeatherView from '../../src/features/assess-weather/AssessWeatherView.vue';
import AssessDisplaySitesView from '../../src/features/assess-display-sites/AssessDisplaySitesView.vue';
import {
  fetchServiceQualityTargets, saveServiceQualityTargets,
  fetchTeams, fetchStandardGradeGlobal, saveStandardGradeGlobal,
  fetchPeriodConfig, savePeriodConfig,
  fetchWeatherLayering, saveWeatherLayering,
  fetchAssessmentTeams, saveAssessmentTeams,
} from '@shared/api/dashboards.js';

vi.mock('@shared/api/dashboards.js', () => ({
  fetchServiceQualityTargets: vi.fn(),
  saveServiceQualityTargets: vi.fn(),
  fetchTeams: vi.fn(),
  fetchStandardGradeGlobal: vi.fn(),
  saveStandardGradeGlobal: vi.fn(),
  fetchPeriodConfig: vi.fn(),
  savePeriodConfig: vi.fn(),
  fetchWeatherLayering: vi.fn(),
  saveWeatherLayering: vi.fn(),
  fetchAssessmentTeams: vi.fn(),
  saveAssessmentTeams: vi.fn(),
}));

const mountOpts = () => ({ global: { directives: { perm: {} } } });

describe('实时监控 → 考核设置：按功能重构后的五个页面', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it('服务质量设置：按考核项分区，阈值矩阵随分层方式展开，保存完整月配置', async () => {
    vi.mocked(fetchServiceQualityTargets).mockResolvedValue({
      ok: true,
      configured: true,
      metrics: [
        { key: 'ontime', name: 'T8准时率', unit: '%', direction: 'pos' },
        { key: 'unsat', name: '不满意率', unit: '%', direction: 'neg' },
      ],
      date_types: [{ key: 'weekday', name: '周中' }, { key: 'weekend', name: '周末' }],
      weather: [{ key: 'r1', name: '正常天' }, { key: 'r2', name: '恶劣天' }],
      weather_configured: true,
      tiers: {
        ontime: [{ key: 't0', score: 0 }, { key: 't100', score: 100 }],
        unsat: [{ key: 'u0', score: 0 }, { key: 'u100', score: 100 }],
      },
      targets: {
        ontime: {
          weekday: { r1: { t0: 90, t100: 98 }, r2: { t0: 85, t100: 96 } },
          weekend: { r1: { t0: 88, t100: 97 }, r2: { t0: 84, t100: 95 } },
        },
        unsat: {},
      },
      weights: { ontime: 100, unsat: null },
      ranges: { ontime: { min: null, max: null }, unsat: { min: null, max: null } },
      kinds: { ontime: 'weight', unsat: 'adjust' },
      kinds_meta: [{ key: 'weight', name: '权重' }, { key: 'adjust', name: '调分' }],
      layering: { ontime: 'date_weather', unsat: 'date' },
      layering_meta: [
        { key: 'none', name: '不分层' }, { key: 'date', name: '日期分层' },
        { key: 'weather', name: '天气分层' }, { key: 'date_weather', name: '日期天气分层' },
      ],
      date_overrides: { '2027-01-01': 'weekend' },
      updated_at: '2027-01-01T10:00:00',
      updated_by: 'admin',
    });
    vi.mocked(saveServiceQualityTargets).mockResolvedValue({ ok: true, updated_at: '2027-01-01T11:00:00', updated_by: 'admin' });

    const wrapper = mount(AssessServiceView, mountOpts());
    await flushPromises();

    // 左侧按考核项分区，右侧是单考核项配置面板
    expect(wrapper.findAll('.as-sq-nav__item')).toHaveLength(2);
    expect(wrapper.find('.as-sq-block__title').text()).toContain('档位');
    // date_weather 分层 → 2 日期 × 2 天气 = 4 个独立场景列
    expect(wrapper.findAll('.as-sq-grid__head')).toHaveLength(4);
    expect(wrapper.find('.as-sq-nav__item').text()).toContain('权重');

    await wrapper.findAll('.as-sq-nav__item')[1].trigger('click');
    expect(wrapper.text()).toContain('不满意率 · 评分规则');
    // 日期分层 → 2 个场景列（天气维度折叠）
    expect(wrapper.findAll('.as-sq-grid__head')).toHaveLength(2);

    const saveBtn = wrapper.findAll('button').find((b) => b.text() === '保存设置');
    await saveBtn.trigger('click');
    await flushPromises();
    expect(saveServiceQualityTargets).toHaveBeenCalledTimes(1);
    const body = vi.mocked(saveServiceQualityTargets).mock.calls[0][0];
    expect(Object.keys(body.tiers)).toEqual(['ontime', 'unsat']);
    expect(body.targets.ontime.weekday.r1).toEqual({ t0: 90, t100: 98 });
    expect(body.date_overrides).toEqual({ '2027-01-01': 'weekend' });
    expect(body.kinds).toEqual({ ontime: 'weight', unsat: 'adjust' });
  });

  it('标准达成设置：站点清单 + 单站五档主从编辑，保存全站配置', async () => {
    vi.mocked(fetchTeams).mockResolvedValue({
      teams: [{ id: '11', name: '黄江镇站' }, { id: '12', name: '松山湖站' }],
    });
    vi.mocked(fetchStandardGradeGlobal).mockResolvedValue({
      configured: true,
      teams: {
        11: { levels: [{ orders: 18, hours: 6 }, { orders: 21, hours: 6 }, { orders: 26, hours: 6 }, { orders: 32, hours: 7 }, { orders: 39, hours: 8 }], threshold_pct: 80, cap_pct: 100, carry_min_hours: 4 },
      },
      updated_at: '2027-01-01T10:00:00',
      updated_by: 'admin',
    });
    vi.mocked(saveStandardGradeGlobal).mockResolvedValue({ ok: true, updated_at: '2027-01-01T11:00:00', updated_by: 'admin' });

    const wrapper = mount(AssessStandardView, mountOpts());
    await flushPromises();

    expect(wrapper.findAll('.as-sg-site')).toHaveLength(1);
    expect(wrapper.findAll('.as-sg-level')).toHaveLength(5);
    expect(wrapper.text()).toContain('黄江镇站 · 运力标准');

    // 新增站点后主从视图自动切换到新站点
    wrapper.findComponent({ name: 'ElSelect' }).vm.$emit('change', '12');
    await flushPromises();
    expect(wrapper.findAll('.as-sg-site')).toHaveLength(2);
    expect(wrapper.text()).toContain('松山湖站 · 运力标准');

    const saveBtn = wrapper.findAll('button').find((b) => b.text() === '保存设置');
    await saveBtn.trigger('click');
    await flushPromises();
    const body = vi.mocked(saveStandardGradeGlobal).mock.calls[0][0];
    expect(Object.keys(body.teams)).toEqual(['11', '12']);
    expect(body.teams['11'].levels).toHaveLength(5);
    expect(body.teams['12'].threshold_pct).toBe(80);
  });

  it('时段设置：时间轴可视化 + 时段明细，保存 periods 结构不变', async () => {
    vi.mocked(fetchPeriodConfig).mockResolvedValue({
      configured: true,
      editable: true,
      periods: [
        { name: '早高峰', start: '06:00', end: '10:00', orders: 20, effective_online_req_h: 3.5, weight: 60, coefficient: 1.2 },
        { name: '午高峰', start: '10:00', end: '14:00', orders: 25, effective_online_req_h: 3.5, weight: 40, coefficient: 1 },
      ],
      updated_at: '2027-01-01T10:00:00',
      updated_by: 'admin',
    });
    vi.mocked(savePeriodConfig).mockResolvedValue({ ok: true, periods: [], updated_at: '2027-01-01T11:00:00', updated_by: 'admin' });

    const wrapper = mount(AssessPeriodView, mountOpts());
    await flushPromises();

    expect(wrapper.findAll('.as-ap-seg')).toHaveLength(2);
    expect(wrapper.text()).toContain('权重合计 100%');
    expect(wrapper.text()).not.toContain('不衔接');

    const addBtn = wrapper.findAll('button').find((b) => b.text().includes('+ 添加时段'));
    await addBtn.trigger('click');
    expect(wrapper.findAll('.as-ap-seg')).toHaveLength(3);
    // 新增行名称为空会被既有校验拦截，删除新增行后再验证保存结构
    const delBtns = wrapper.findAll('button').filter((b) => b.text() === '删除');
    await delBtns[delBtns.length - 1].trigger('click');
    const saveBtn = wrapper.findAll('button').find((b) => b.text() === '保存设置');
    await saveBtn.trigger('click');
    await flushPromises();
    expect(savePeriodConfig).toHaveBeenCalledTimes(1);
    const body = vi.mocked(savePeriodConfig).mock.calls[0][0];
    expect(body.periods).toHaveLength(2);
    expect(body.periods[0]).toMatchObject({ name: '早高峰', start: '06:00', end: '10:00', effective_online_req_h: 3.5, coefficient: 1.2 });
  });

  it('天气设置：等级→标签→判定链三步流程，分层规则卡可增删', async () => {
    vi.mocked(fetchWeatherLayering).mockResolvedValue({
      configured: true,
      grade_tags: ['一级', '二级'],
      tags: [{ label: '正常天', name: '一级' }],
      tiers: [
        { name: '正常天分层', logic: 'and', conditions: [{ tags: ['正常天'], cmp: 'lte', value: 30 }] },
      ],
      updated_at: '2027-01-01T10:00:00',
      updated_by: 'admin',
    });
    vi.mocked(saveWeatherLayering).mockResolvedValue({ ok: true, updated_at: '2027-01-01T11:00:00', updated_by: 'admin' });

    const wrapper = mount(AssessWeatherView, mountOpts());
    await flushPromises();

    expect(wrapper.text()).toContain('1 等级库');
    expect(wrapper.findAll('.as-aw-map-row')).toHaveLength(1);
    expect(wrapper.findAll('.as-aw-tier')).toHaveLength(1);

    const addTierBtn = wrapper.findAll('button').find((b) => b.text() === '+ 添加分层');
    await addTierBtn.trigger('click');
    expect(wrapper.findAll('.as-aw-tier')).toHaveLength(2);
    // 新增分层名称为空会被既有校验拦截，删除新增分层后再验证保存结构
    const tierDelBtns = wrapper.findAll('.as-aw-tier__ops button').filter((b) => b.text() === '删除');
    await tierDelBtns[1].trigger('click');

    const saveBtn = wrapper.findAll('button').find((b) => b.text() === '保存设置');
    await saveBtn.trigger('click');
    await flushPromises();
    expect(saveWeatherLayering).toHaveBeenCalledTimes(1);
    const args = vi.mocked(saveWeatherLayering).mock.calls[0];
    expect(args[1]).toHaveLength(1);
    expect(args[2]).toEqual(['一级', '二级']);
    expect(args[3]).toEqual([{ label: '正常天', name: '一级' }]);
  });

  it('展示站点设置：上游降级时仍渲染站点，支持双栏加入/移出', async () => {
    vi.mocked(fetchAssessmentTeams).mockResolvedValue({
      ok: false,
      source: 'fallback',
      error: '风神接口超时',
      all: [{ id: '11', name: '黄江镇站' }, { id: '12', name: '松山湖站' }],
      teams: ['11'],
    });
    vi.mocked(saveAssessmentTeams).mockResolvedValue({ ok: true, teams: ['11', '12'] });

    const wrapper = mount(AssessDisplaySitesView, mountOpts());
    await flushPromises();

    expect(wrapper.text()).toContain('站点目录：本地兜底缓存');
    expect(wrapper.findAll('.as-ads-item')).toHaveLength(2);
    expect(wrapper.findAll('.as-ads-item.is-selected')).toHaveLength(1);

    const addBtn = wrapper.findAll('button').find((b) => b.text() === '加入');
    await addBtn.trigger('click');
    expect(wrapper.findAll('.as-ads-item.is-selected')).toHaveLength(2);

    const saveBtn = wrapper.findAll('button').find((b) => b.text() === '保存设置');
    await saveBtn.trigger('click');
    await flushPromises();
    expect(saveAssessmentTeams).toHaveBeenCalledWith(['11', '12']);
  });
});
