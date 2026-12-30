import { describe, it, expect, vi, beforeAll, afterAll, beforeEach, afterEach } from 'vitest';
import { mount, flushPromises } from '@vue/test-utils';
import StandardView from '../../src/features/standard/StandardView.vue';

const mocks = vi.hoisted(() => ({
  fetchTeams: vi.fn(),
  fetchStandardStationReport: vi.fn(),
  fetchStandardRiders: vi.fn(),
  fetchStandardGradeGlobal: vi.fn(),
  refreshStandard: vi.fn(),
  fetchRefreshStatus: vi.fn(),
}));
vi.mock('@shared/api/dashboards.js', () => mocks);

function today() {
  const d = new Date();
  const p = (n) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}`;
}

const ROWS = [
  {
    team_id: '11', team_name: '黄江镇站', scale_target: 100, scheduled_num: 90, schedule_rate: 90,
    rider_with_order: 88, achieved_num: 70, achieved_rate: 70,
    expected_achievable_num: 80, expected_scheduled_num: 60, expected_unscheduled_num: 20,
    expected_achievable_rate: 80, scheduled_expected_achievable_rate: 60,
    threshold_count: 80, cap_count: 110, std1: 10, std2: 20, std3: 15, std4: 5, std5: 1,
    peak_incentive: 41,
  },
  {
    team_id: '12', team_name: '松山湖站', scale_target: 50, scheduled_num: 50, schedule_rate: 100,
    rider_with_order: 50, achieved_num: 45, achieved_rate: 90,
    expected_achievable_num: 48, expected_scheduled_num: 44, expected_unscheduled_num: 4,
    expected_achievable_rate: 96, scheduled_expected_achievable_rate: 88,
    threshold_count: 40, cap_count: 55,
  },
];

const RIDERS = [
  {
    rider_id: 'R001', rider_name: '张三', team_name: '黄江镇站', scheduled: true,
    valid_orders: 60, valid_online_min: 480, full_day_carry_min: 300,
    achieved_standard: '标准3', std1_forecast: '已达成', next_level_order_gap: 5,
    prev_level_duration_gap: 20, carry_gap_min: 0, online_status_code: null,
    online_status: '在线', delivering_orders: 0, non_today_orders: 0, reverse_orders: 0, reassign_orders: 0,
  },
  {
    rider_id: 'R002', rider_name: '李四', team_name: '松山湖站', scheduled: false,
    valid_orders: 20, valid_online_min: 200, full_day_carry_min: 120,
    achieved_standard: '未达标', std1_forecast: '困难', next_level_order_gap: 30,
    prev_level_duration_gap: 100, carry_gap_min: 60, online_status_code: 3,
    online_status: '下线', delivering_orders: 1, non_today_orders: 2, reverse_orders: 0, reassign_orders: 1,
  },
];

function defaultMocks() {
  const d = today();
  mocks.fetchTeams.mockResolvedValue({ ok: true, teams: [{ id: '11', name: '黄江镇站' }, { id: '12', name: '松山湖站' }] });
  mocks.fetchStandardStationReport.mockResolvedValue({ ok: true, rows: ROWS, data_status: 'ok', data_time: `${d} 14:20:08` });
  mocks.fetchStandardRiders.mockResolvedValue({ ok: true, rows: RIDERS, data_status: 'ok' });
  mocks.fetchStandardGradeGlobal.mockResolvedValue({
    ok: true, configured: true,
    default: { threshold_pct: 80, cap_pct: 110 },
    teams: { '11': { threshold_pct: 80, cap_pct: 110 }, '12': { threshold_pct: 80, cap_pct: 110 } },
  });
  mocks.refreshStandard.mockResolvedValue({ ok: true });
  mocks.fetchRefreshStatus.mockResolvedValue({ ok: true, status: { running: false, cooldown_sec: 0 } });
}

function mountView() {
  return mount(StandardView, { global: { directives: { perm: {} } } });
}

async function switchView(w, label) {
  const idx = ['站点看板', '骑手看板'].indexOf(label);
  await w.findAll('.el-segmented__item-input')[idx].trigger('change');
  await flushPromises();
}

describe('实时监控 → 标准达成看板（重设计）', () => {
  const origGetContext = HTMLCanvasElement.prototype.getContext;
  beforeAll(() => { HTMLCanvasElement.prototype.getContext = () => null; });
  afterAll(() => { HTMLCanvasElement.prototype.getContext = origGetContext; });
  beforeEach(() => {
    vi.clearAllMocks();
    defaultMocks();
  });
  afterEach(() => { vi.useRealTimers(); });

  it('站点看板与骑手看板既有功能完整保留', async () => {
    const w = mountView();
    await flushPromises();
    const text = w.text();
    expect(text).toContain('标准达成');
    expect(text).toContain('76.7%');       // 达标率 = 115 / 150
    expect(text).toContain('93.3%');       // 排班满足率 = 140 / 150
    expect(text).toContain('85.3%');       // 预计达成率 = 128 / 150
    expect(text).toContain('距门槛缺口');
    expect(text).toContain('低于门槛');
    expect(text.indexOf('黄江镇站')).toBeLessThan(text.indexOf('松山湖站'));
    expect(mocks.fetchStandardStationReport).toHaveBeenCalled();
    expect(mocks.fetchStandardGradeGlobal).toHaveBeenCalled();

    // 站点看板：原 11 列与合计行保留（默认视图）
    expect(w.find('.sd-table-panel').exists()).toBe(true);
    const headers = w.findAll('.el-table__header th .cell').map((c) => c.text());
    for (const label of [
      '站点', '天应排', '门槛', '封顶', '排班', '排班满足率', '有单', '达标', '达成率',
      '总预计达成人数', '总预计达成率', '排班预计达成人数', '未排班预计达成人数', '排班预计达成率',
    ]) {
      expect(headers).toContain(label);
    }
    expect(headers.indexOf('达成率')).toBeLessThan(headers.indexOf('排班预计达成人数'));
    expect(headers.indexOf('排班预计达成人数')).toBeLessThan(headers.indexOf('排班预计达成率'));
    expect(headers.indexOf('排班预计达成率')).toBeLessThan(headers.indexOf('未排班预计达成人数'));
    expect(headers.indexOf('未排班预计达成人数')).toBeLessThan(headers.indexOf('总预计达成人数'));
    expect(w.find('tr.sd-total-row').text()).toContain('104');
    expect(w.find('tr.sd-total-row').exists()).toBe(true);
    expect(w.find('td.sd-station-col').exists()).toBe(true);

    // 骑手看板：筛选、列设置、分页保留
    await switchView(w, '骑手看板');
    expect(mocks.fetchStandardRiders).toHaveBeenCalled();
    expect(w.find('.sd-toolbar > .sd-filter').exists()).toBe(true);
    expect(w.find('.sd-pager').exists()).toBe(true);
    await w.find('.sd-filter-name input').setValue('张三');
    await flushPromises();
    expect(w.text()).toContain('张三');
    expect(w.find('.sd-filter-name input').element.value).toBe('张三');
    w.unmount();
  });

  it('超长站点名完整展示，不省略也不包裹 tooltip', async () => {
    const longName = '东莞市松山湖高新技术产业开发区配送服务站';
    mocks.fetchStandardStationReport.mockResolvedValue({
      ok: true, rows: [{ ...ROWS[0], team_name: longName }], data_status: 'ok', data_time: `${today()} 14:20:08`,
    });
    const w = mountView();
    await flushPromises();
    const cells = w.findAll('td.sd-station-col');
    expect(cells.map((c) => c.text()).join('\n')).toContain(longName);
    expect(w.find('td.sd-station-col .el-tooltip').exists()).toBe(false);
    w.unmount();
  });

  it('分段控制器只保留站点看板与骑手看板，不再有「站点总览」', async () => {
    const w = mountView();
    await flushPromises();
    expect(w.findAll('.sd-seg .el-segmented__item-label').map((n) => n.text()))
      .toEqual(['站点看板', '骑手看板']);
    expect(w.text()).not.toContain('站点总览');
    expect(w.find('.sd-board').exists()).toBe(false);
    expect(w.find('.sd-st-row').exists()).toBe(false);
    expect(w.find('.sd-detail').exists()).toBe(false);
    // 默认落在站点看板（站点报表）
    expect(w.find('.sd-table-panel').exists()).toBe(true);
    w.unmount();
  });

  it('站点看板支持「仅看低于门槛」筛选，合计行始终保留', async () => {
    const w = mountView();
    await flushPromises();
    expect(w.find('.sd-chk').exists()).toBe(true);
    await w.find('.sd-chk input').setValue(true);
    await flushPromises();
    const bodyText = w.findAll('.el-table__body tr').map((r) => r.text()).join('\n');
    // 黄江镇站 70% < 门槛 80% → 保留；松山湖站 90% ≥ 门槛 → 被过滤
    expect(bodyText).toContain('黄江镇站');
    expect(bodyText).not.toContain('松山湖站');
    expect(w.find('tr.sd-total-row').exists()).toBe(true);
    w.unmount();
  });

  it('旧版后端缺少新增拆分字段时显式暴露，不静默显示空白', async () => {
    const [{ expected_scheduled_num, expected_unscheduled_num, scheduled_expected_achievable_rate, ...oldRow }] = ROWS;
    mocks.fetchStandardStationReport.mockResolvedValue({
      ok: true, rows: [oldRow], data_status: 'ok', data_time: `${today()} 14:20:08`,
    });
    const w = mountView();
    await flushPromises();
    const alerts = w.findAll('[role="alert"]').map((a) => a.text()).join('\n');
    expect(alerts).toContain('后端字段缺失');
    expect(alerts).toContain('排班预计达成人数');
    expect(alerts).toContain('重启');
    w.unmount();
  });

  it('骑手看板无数据且后端给出口径说明时，页面显式展示该说明', async () => {
    mocks.fetchStandardRiders.mockResolvedValue({
      ok: true, rows: [], data_status: 'no_data',
      data_note: '该日期为历史回填数据，标准达成口径不可用；排班出勤看板可正常使用。',
    });
    const w = mountView();
    await flushPromises();
    await switchView(w, '骑手看板');
    expect(w.find('.sd-rider-note').exists()).toBe(true);
    expect(w.find('.sd-rider-note').text()).toContain('历史回填数据');
    w.unmount();
  });

  it('骑手看板有数据时不展示口径说明（不刷屏）', async () => {
    mocks.fetchStandardRiders.mockResolvedValue({
      ok: true, rows: RIDERS, data_status: 'ok', data_note: '该日期为历史回填数据…',
    });
    const w = mountView();
    await flushPromises();
    await switchView(w, '骑手看板');
    expect(w.find('.sd-rider-note').exists()).toBe(false);
    w.unmount();
  });

  it('HTTP 200 但业务失败时显式暴露站点报表错误与重试入口', async () => {
    mocks.fetchStandardStationReport.mockResolvedValue({
      ok: false, error: 'ValueError: 排班目标缺失', data_status: 'error',
    });
    const w = mountView();
    await flushPromises();
    const alert = w.find('[role="alert"]');
    expect(alert.exists()).toBe(true);
    expect(alert.text()).toContain('站点看板读取失败');
    expect(alert.text()).toContain('ValueError: 排班目标缺失');
    expect(alert.find('.sd-retry').exists()).toBe(true);
    w.unmount();
  });

  it('配置/目录/刷新状态读取异常全部显式暴露，不误报「月份未配置」', async () => {
    mocks.fetchTeams.mockRejectedValue(new Error('EAI_AGAIN'));
    mocks.fetchStandardGradeGlobal.mockResolvedValue({ ok: false, error: 'grade-global 超时' });
    mocks.fetchRefreshStatus.mockRejectedValue(new Error('status 502'));
    const w = mountView();
    await flushPromises();
    const alerts = w.findAll('[role="alert"]').map((a) => a.text()).join('\n');
    expect(alerts).toContain('站点目录读取失败');
    expect(alerts).toContain('DNS 解析失败');
    expect(alerts).toContain('考核标准配置读取失败');
    expect(alerts).toContain('grade-global 超时');
    expect(alerts).toContain('刷新状态读取失败');
    expect(w.text()).not.toContain('月份未添加任何参与考核站点');
    w.unmount();
  });

  it('刷新只读本地：不调用上游刷新端点，本地读取失败显式提示并带重试入口', async () => {
    mocks.refreshStandard.mockRejectedValue(new Error('ECONNRESET'));
    const w = mountView();
    await flushPromises();
    mocks.fetchStandardStationReport.mockRejectedValueOnce(new Error('ECONNRESET'));
    await w.find('.sd-ctx-tools .el-button').trigger('click');
    await flushPromises();
    expect(mocks.refreshStandard).not.toHaveBeenCalled();
    const alerts = w.findAll('[role="alert"]').map((a) => a.text()).join('\n');
    expect(alerts).toContain('站点看板读取失败');
    expect(alerts).toContain('ECONNRESET');
    expect(w.find('[role="alert"] .sd-retry').exists()).toBe(true);
    w.unmount();
  });

  it('后台刷新进度返回 status.error 时明确提示失败，不误报成功', async () => {
    vi.useFakeTimers();
    mocks.fetchRefreshStatus
      .mockResolvedValueOnce({ ok: true, status: { running: true, cooldown_sec: 0 } })
      .mockResolvedValue({ ok: true, status: { running: false, error: [{ error: '某站点取数失败' }] } });
    const w = mountView();
    await vi.advanceTimersByTimeAsync(0);
    await flushPromises();
    await vi.advanceTimersByTimeAsync(4000);
    await flushPromises();
    expect(w.findAll('[role="alert"]').map((a) => a.text()).join('\n')).toContain('某站点取数失败');
    expect(mocks.refreshStandard).not.toHaveBeenCalled();
    w.unmount();
  });

  it('后台刷新进度查询连续失败时停止等待并暴露原因，不静默忽略', async () => {
    vi.useFakeTimers();
    mocks.fetchRefreshStatus
      .mockResolvedValueOnce({ ok: true, status: { running: true, cooldown_sec: 0 } })
      .mockRejectedValue(new Error('status unavailable'));
    const w = mountView();
    await vi.advanceTimersByTimeAsync(0);
    await flushPromises();
    await vi.advanceTimersByTimeAsync(6000);
    await flushPromises();
    const alerts = w.findAll('[role="alert"]').map((a) => a.text()).join('\n');
    expect(alerts).toContain('刷新进度查询失败');
    expect(alerts).toContain('已停止等待');
    expect(alerts).toContain('status unavailable');
    w.unmount();
  });
});
