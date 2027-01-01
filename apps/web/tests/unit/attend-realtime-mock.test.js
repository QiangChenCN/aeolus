import { describe, it, expect } from 'vitest';
import { mount } from '@vue/test-utils';
import { nextTick } from 'vue';
import { createPinia } from 'pinia';
import AttendRealtimeBoard from '../../src/features/attend-period/AttendRealtimeBoard.vue';
import { useAttendPeriodStore } from '../../src/features/attend-period/store.js';
import { applyOnlineRateMock, buildOnlineStats } from '@shared/attend-period/derive.js';

const today = () => new Date(Date.now() + 8 * 3600 * 1000).toISOString().slice(0, 10);
const PERIOD = {
  time_code: 1000, time_name: '实时时段', start_time: '00:00', end_time: '23:59',
  online_req_h: 2, orders_req: 1, is_full_day: false,
};
const makeRider = (id, team, workStatus, onlineSec) => ({
  rider_id: id, rider_name: `骑手${id}`, team_id: team, team_name: `站点${team}`,
  cells: {
    1000: {
      scheduled: true, orders: 2, online_sec: onlineSec, work_status: workStatus,
      delivery_order: 0, order_ok: true, online_ok: onlineSec >= 7200, achieved: onlineSec >= 7200,
      configured: true,
    },
  },
});
const makeRows = (onlineCount, total = 10) => Array.from({ length: total }, (_, i) =>
  makeRider(`r${i + 1}`, i < 5 ? 1 : 2, i < onlineCount ? 1 : 3, i < onlineCount ? 7200 : 0));

describe('实时看板模拟在线率', () => {
  it('按目标率调整骑手在线时长与状态，并联动达成标记，不修改原始数据', () => {
    const rows = makeRows(10);
    const mocked = applyOnlineRateMock(rows, PERIOD, 70, { nowMs: Date.now(), date: today() });
    const stats = buildOnlineStats(mocked, '1000');
    expect(stats.sched).toBe(10);
    expect(stats.online).toBe(7);
    expect(stats.rest).toBe(3);
    expect(stats.rate).toBe(70);
    const off = mocked.filter((r) => r.cells[1000].work_status !== 1);
    expect(off).toHaveLength(3);
    expect(off.every((r) => r.cells[1000].online_sec === 0 && r.cells[1000].achieved === false)).toBe(true);
    expect(rows.every((r) => r.cells[1000].work_status === 1 && r.cells[1000].online_sec === 7200)).toBe(true);
  });

  it('升率时把已有在线时长的离线骑手恢复为上班，无时长者补足已过时长', () => {
    const rows = makeRows(4);
    rows[4].cells[1000].online_sec = 3600;
    const mocked = applyOnlineRateMock(rows, PERIOD, 80, { nowMs: Date.now(), date: today() });
    expect(buildOnlineStats(mocked, '1000').rate).toBe(80);
    expect(mocked[4].cells[1000].work_status).toBe(1);
    expect(mocked[4].cells[1000].online_sec).toBe(3600);
    expect(mocked[5].cells[1000].work_status).toBe(1);
    expect(mocked[5].cells[1000].online_sec).toBeGreaterThan(0);
  });

  it('看板填率值应用后在线率、站点与骑手明细同步联动，清除后恢复真实值', async () => {
    const pinia = createPinia();
    const store = useAttendPeriodStore(pinia);
    store.date = today();
    store.resp = {
      fetched_at: `${today()}T12:00:00+08:00`,
      dataset: {
        time_period: { rows: [], summary: {} },
        station_data: {
          rows: [
            { team_id: 1, team_name: '站点1', metrics: { 1000: { target: 5, scheduled: 5 } } },
            { team_id: 2, team_name: '站点2', metrics: { 1000: { target: 5, scheduled: 5 } } },
          ],
          periods: [],
        },
        rider_detail: { rows: makeRows(10), periods: [PERIOD] },
      },
    };

    const wrapper = mount(AttendRealtimeBoard, { global: { plugins: [pinia] } });
    await nextTick();
    expect(wrapper.vm.onlineStats.rate).toBe(100);
    expect(wrapper.find('.rt-ctx-right .rt-mock-btn').exists()).toBe(true);
    expect(wrapper.find('.rt-panel-hd .rt-mock-btn').exists()).toBe(false);
    expect(wrapper.find('.rt-ctx-right .rt-mock-setting').exists()).toBe(false);
    expect(wrapper.find('.rt-ctx-right').element.firstElementChild.classList.contains('rt-mock-btn')).toBe(true);
    expect(wrapper.vm.onMockShow).toBeTypeOf('function');

    wrapper.vm.mockOpen = true;
    await nextTick();
    wrapper.vm.mockInput = 70;
    wrapper.vm.applyMock();
    await nextTick();

    expect(store.mockOnlineRate).toBe(70);
    expect(wrapper.vm.onlineStats.rate).toBe(70);
    expect(wrapper.vm.onlineStats.online).toBe(7);
    expect(wrapper.vm.onlineStats.rest).toBe(3);
    expect(wrapper.vm.stationOnlineCards.reduce((n, s) => n + s.online, 0)).toBe(7);
    expect(wrapper.vm.allRiderRows.filter((r) => r.doneSec === 0)).toHaveLength(3);
    expect(wrapper.find('.rt-hero-val').text()).toContain('70');
    expect(wrapper.find('.rt-mock-tag').exists()).toBe(false);

    wrapper.vm.clearMock();
    await nextTick();
    expect(store.mockOnlineRate).toBeNull();
    expect(wrapper.vm.onlineStats.rate).toBe(100);
    expect(wrapper.vm.allRiderRows.every((r) => r.doneSec === 7200)).toBe(true);
    wrapper.unmount();
  });
});
