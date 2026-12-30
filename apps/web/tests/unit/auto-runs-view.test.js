import { describe, it, expect, vi, beforeEach } from 'vitest';
import { mount, flushPromises } from '@vue/test-utils';
import { createPinia, setActivePinia } from 'pinia';
import AutoRunsView from '../../src/features/cron/AutoRunsView.vue';
import { useAuthStore } from '@shared/stores/auth.js';
import {
  fetchBackgroundSync, runBackgroundSync,
  saveBackgroundSyncInterval, saveBackgroundSyncStartTime,
} from '@shared/api/dashboards.js';

const DEFAULT_INTERVAL = { orders: 60, teams: 300, 'violation-daily': 86400 };
const DEFAULT_START = { orders: '08:00', teams: '08:01', 'violation-daily': '03:00' };
let intervals;
let startTimes;

vi.mock('@shared/api/dashboards.js', () => ({
  fetchBackgroundSync: vi.fn(async () => ({
    ok: true,
    running: false,
    gate: { label: null, started_at: null },
    jobs: [
      { key: 'orders', name: '运单明细（风神导出）', intervalSec: intervals.orders, defaultIntervalSec: 60, startTime: startTimes.orders, defaultStartTime: '08:00', last_status: 'success', last_run_at: '2026-12-30 03:00:00', next_run_at_ms: null, last_message: '完成', target: 'PG delivery_realtime' },
      { key: 'teams', name: '站点目录（风神）', intervalSec: intervals.teams, defaultIntervalSec: 300, startTime: startTimes.teams, defaultStartTime: '08:01', last_status: null, last_run_at: null, next_run_at_ms: null, last_message: '', target: 'runtime/teams.json' },
      { key: 'violation-daily', name: '违规明细当月回补', intervalSec: intervals['violation-daily'], defaultIntervalSec: 86400, startTime: startTimes['violation-daily'], defaultStartTime: '03:00', last_status: 'success', last_run_at: '2026-12-30 03:00:00', next_run_at_ms: null, last_message: '共入库 10 条', target: 'PG violation' },
      { key: 'delivery-history', name: '历史运单滚动', intervalSec: 86400, defaultIntervalSec: 86400, startTime: '04:00', defaultStartTime: '04:00', last_status: null, last_run_at: null, next_run_at_ms: null, last_message: '', target: 'PG delivery_history' },
    ],
    runs: [
      { job_key: 'orders', trigger: 'schedule', status: 'success', started_at: '2026-12-30 03:00:00', duration_ms: 1200, message: '完成' },
    ],
  })),
  runBackgroundSync: vi.fn(async () => ({ ok: true })),
  saveBackgroundSyncInterval: vi.fn(async (key, sec) => {
    const val = sec == null ? DEFAULT_INTERVAL[key] : sec;
    if (key in intervals) intervals[key] = val;
    return { ok: true, intervalSec: val };
  }),
  saveBackgroundSyncStartTime: vi.fn(async (key, value) => {
    const val = value == null ? DEFAULT_START[key] : value;
    if (key in startTimes) startTimes[key] = val;
    return { ok: true, startTime: val };
  }),
}));

describe('工作任务 → 自动任务：统一作业清单与间隔/开始时间设置', () => {
  beforeEach(() => {
    intervals = { ...DEFAULT_INTERVAL };
    startTimes = { ...DEFAULT_START };
    const pinia = createPinia();
    setActivePinia(pinia);
    const auth = useAuthStore();
    auth.role = 'admin';
    auth.perms = ['view', 'data:auto-refresh', 'data:refresh'];
  });

  const mountView = () => mount(AutoRunsView, {
    global: { directives: { perm: {} } },
  });

  const openDrawer = async (wrapper, index = 0) => {
    const cfgBtns = wrapper.findAll('button').filter((b) => b.text() === '配置');
    await cfgBtns[index].trigger('click');
    await flushPromises();
  };

  it('数据源同步与历史日补在同一份作业清单中，不区分类型', async () => {
    const wrapper = mountView();
    await flushPromises();
    expect(fetchBackgroundSync).toHaveBeenCalledTimes(1);
    const text = wrapper.text();
    expect(text).toContain('定时取数作业');
    expect(wrapper.find('.ar-metrics').exists()).toBe(true);
    expect(text).toContain('运单明细（风神导出）');
    expect(text).toContain('站点目录（风神）');
    expect(text).toContain('违规明细当月回补');
    expect(text).toContain('历史运单滚动');
    expect(text).not.toContain('类型');
    expect(text).not.toContain('天气预报（和风）');
    expect(wrapper.find('.ar-target').text()).toContain('本地数据');
    expect(wrapper.find('.ar-target').text()).toContain('PG delivery_realtime');
    // 默认只渲染作业表，不把运行记录表铺在页面下方
    const headers = wrapper.findAll('thead th .cell').map((c) => c.text());
    expect(headers).toContain('周期');
    expect(headers).toContain('开始时间');
    expect(headers).not.toContain('周期 / 开始时间');
    const tables = wrapper.findAllComponents({ name: 'ElTable' });
    expect(tables.length).toBe(1);
    expect(tables[0].findAll('tbody tr').length).toBe(4);
    wrapper.unmount();
  });

  it('分段控制器切换两段内容，切换不重复请求接口，且不含定时任务流水', async () => {
    const wrapper = mountView();
    await flushPromises();
    const seg = wrapper.findComponent({ name: 'ElSegmented' });
    expect(seg.props('options')).toEqual([
      { label: '定时取数作业', value: 'jobs' },
      { label: '同步运行记录', value: 'syncRuns' },
    ]);
    expect(seg.props('modelValue')).toBe('jobs');
    expect(wrapper.findAllComponents({ name: 'ElTable' }).length).toBe(1);
    expect(wrapper.findAllComponents({ name: 'ElTable' })[0].findAll('tbody tr').length).toBe(4);

    seg.vm.$emit('update:modelValue', 'syncRuns');
    await flushPromises();
    expect(wrapper.text()).toContain('同步运行记录');
    const tables = wrapper.findAllComponents({ name: 'ElTable' });
    expect(tables.length).toBe(1);
    expect(tables[0].findAll('tbody tr').length).toBe(1);
    expect(fetchBackgroundSync).toHaveBeenCalledTimes(1);
    wrapper.unmount();
  });

  it('闸门占用只在页头胶囊展示并映射为作业名，概览指标由现有数据派生', async () => {
    const baseImpl = fetchBackgroundSync.getMockImplementation();
    fetchBackgroundSync.mockImplementationOnce(async () => ({
      ...(await baseImpl()),
      gate: { label: 'bg-sync:orders', started_at: '2026-12-30 03:00:00' },
    }));
    const wrapper = mountView();
    await flushPromises();
    expect(wrapper.find('.ar-gate').classes()).toContain('is-busy');
    expect(wrapper.find('.ar-gate').text()).toContain('取数中：运单明细（风神导出）');
    expect(wrapper.find('.ar-notice').exists()).toBe(false);
    expect(wrapper.findAll('.ar-m-val')[2].text()).toBe('1成功');
    expect(wrapper.text()).toContain('0 失败 · 0 跳过');
    expect(fetchBackgroundSync).toHaveBeenCalledTimes(1);
    wrapper.unmount();
  });

  it('点击作业行打开配置抽屉，说明锚点规则并展示该作业近期记录', async () => {
    const wrapper = mountView();
    await flushPromises();
    const rows = wrapper.findAllComponents({ name: 'ElTable' })[0].findAll('tbody tr');
    await rows[2].trigger('click');
    await flushPromises();
    expect(wrapper.find('.ar-drawer').exists()).toBe(true);
    expect(wrapper.text()).toContain('以北京时间 03:00 为锚点，每隔 1 天触发一次');
    expect(wrapper.text()).toContain('默认设置');
    expect(wrapper.text()).toContain('最近运行（0）');
    await rows[0].trigger('click');
    await flushPromises();
    expect(wrapper.text()).toContain('最近运行（1）');
    expect(fetchBackgroundSync).toHaveBeenCalledTimes(1);
    wrapper.unmount();
  });

  it('异常作业可通过「仅看异常」筛选，且不额外请求接口', async () => {
    const baseImpl = fetchBackgroundSync.getMockImplementation();
    fetchBackgroundSync.mockImplementationOnce(async () => {
      const res = await baseImpl();
      res.jobs[1].last_status = 'failed';
      res.jobs[1].last_message = '上游超时';
      return res;
    });
    const wrapper = mountView();
    await flushPromises();
    const filter = wrapper.find('.ar-filter');
    expect(filter.text()).toContain('仅看异常（1）');
    await filter.trigger('click');
    await flushPromises();
    expect(wrapper.findAllComponents({ name: 'ElTable' })[0].findAll('tbody tr').length).toBe(1);
    expect(wrapper.text()).toContain('站点目录（风神）');
    expect(fetchBackgroundSync).toHaveBeenCalledTimes(1);
    wrapper.unmount();
  });

  it('间隔控件为「单位选择 + 数值输入」，换算秒数', async () => {
    const wrapper = mountView();
    await flushPromises();
    // 默认监控表只读，不渲染表单控件
    expect(wrapper.findAllComponents({ name: 'ElSelect' }).length).toBe(0);
    await openDrawer(wrapper, 0);
    const selects = wrapper.findAllComponents({ name: 'ElSelect' });
    const inputs = wrapper.findAllComponents({ name: 'ElInputNumber' });
    expect(selects.length).toBe(1);
    expect(inputs.length).toBe(1);

    inputs[0].vm.$emit('change', 15);
    await flushPromises();
    expect(saveBackgroundSyncInterval).toHaveBeenCalledWith('orders', 900);

    // 切换单位时按当前时长换算并立即生效：900s → 1 小时
    selects[0].vm.$emit('change', 'hour');
    await flushPromises();
    expect(saveBackgroundSyncInterval).toHaveBeenCalledWith('orders', 3600);
    expect(inputs[0].props('max')).toBe(24);

    // 支持「天」单位（1 天 = 86400s，后端上限）
    selects[0].vm.$emit('change', 'day');
    await flushPromises();
    expect(saveBackgroundSyncInterval).toHaveBeenCalledWith('orders', 86400);
    expect(inputs[0].props('max')).toBe(1);
    wrapper.unmount();
  });

  it('开始时间可设置并支持恢复默认（周期与开始时间一起恢复）', async () => {
    const wrapper = mountView();
    await flushPromises();
    await openDrawer(wrapper, 2);
    const pickers = wrapper.findAllComponents({ name: 'ElTimePicker' });
    expect(pickers.length).toBe(1);
    expect(pickers[0].props('modelValue')).toBe('03:00');

    // 模拟 Element Plus 真实交互：先 update:modelValue 更新双向绑定，再在关闭弹层时触发 change。
    // 只有双向绑定生效，change 才会携带新值（此前单向 :model-value 导致时间下拉不动）。
    pickers[0].vm.$emit('update:modelValue', '05:30');
    await flushPromises();
    expect(pickers[0].props('modelValue')).toBe('05:30');

    pickers[0].vm.$attrs.onChange('05:30');
    await flushPromises();
    expect(saveBackgroundSyncStartTime).toHaveBeenCalledWith('violation-daily', '05:30');
    expect(pickers[0].props('modelValue')).toBe('05:30');

    const resetBtn = wrapper.findAll('button').filter((b) => b.text().includes('默认'));
    expect(resetBtn.length).toBe(1);
    await resetBtn[0].trigger('click');
    await flushPromises();
    expect(saveBackgroundSyncInterval).toHaveBeenCalledWith('violation-daily', null);
    expect(saveBackgroundSyncStartTime).toHaveBeenCalledWith('violation-daily', null);
    wrapper.unmount();
  });

  it('历史日补同样可以调整周期与立即执行', async () => {
    const wrapper = mountView();
    await flushPromises();
    await openDrawer(wrapper, 2);
    const selects = wrapper.findAllComponents({ name: 'ElSelect' });
    const inputs = wrapper.findAllComponents({ name: 'ElInputNumber' });
    // 第 3 个作业为 violation-daily，默认 1 天
    expect(inputs[0].props('modelValue')).toBe(1);
    expect(selects[0].props('modelValue')).toBe('day');

    // 日补与数据源共用同一套间隔设置接口：1 天 → 24 小时等价换算，再改为 2 小时
    selects[0].vm.$emit('change', 'hour');
    await flushPromises();
    expect(saveBackgroundSyncInterval).toHaveBeenCalledWith('violation-daily', 86400);
    expect(inputs[0].props('modelValue')).toBe(24);

    inputs[0].vm.$emit('change', 2);
    await flushPromises();
    expect(saveBackgroundSyncInterval).toHaveBeenCalledWith('violation-daily', 7200);

    const runBtns = wrapper.findAll('button').filter((b) => b.text().includes('立即执行'));
    expect(runBtns.length).toBe(1);
    await runBtns[0].trigger('click');
    await flushPromises();
    expect(runBackgroundSync).toHaveBeenCalledWith('violation-daily');
    wrapper.unmount();
  });

  it('无 data:auto-refresh 权限时只读展示周期与开始时间，不渲染设置控件', async () => {
    const auth = useAuthStore();
    auth.role = 'viewer';
    auth.perms = ['view'];
    const wrapper = mountView();
    await flushPromises();
    expect(wrapper.text()).toContain('1 分钟');
    expect(wrapper.text()).toContain('08:00');
    expect(wrapper.text()).toContain('1 天');
    expect(wrapper.text()).toContain('03:00');
    await openDrawer(wrapper, 0);
    expect(wrapper.findAllComponents({ name: 'ElSelect' }).length).toBe(0);
    expect(wrapper.findAllComponents({ name: 'ElInputNumber' }).length).toBe(0);
    expect(wrapper.findAllComponents({ name: 'ElTimePicker' }).length).toBe(0);
    expect(wrapper.text()).toContain('周期 1 分钟 · 开始时间 08:00');
    wrapper.unmount();
  });
});
