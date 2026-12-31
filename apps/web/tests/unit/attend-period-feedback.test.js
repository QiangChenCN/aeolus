import { describe, it, expect, vi } from 'vitest';
import { mount } from '@vue/test-utils';
import { nextTick } from 'vue';
import { createPinia } from 'pinia';
import AttendPeriodBoard from '../../src/features/attend-period/AttendPeriodBoard.vue';
import AttendStationBoard from '../../src/features/attend-period/AttendStationBoard.vue';
import AttendRiderBoard from '../../src/features/attend-period/AttendRiderBoard.vue';
import AttendPreSchedule from '../../src/features/attend-period/AttendPreSchedule.vue';
import { useAttendPeriodStore } from '../../src/features/attend-period/store.js';
import { saveAttendFeedback } from '@shared/api/dashboards.js';

vi.mock('@shared/api/dashboards.js', () => ({
  fetchAttendDataset: vi.fn(async () => ({ dataset: {} })),
  fetchAttendFeedback: vi.fn(async () => ({ ok: true, rows: [] })),
  fetchPreSchedule: vi.fn(async () => ({ ok: true, rows: [], periods: [] })),
  saveAttendFeedback: vi.fn(async () => ({ ok: true, row: {} })),
}));

const yesterday = () => new Date(Date.now() + 8 * 3600 * 1000 - 24 * 3600 * 1000).toISOString().slice(0, 10);

describe('时段看板未达标原因反馈列', () => {
  it('有记录展示反馈内容，无记录展示未反馈，达标展示无需反馈', async () => {
    const pinia = createPinia();
    const store = useAttendPeriodStore(pinia);
    store.date = yesterday();
    store.resp = {
      dataset: {
        time_period: {
          rows: [{ time_code: 1000, time_name: '早班', start_time: '00:00', end_time: '23:59' }],
          summary: {},
        },
        station_data: { rows: [], periods: [] },
        rider_detail: {
          rows: ['r1', 'r2', 'r3'].map((id) => ({
            rider_id: id,
            rider_name: `骑手${id}`,
            team_id: 1,
            team_name: '站点A',
            cells: { 1000: { scheduled: true, achieved: id === 'r3' } },
          })),
          periods: [],
        },
      },
    };
    store.feedbackRows = [
      {
        stat_date: store.date,
        team_id: '1',
        rider_id: 'r1',
        time_code: '1000',
        feedback_status: 'FEEDBACKED',
        feedback_user: 'zhangsan',
        feedback_user_name: '张三',
        feedback_time: '2026-11-26 12:30:00',
        remark: '车辆故障',
      },
      // 达标行即使存在历史记录，也无需反馈
      {
        stat_date: store.date,
        team_id: '1',
        rider_id: 'r3',
        time_code: '1000',
        feedback_status: 'FEEDBACKED',
        feedback_user: 'lisi',
        feedback_user_name: '李四',
        feedback_time: '2026-11-26 13:00:00',
        remark: '历史误填',
      },
    ];

    const wrapper = mount(AttendPeriodBoard, { global: { plugins: [pinia], directives: { perm: {} } } });
    await nextTick();

    expect(wrapper.vm.tpRiderRows).toHaveLength(3);
    expect(wrapper.vm.tpRiderRows.map((row) => row.feedbackText)).toEqual(['车辆故障', '未反馈', '无需反馈']);
    expect(wrapper.vm.tpRiderRows.map((row) => [row.canFeedback, row.hasFeedback])).toEqual([
      [true, true], [true, false], [false, true],
    ]);
    expect(wrapper.vm.tpRiderRows.map((row) => row.feedbackMeta)).toEqual([
      '张三 · 2026-11-26 12:30:00', '', '',
    ]);
    wrapper.unmount();
  });

  it('保存反馈后只替换对应行，不重拉考勤数据', async () => {
    const pinia = createPinia();
    const store = useAttendPeriodStore(pinia);
    store.date = yesterday();
    store.feedbackRows = [{
      stat_date: store.date, team_id: '1', rider_id: 'r1', time_code: '1000',
      feedback_status: 'FEEDBACKED', remark: '旧内容',
    }];
    vi.mocked(saveAttendFeedback).mockResolvedValueOnce({
      ok: true,
      row: {
        stat_date: store.date, team_id: '1', rider_id: 'r1', time_code: '1000',
        feedback_status: 'FEEDBACKED', remark: '新内容', feedback_user: 'tester',
      },
    });

    await store.saveFeedback({ date: store.date, teamId: '1', riderId: 'r1', timeCode: '1000', remark: '新内容' });

    expect(saveAttendFeedback).toHaveBeenCalledTimes(1);
    expect(store.feedbackRows).toHaveLength(1);
    expect(store.feedbackRows[0].remark).toBe('新内容');
  });

  it('仅看未反馈快筛收窄行集并保留反馈入口', async () => {
    const pinia = createPinia();
    const store = useAttendPeriodStore(pinia);
    store.date = yesterday();
    store.resp = {
      dataset: {
        time_period: { rows: [{ time_code: 1000, time_name: '早班', start_time: '00:00', end_time: '23:59' }], summary: {} },
        station_data: { rows: [], periods: [] },
        rider_detail: {
          rows: ['r1', 'r2', 'r3'].map((id) => ({
            rider_id: id, rider_name: `骑手${id}`, team_id: 1, team_name: '站点A',
            cells: { 1000: { scheduled: true, achieved: id === 'r3' } },
          })),
          periods: [],
        },
      },
    };
    store.feedbackRows = [{
      stat_date: store.date, team_id: '1', rider_id: 'r1', time_code: '1000',
      feedback_status: 'FEEDBACKED', remark: '已反馈',
    }];

    const wrapper = mount(AttendPeriodBoard, { global: { plugins: [pinia], directives: { perm: {} } } });
    await nextTick();
    expect(wrapper.vm.tpRiderRows).toHaveLength(3);
    expect(wrapper.vm.unfedCount).toBe(1);

    wrapper.vm.onlyUnfed = true;
    await nextTick();
    expect(wrapper.vm.filteredTpRiderRows).toHaveLength(1);
    expect(wrapper.vm.pagedTpRiderRows[0].rider_id).toBe('r2');
    expect(wrapper.find('.tp-quick').classes()).toContain('is-on');
    expect(wrapper.find('.tp-reset').exists()).toBe(true);
    expect(wrapper.text()).toContain('反馈');
    wrapper.unmount();
  });
});

describe('站骑预排三个 tab 重设计', () => {
  it('站点看板四张率值表与一键折叠', async () => {
    const pinia = createPinia();
    const store = useAttendPeriodStore(pinia);
    store.resp = {
      dataset: {
        station_data: {
          rows: [{ team_id: 1, team_name: '站点A', metrics: { 100: { achieved: 4, target: 4, order: 2, scheduled: 5 } } }],
          periods: [{ time_code: 100, time_name: '凌晨1' }],
        },
        rider_detail: { rows: [], periods: [] },
        time_period: { rows: [], summary: {} },
      },
    };
    const wrapper = mount(AttendStationBoard, { global: { plugins: [pinia] } });
    await nextTick();
    expect(wrapper.findAll('.sb-card')).toHaveLength(4);
    expect(wrapper.vm.allFolded).toBe(false);
    wrapper.vm.toggleAllFold();
    await nextTick();
    expect(wrapper.vm.allFolded).toBe(true);
    wrapper.vm.toggleAllFold();
    await nextTick();
    expect(wrapper.vm.allFolded).toBe(false);
    wrapper.unmount();
  });

  it('骑手看板统计全天达标数并支持重置筛选', async () => {
    const pinia = createPinia();
    const store = useAttendPeriodStore(pinia);
    store.resp = {
      dataset: {
        rider_detail: {
          rows: [
            { rider_id: 'r1', rider_name: '骑手1', team_id: 1, team_name: '站点A', full_day_achieved: true, cells: {} },
            { rider_id: 'r2', rider_name: '骑手2', team_id: 1, team_name: '站点A', full_day_achieved: false, cells: {} },
          ],
          periods: [],
        },
      },
    };
    const wrapper = mount(AttendRiderBoard, { global: { plugins: [pinia] } });
    await nextTick();
    expect(wrapper.vm.riderRowsSorted).toHaveLength(2);
    expect(wrapper.vm.fullAchievedCount).toBe(1);
    expect(wrapper.vm.hasFilter).toBe(false);
    wrapper.vm.rbKeyword = '骑手1';
    await nextTick();
    expect(wrapper.vm.hasFilter).toBe(true);
    expect(wrapper.vm.riderRowsSorted).toHaveLength(1);
    wrapper.vm.resetFilters();
    await nextTick();
    expect(wrapper.vm.riderRowsSorted).toHaveLength(2);
    wrapper.unmount();
  });

  it('预排班加载失败时显式暴露错误，不叠加暂无数据空态', async () => {
    const pinia = createPinia();
    const store = useAttendPeriodStore(pinia);
    store.preLoaded = true;
    store.preError = '上游取数繁忙';
    store.preRaw = { rows: [], periods: [] };
    const wrapper = mount(AttendPreSchedule, { global: { plugins: [pinia] } });
    await nextTick();
    expect(wrapper.find('.pr-alert').exists()).toBe(true);
    expect(wrapper.text()).toContain('上游取数繁忙');
    expect(wrapper.find('.pr-retry').exists()).toBe(true);
    expect(wrapper.find('.el-empty').exists()).toBe(false);
    wrapper.unmount();
  });
});
