import { describe, it, expect, vi, beforeEach } from 'vitest';
import { mount, flushPromises } from '@vue/test-utils';
import { createRouter, createMemoryHistory } from 'vue-router';
import { createPinia, setActivePinia } from 'pinia';
import ServiceQualityRealtimeBoard from '../../src/features/assessment-board/ServiceQualityRealtimeBoard.vue';
import {
  fetchAssessmentTeams, fetchTeams, fetchAssessmentStation, fetchServiceQualityTargets,
} from '@shared/api/dashboards.js';

const ROWS = [
  {
    team_id: 11, team_name: '黄江镇站', weather_level: '正常天', weather_key: 'normal',
    pushed_order_volume: 100, delivery_completed: 96, t8_timeout: 4,
    complaint: 1, bad_review: 1, claim: 0, cancel_liable: 1, early_delivered: 2,
    total_score: 72.5, t8_ontime_score: 70, fulfillment_score: 80, unsat_score: 16, compound_overtime_score: 68,
    t8_ontime_rate: 95.83, fulfillment_rate: 96.82, unsat_rate: 0.5, avg_compound_overtime_sec: 126,
    t8_ontime_tiers: { t0: 90, t60: 95, t100: 98 },
    fulfillment_tiers: { t0: 92, t60: 96, t100: 98 },
    unsat_tiers: { t0: 1.5, t60: 0.8, t100: 0.2 },
    tier_scores: {
      ontime_rate: { t0: 0, t60: 60, t100: 100 },
      delivery_rate: { t0: 0, t60: 60, t100: 100 },
      unsat_rate: { t0: 0, t60: 60, t100: 100 },
    },
  },
  {
    team_id: 12, team_name: '松山湖站', weather_level: '正常天', weather_key: 'normal',
    pushed_order_volume: 200, delivery_completed: 196, t8_timeout: 2,
    complaint: 0, bad_review: 0, claim: 0, cancel_liable: 0, early_delivered: 0,
    total_score: 92.8, t8_ontime_score: 100, fulfillment_score: 100, unsat_score: 100, compound_overtime_score: 90,
    t8_ontime_rate: 98.98, fulfillment_rate: 100, unsat_rate: 0,
    t8_ontime_tiers: { t0: 90, t60: 95, t100: 98 },
    fulfillment_tiers: { t0: 92, t60: 96, t100: 98 },
    unsat_tiers: { t0: 1.5, t60: 0.8, t100: 0.2 },
    tier_scores: {
      ontime_rate: { t0: 0, t60: 60, t100: 100 },
      delivery_rate: { t0: 0, t60: 60, t100: 100 },
      unsat_rate: { t0: 0, t60: 60, t100: 100 },
    },
  },
];

vi.mock('@shared/api/dashboards.js', () => ({
  fetchAssessmentTeams: vi.fn(async () => ({ ok: true, teams: ['11', '12'] })),
  fetchTeams: vi.fn(async () => ({ teams: [{ id: '11', name: '黄江镇站' }, { id: '12', name: '松山湖站' }] })),
  fetchAssessmentStation: vi.fn(async () => ({
    ok: true, rows: ROWS, fetched_at: '2026-12-27 14:20:08', data_status: 'ok',
  })),
  fetchAssessmentRefresh: vi.fn(async () => ({ ok: true })),
  fetchRefreshCooldown: vi.fn(async () => ({ server_time_ms: Date.now(), remaining_sec: 0 })),
  markRefreshCooldown: vi.fn(async () => ({ remaining_sec: 60 })),
  fetchServiceQualityTargets: vi.fn(async () => ({ ok: true, targets: {}, tiers: {}, date_overrides: {} })),
  fetchAssessmentAutoConfig: vi.fn(async () => ({ enabled: true, intervalSec: 600, next_fetch_at: 0, server_time_ms: Date.now() })),
  saveAssessmentAutoConfig: vi.fn(async () => ({ enabled: true, intervalSec: 600, next_fetch_at: 0, server_time_ms: Date.now() })),
}));

const makeRouter = () => createRouter({
  history: createMemoryHistory(),
  routes: [
    { path: '/', component: ServiceQualityRealtimeBoard },
    { path: '/unsatisfied', name: 'unsatisfied', component: { render: () => null } },
    { path: '/timeout', name: 'timeout', component: { render: () => null } },
  ],
});

describe('实时监控 → 服务质量看板（重设计）', () => {
  let pinia;
  beforeEach(() => {
    pinia = createPinia();
    setActivePinia(pinia);
    global.EventSource = class {
      onopen = null; onmessage = null; onerror = null;
      close() {}
    };
    vi.mocked(fetchAssessmentStation).mockClear();
    vi.mocked(fetchServiceQualityTargets).mockClear();
  });

  it('聚合口径、站点行顺序、更新时间与达标文案', async () => {
    const router = makeRouter();
    await router.push('/');
    await router.isReady();
    const w = mount(ServiceQualityRealtimeBoard, {
      global: { plugins: [router], directives: { perm: {} } },
    });
    await flushPromises();
    const text = w.text();
    expect(text).toContain('服务质量');
    expect(text).not.toContain('今日巡检');
    expect(text).not.toContain('实时在线');
    expect(text).not.toContain('口径与说明');
    expect(text).toContain('更新时间 14:20:08');
    expect(text).toContain('达标按各站目标线');
    expect(text).toContain('86.03分');
    // 规模与风险条分项计数与 summarizeRows 字段一致
    expect(text).toContain('差评 1 ↗');
    expect(text).toContain('物流责取消 1 ↗');
    expect(text).toContain('提前点送达 2 ↗');
    // 默认展示得分明细宽表：2 行站点，风险站置顶
    const headers = w.findAll('.el-table__header th .cell').map((c) => c.text());
    expect(headers).toContain('总分');
    expect(headers).toContain('T8准时率得分');
    const rowText = w.findAll('.el-table__body-wrapper tbody tr').map((r) => r.text());
    expect(rowText.length).toBe(2);
    // 明细表沿用工具栏排序（默认风险优先），不再被表格自带排序覆盖
    expect(rowText[0]).toContain('黄江镇站');
    expect(rowText[0]).toContain('72.5');
    expect(rowText[1]).toContain('松山湖站');
    // 异常站点（违规+T8 更高）置顶
    expect(text.indexOf('黄江镇站')).toBeLessThan(text.indexOf('松山湖站'));
    expect(fetchAssessmentTeams).toHaveBeenCalled();
    w.unmount();
  });

  it('分段控制器只保留三档明细，不再有「站点总览」', async () => {
    const router = makeRouter();
    await router.push('/');
    await router.isReady();
    const w = mount(ServiceQualityRealtimeBoard, {
      global: { plugins: [router], directives: { perm: {} } },
    });
    await flushPromises();
    expect(w.findAll('.sq-seg .el-segmented__item-label').map((n) => n.text()))
      .toEqual(['得分明细', '达成明细', '违规明细']);
    expect(w.text()).not.toContain('站点总览');
    expect(w.text()).not.toContain('站点风险列表');
    expect(w.find('.sq-board').exists()).toBe(false);
    expect(w.find('.sq-st-row').exists()).toBe(false);
    expect(w.find('.sq-detail').exists()).toBe(false);
    // 默认落在得分明细，明细表直接可见
    expect(w.find('.sq-table-panel').exists()).toBe(true);
    expect(w.find('.el-table').exists()).toBe(true);
    w.unmount();
  });

  it('风险条汇总下钻按全站维度跳转，不携带单站筛选', async () => {
    const router = makeRouter();
    await router.push('/');
    await router.isReady();
    const w = mount(ServiceQualityRealtimeBoard, {
      global: { plugins: [router], directives: { perm: {} } },
    });
    await flushPromises();
    const item = w.findAll('.sq-rs-breakdown > span').find((s) => s.text().includes('投诉'));
    expect(item).toBeTruthy();
    await item.find('button.sq-drill').trigger('click');
    await flushPromises();
    expect(router.currentRoute.value.path).toBe('/unsatisfied');
    expect(router.currentRoute.value.query).toMatchObject({ tab: 'realtime', status: '10', cat: 'COMPLAIN' });
    expect(router.currentRoute.value.query.site).toBeUndefined();
    w.unmount();
  });
});
