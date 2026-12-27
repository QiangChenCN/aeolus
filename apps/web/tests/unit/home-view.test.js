import { describe, it, expect, vi, beforeEach } from 'vitest';
import { mount, flushPromises } from '@vue/test-utils';
import { createRouter, createMemoryHistory } from 'vue-router';
import { createPinia, setActivePinia } from 'pinia';
import HomeView from '../../src/features/home/HomeView.vue';
import { useAuthStore } from '@shared/stores/auth.js';
import { useRunsStore } from '@shared/stores/runs.js';
import {
  fetchAssessmentTeams, fetchTeams, fetchAssessmentStation,
  fetchStandardStationReport, fetchCronAutoRuns,
} from '@shared/api/dashboards.js';

const ASSESSMENT_ROWS = [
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
    weather_level: '轻微恶天', weather_key: 'light',
  },
];

vi.mock('@shared/api/dashboards.js', () => ({
  fetchAssessmentTeams: vi.fn(async () => ({ ok: true, teams: ['t1', 't2'] })),
  fetchTeams: vi.fn(async () => ({ teams: [{ id: 't1' }, { id: 't2' }] })),
  fetchAssessmentStation: vi.fn(async () => ({
    ok: true, rows: ASSESSMENT_ROWS, fetched_at: '2026-12-27 10:24:05', data_status: 'ok',
  })),
  fetchStandardStationReport: vi.fn(async () => ({
    ok: true, rows: [
      { team_id: 't1', team_name: '黄江镇', scale_target: 20, scheduled_num: 19, achieved_num: 18, expected_achievable_num: 19 },
      { team_id: 't2', team_name: '长安万科', scale_target: 30, scheduled_num: 26, achieved_num: 21, expected_achievable_num: 24 },
    ], data_time: '2026-12-27 09:00:00',
  })),
  fetchCronAutoRuns: vi.fn(async () => ({
    ok: true,
    stats: { success: 2, failed: 0, running: 0, retrying: 0 },
    next: { remind_at: '2026-12-27T10:30:00', title: '早班巡检' },
    scheduler: { auto_paused: false },
  })),
}));

const stub = { render: () => null };
const makeRouter = () => createRouter({
  history: createMemoryHistory(),
  routes: [
    { path: '/', component: HomeView },
    { path: '/service-quality', component: stub },
    { path: '/timeout', component: stub },
    { path: '/unsatisfied', component: stub },
    { path: '/standard', component: stub },
  ],
});

describe('首页 · 今日运营巡检', () => {
  let pinia;
  beforeEach(() => {
    pinia = createPinia();
    setActivePinia(pinia);
    useAuthStore().user = 'u1';
    useAuthStore().name = '张三';
    useAuthStore().role = 'admin';
    useRunsStore().history = [
      { run_id: 'r1', name: '服务质量出图', status: 'success', start: '09:00:00', duration: 12 },
    ];
    vi.mocked(fetchAssessmentStation).mockClear();
    vi.mocked(fetchStandardStationReport).mockClear();
    vi.mocked(fetchCronAutoRuns).mockClear();
  });

  it('呈现真实业务指标与站点巡检，异常站点置顶，指标可下钻', async () => {
    const router = makeRouter();
    await router.push('/');
    await router.isReady();
    const w = mount(HomeView, { global: { plugins: [router, pinia], directives: { perm: {} } } });
    await flushPromises();

    expect(w.find('.hb-title').text()).toBe('今日运营巡检');
    expect(fetchAssessmentStation).toHaveBeenCalledWith(expect.objectContaining({ teams: ['t1', 't2'] }));
    expect(w.findAll('.hb-metric')).toHaveLength(4);
    expect(w.findAll('.hb-metric')[0].text()).toContain('300'); // 推配送单量
    expect(w.findAll('.hb-metric')[1].text()).toContain('20');  // T8 超时
    expect(w.findAll('.hb-metric')[2].text()).toContain('7');   // 违规单

    const rows = w.findAll('.hb-tr');
    expect(rows).toHaveLength(2);
    expect(rows[0].text()).toContain('长安万科'); // 风险高优先
    expect(rows[0].text()).toContain('61.2');
    expect(w.find('.hb-sub').text()).toContain('更新 12-27 10:24');

    await rows[0].trigger('click');
    await flushPromises();
    expect(router.currentRoute.value.path).toBe('/service-quality');
  });

  it('按菜单授权收敛区块，不渲染标准达成并跳过无关请求', async () => {
    const auth = useAuthStore();
    auth.role = 'staff';
    auth.menus = ['home', 'dash:serviceQuality'];
    const router = makeRouter();
    await router.push('/');
    await router.isReady();
    const w = mount(HomeView, { global: { plugins: [router, pinia], directives: { perm: {} } } });
    await flushPromises();

    expect(w.findAll('.hb-metric')).toHaveLength(4);
    expect(w.find('.hb-stations').exists()).toBe(true);
    expect(w.find('.hb-std-kpis').exists()).toBe(false);
    expect(w.find('.hb-auto').exists()).toBe(false);
    expect(fetchAssessmentStation).toHaveBeenCalledTimes(1);
    expect(fetchStandardStationReport).not.toHaveBeenCalled();
    expect(fetchCronAutoRuns).not.toHaveBeenCalled();
  });

  it('无落盘数据时给出空态提示而非报错', async () => {
    vi.mocked(fetchAssessmentStation).mockResolvedValueOnce({ ok: true, rows: [], data_status: 'no_data' });
    const router = makeRouter();
    await router.push('/');
    await router.isReady();
    const w = mount(HomeView, { global: { plugins: [router, pinia], directives: { perm: {} } } });
    await flushPromises();
    expect(w.find('.hb-stations .hb-empty').text()).toContain('尚无落盘数据');
    expect(w.find('.hb-sub').text()).toContain('尚无数据');
  });

  it('点击最近运行打开日志弹窗', async () => {
    const runs = useRunsStore();
    const router = makeRouter();
    await router.push('/');
    await router.isReady();
    const w = mount(HomeView, { global: { plugins: [router, pinia], directives: { perm: {} } } });
    await flushPromises();
    await w.find('.hb-run-row').trigger('click');
    expect(runs.modalRunId).toBe('r1');
  });
});
