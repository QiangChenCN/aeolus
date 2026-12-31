import { describe, it, expect } from 'vitest';
import { mount } from '@vue/test-utils';
import { nextTick } from 'vue';
import { createPinia } from 'pinia';
import AttendRealtimeBoard from '../../src/features/attend-period/AttendRealtimeBoard.vue';
import { useAttendPeriodStore } from '../../src/features/attend-period/store.js';

const today = () => new Date(Date.now() + 8 * 3600 * 1000).toISOString().slice(0, 10);
const rider = (id, name, deliveryOrder, workStatus = 1) => ({
  rider_id: id, rider_name: name, team_id: 1, team_name: '站点A',
  cells: {
    1000: { scheduled: true, work_status: workStatus, delivery_order: deliveryOrder, orders: 1, online_sec: 3600 },
  },
});

describe('实时看板配送中单量筛选', () => {
  it('选项来自表格列去重，全选选项可在全选与清空间切换，并过滤骑手明细', async () => {
    const pinia = createPinia();
    const store = useAttendPeriodStore(pinia);
    store.date = today();
    store.resp = {
      fetched_at: `${today()}T12:00:00+08:00`,
      dataset: {
        time_period: { rows: [], summary: {} },
        station_data: {
          rows: [{ team_id: 1, team_name: '站点A', metrics: { 1000: { target: 4, scheduled: 4 } } }],
          periods: [],
        },
        rider_detail: {
          rows: [
            rider('r1', '骑手1', 0), rider('r2', '骑手2', 2, 3),
            rider('r3', '骑手3', 2), rider('r4', '骑手4', 5),
          ],
          periods: [{
            time_code: 1000, time_name: '实时时段', start_time: '00:00', end_time: '23:59',
            online_req_h: 1, orders_req: 1, is_full_day: false,
          }],
        },
      },
    };

    const wrapper = mount(AttendRealtimeBoard, { global: { plugins: [pinia] } });
    await nextTick();

    expect(wrapper.vm.delivOptions).toEqual([0, 2, 5]);
    expect(wrapper.findAll('.rt-el-table .el-table__row')).toHaveLength(4);
    expect(wrapper.vm.workStatusInfo({ workStatus: 3 }).text).toBe('下班');
    expect(wrapper.vm.wsOptions).toContain('下班');

    wrapper.vm.onDelivChange([2]);
    await nextTick();
    expect(store.delivFilter).toEqual([2]);
    expect(wrapper.findAll('.rt-el-table .el-table__row')).toHaveLength(2);

    wrapper.vm.onDelivChange(['__ALL__']);
    await nextTick();
    expect(store.delivFilter).toEqual([0, 2, 5]);
    expect(wrapper.findAll('.rt-el-table .el-table__row')).toHaveLength(4);

    wrapper.vm.onDelivChange([0, 2, 5, '__ALL__']);
    await nextTick();
    expect(store.delivFilter).toEqual([]);
    expect(wrapper.findAll('.rt-el-table .el-table__row')).toHaveLength(4);
    wrapper.unmount();
  });

  it('站点候选只含有应排人数站点，顶部多选默认全展示且可手动筛选', () => {
    const pinia = createPinia();
    const store = useAttendPeriodStore(pinia);
    store.resp = {
      dataset: {
        time_period: { rows: [], summary: {} },
        station_data: {
          rows: [
            { team_id: 1, team_name: '站点A', metrics: { 1000: { target: 5 } } },
            { team_id: 2, team_name: '站点B', metrics: { 1000: { target: 0 } } },
            { team_id: 3, team_name: '站点C', metrics: { 1000: { target: 3 } } },
          ],
          periods: [],
        },
        rider_detail: {
          rows: [
            rider('r1', '骑手1', 0), rider('r2', '骑手2', 0), rider('r3', '骑手3', 0),
          ],
          periods: [],
        },
      },
    };
    store.syncTeamSelection();

    expect(store.teamOptions).toEqual([
      { id: '1', name: '站点A' }, { id: '3', name: '站点C' },
    ]);
    expect(store.teamSel).toEqual([]);
    expect(store.isAllTeamSelected).toBe(false);
    expect(store.stationRowsFiltered).toHaveLength(3);

    store.markTeamTouched();
    store.teamSel = store.allTeamIds;
    expect(store.isAllTeamSelected).toBe(true);
    expect(store.stationRowsFiltered).toHaveLength(2);

    store.teamSel = ['3'];
    expect(store.stationRowsFiltered).toHaveLength(1);
    expect(store.stationRowsFiltered[0].team_id).toBe(3);
    expect(store.isAllTeamSelected).toBe(false);

    store.teamSel = [];
    expect(store.riderRowsFiltered).toHaveLength(0);
  });

  it('无缓存数据在表格空态区域提示刷新', () => {
    const pinia = createPinia();
    const store = useAttendPeriodStore(pinia);
    store.date = today();
    store.resp = { need_refresh: true };

    const wrapper = mount(AttendRealtimeBoard, { global: { plugins: [pinia] } });
    expect(wrapper.find('.rt-empty-board').exists()).toBe(true);
    // 上游取数已归后台定时同步，看板只读本地原始层 —— 空态不能再让用户去拉实时数据
    expect(wrapper.text()).toContain('当前暂无缓存数据，后台定时同步后点「刷新」即可更新');
    wrapper.unmount();
  });
});

describe('实时看板站点下钻', () => {
  it('点击站点收窄骑手明细，再点同一站点恢复全部', async () => {
    const pinia = createPinia();
    const store = useAttendPeriodStore(pinia);
    store.date = today();
    const riderOf = (id, teamId, teamName) => ({
      rider_id: id, rider_name: id, team_id: teamId, team_name: teamName,
      cells: { 1000: { scheduled: true, work_status: 1, delivery_order: 0, orders: 1, online_sec: 3600 } },
    });
    store.resp = {
      fetched_at: `${today()}T12:00:00+08:00`,
      dataset: {
        time_period: { rows: [], summary: {} },
        station_data: {
          rows: [
            { team_id: 1, team_name: '站点A', metrics: { 1000: { target: 2, scheduled: 2 } } },
            { team_id: 2, team_name: '站点B', metrics: { 1000: { target: 1, scheduled: 1 } } },
          ],
          periods: [],
        },
        rider_detail: {
          rows: [riderOf('r1', 1, '站点A'), riderOf('r2', 1, '站点A'), riderOf('r3', 2, '站点B')],
          periods: [{
            time_code: 1000, time_name: '实时时段', start_time: '00:00', end_time: '23:59',
            online_req_h: 1, orders_req: 1, is_full_day: false,
          }],
        },
      },
    };

    const wrapper = mount(AttendRealtimeBoard, { global: { plugins: [pinia] } });
    await nextTick();
    expect(wrapper.findAll('.rt-el-table .el-table__row')).toHaveLength(3);

    const rows = wrapper.findAll('.rt-station-row');
    expect(rows).toHaveLength(2);
    await rows[1].trigger('click');
    await nextTick();
    expect(wrapper.vm.drillTeamId).toBe('2');
    expect(wrapper.findAll('.rt-el-table .el-table__row')).toHaveLength(1);

    await rows[1].trigger('click');
    await nextTick();
    expect(wrapper.vm.drillTeamId).toBe('');
    expect(wrapper.findAll('.rt-el-table .el-table__row')).toHaveLength(3);

    await rows[0].trigger('click');
    await nextTick();
    expect(wrapper.vm.drillTeamId).toBe('1');
    await wrapper.findAll('.rt-station-row')[0].trigger('click');
    await nextTick();
    expect(wrapper.vm.drillTeamId).toBe('');
    wrapper.unmount();
  });
});

describe('预估达成双率值', () => {
  const period = [{
    time_code: 1000, time_name: '实时时段', start_time: '00:00', end_time: '23:59',
    online_req_h: 1, orders_req: 1, is_full_day: false,
  }];
  const doneRider = (id, teamId, teamName) => ({
    rider_id: id, rider_name: id, team_id: teamId, team_name: teamName,
    cells: { 1000: { scheduled: true, work_status: 1, delivery_order: 0, orders: 2, online_sec: 7200, achieved: true } },
  });

  function makeStore() {
    const pinia = createPinia();
    const store = useAttendPeriodStore(pinia);
    store.date = today();
    store.resp = {
      fetched_at: `${today()}T12:00:00+08:00`,
      dataset: {
        time_period: { rows: [], summary: {} },
        station_data: {
          rows: [
            { team_id: 1, team_name: '站点A', metrics: { 1000: { target: 10, scheduled: 5 } } },
            { team_id: 2, team_name: '站点B', metrics: { 1000: { target: 3, scheduled: 6 } } },
            { team_id: 3, team_name: '站点C', metrics: { 1000: { target: 0, scheduled: 0 } } },
          ],
          periods: [],
        },
        rider_detail: {
          rows: [doneRider('r1', 1, '站点A'), doneRider('r2', 1, '站点A'), doneRider('r3', 2, '站点B')],
          periods: period,
        },
      },
    };
    return { pinia, store };
  }

  it('总览与站点分别按排班/目标分母派生，缺分母显示空值，保持既有 rate 字段不变', async () => {
    const { pinia } = makeStore();
    const wrapper = mount(AttendRealtimeBoard, { global: { plugins: [pinia] } });
    await nextTick();

    // 分子同为 3：排班 3/11=27.3%，目标 3/13=23.1%
    expect(wrapper.vm.overview.schedRateShown).toBe(27.3);
    expect(wrapper.vm.overview.targetRateShown).toBe(23.1);
    expect(wrapper.vm.overview.rateShown).toBe(27.3);

    // 站点 A 排班 2/5=40%、目标 2/10=20%；站点 B 排班 1/6=16.7%、目标 1/3=33.3%；站点 C 无分母 → null
    const byId = Object.fromEntries(wrapper.vm.stationCards.map((s) => [s.team_id, s]));
    expect(byId['1'].schedRateShown).toBe(40);
    expect(byId['1'].targetRateShown).toBe(20);
    expect(byId['2'].schedRateShown).toBe(16.7);
    expect(byId['2'].targetRateShown).toBe(33.3);
    expect(byId['3'].schedRateShown).toBeNull();
    expect(byId['3'].targetRateShown).toBeNull();
    // Web 侧按排班率低率优先，shared 模型原排序不变
    expect(wrapper.vm.sortedStationCards.map((s) => s.team_id)).toEqual(['2', '1', '3']);
    expect(wrapper.vm.stationCards.map((s) => s.team_id)).toEqual(['1', '2', '3']);

    wrapper.vm.leftView = 'achievement';
    await nextTick();
    expect(wrapper.text()).toContain('预计排班达成率');
    expect(wrapper.text()).toContain('预计目标达成率');
    expect(wrapper.text()).toContain('27.3%');
    expect(wrapper.text()).toContain('23.1%');
    expect(wrapper.text()).toContain('排班 16.7%');
    expect(wrapper.text()).toContain('目标33.3%');
    expect(wrapper.text()).toContain('目标—');
    wrapper.unmount();
  });
});
