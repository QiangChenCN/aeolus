import { defineStore } from 'pinia';
import {
  fetchAttendDataset, fetchAttendFeedback, fetchPreSchedule, saveAttendFeedback,
} from '../api/attendance.js';
import { todayStr, shiftYmd, feedbackKey } from '@shared/attend-period/derive.js';

// 页面壳与各视图组件共享一次初始化，避免重复请求。
let initPromise = null;

export const useAttendanceStore = defineStore('attendance', {
  state: () => ({
    initialized: false,
    datasetKey: '',
    resp: null,
    loading: false,
    pulling: false,
    error: '',
    note: '',
    date: todayStr(),
    teamSel: [],
    teamSelTouched: false,
    feedbackRows: [],

    view: 'realtime',
    onlineView: 'online',
    keyword: '',
    statusFilter: 'all',
    schedFilter: '',
    wsFilter: [],
    delivFilter: [],
    orderSort: '',
    sortField: '',
    sortOrder: 'asc',
    periodFilter: [],
    achFilter: [],
    expanded: {},

    filterOpen: false,
    feedbackRow: null,
    moreTick: 0,

    preDates: [shiftYmd(1), shiftYmd(1)],
    preRaw: { rows: [], periods: [] },
    preLoading: false,
    preLoaded: false,
    preError: '',

    nowTick: Date.now(),
  }),
  getters: {
    tp(state) { return state.resp?.dataset?.time_period || { rows: [], summary: {} }; },
    station(state) { return state.resp?.dataset?.station_data || { rows: [], periods: [] }; },
    rider(state) { return state.resp?.dataset?.rider_detail || { rows: [], periods: [] }; },
    tpRows() { return this.tp.rows || []; },
    stationRows() { return this.station.rows || []; },
    stationPeriods() { return this.station.periods || []; },
    riderRows() { return this.rider.rows || []; },
    riderPeriods() { return this.rider.periods || []; },
    teamOptions() {
      return this.stationRows
        .filter((r) => Object.values(r.metrics || {}).some((m) => Number(m?.target) > 0))
        .map((r) => ({ id: String(r.team_id), name: r.team_name || String(r.team_id) }));
    },
    allTeamIds() { return this.teamOptions.map((t) => String(t.id)); },
    isAllTeamSelected() {
      return this.allTeamIds.length > 0 && this.allTeamIds.every((id) => this.teamSel.map(String).includes(id));
    },
    // null = 未手动筛选，展示全部；数组 = 只展示所选站点（空数组 = 无站点）
    filterTeamIds(state) { return state.teamSelTouched ? state.teamSel.map(String) : null; },
    stationRowsFiltered() {
      const ids = this.filterTeamIds;
      return ids === null ? this.stationRows : this.stationRows.filter((r) => ids.includes(String(r.team_id)));
    },
    riderRowsFiltered() {
      const ids = this.filterTeamIds;
      return ids === null ? this.riderRows : this.riderRows.filter((r) => ids.includes(String(r.team_id)));
    },
    feedbackMap(state) {
      const map = new Map();
      for (const row of state.feedbackRows || []) map.set(feedbackKey(row.team_id, row.rider_id, row.time_code), row);
      return map;
    },
    fetchedAt(state) { return (state.resp && state.resp.fetched_at) || this.tp.fetched_at || ''; },
    isCache(state) { return (state.resp && state.resp.source) === 'cache' || this.tp.source === 'cache'; },
    dataNote(state) { return state.resp?.data_note || ''; },
    needRefresh(state) { return !!state.resp && state.resp.need_refresh === true; },
    hasData() { return this.tpRows.length > 0 || this.stationRows.length > 0 || this.riderRows.length > 0; },
    teamLabel() {
      if (!this.teamSelTouched || !this.teamSel.length) return '全部站点';
      if (this.isAllTeamSelected) return '全部站点';
      if (this.teamSel.length === 1) return this.teamOptions.find((t) => String(t.id) === String(this.teamSel[0]))?.name || '1 个站点';
      return `${this.teamSel.length} 个站点`;
    },
    filterSummary() {
      return `${this.teamLabel} · ${this.date}`;
    },
  },
  actions: {
    ensureInit() {
      if (!initPromise) {
        this.initialized = true;
        initPromise = this.loadCached();
      }
      return initPromise;
    },
    syncTeamSelection() {
      if (!this.teamSelTouched) return;
      const ids = this.allTeamIds;
      this.teamSel = this.teamSel.filter((id) => ids.includes(String(id)));
    },
    markTeamTouched() { this.teamSelTouched = true; },
    toggleAllTeams() {
      const all = this.allTeamIds;
      this.teamSel = this.isAllTeamSelected ? all.filter((id) => !this.teamSel.map(String).includes(id)) : [...all];
      this.markTeamTouched();
      this.invalidatePre();
    },
    async loadFeedback() {
      try {
        const res = await fetchAttendFeedback({ date: this.date });
        this.feedbackRows = Array.isArray(res?.rows) ? res.rows : [];
      } catch (e) {
        this.feedbackRows = [];
      }
    },
    async saveFeedback(payload) {
      const res = await saveAttendFeedback(payload);
      if (!res?.ok) throw new Error(res?.error || '保存失败');
      const row = res.row;
      const key = feedbackKey(row.team_id, row.rider_id, row.time_code);
      const idx = this.feedbackRows.findIndex((r) => feedbackKey(r.team_id, r.rider_id, r.time_code) === key);
      if (idx >= 0) this.feedbackRows.splice(idx, 1, row);
      else this.feedbackRows.push(row);
      return row;
    },
    async loadCached(force = false) {
      if (!force && this.datasetKey === this.date && this.resp !== null) return;
      this.loading = true;
      this.error = '';
      try {
        const res = await fetchAttendDataset({ team: '__all__', date: this.date });
        if (res && res.need_refresh) this.resp = { need_refresh: true };
        else if (res && res.dataset) this.resp = res;
        else {
          this.error = (res && res.error) || '加载失败';
          this.resp = null;
        }
        this.datasetKey = this.date;
        this.syncTeamSelection();
        await this.loadFeedback();
      } catch (e) {
        this.error = e.message || '加载失败';
        this.resp = null;
      } finally {
        this.loading = false;
      }
    },
    async refresh() {
      if (this.loading) return;
      this.loading = true;
      this.error = '';
      try {
        const res = await fetchAttendDataset({ team: '__all__', date: this.date, refresh: true });
        if (res && res.dataset) {
          this.resp = res;
          this.datasetKey = this.date;
          this.syncTeamSelection();
          await this.loadFeedback();
          this.invalidatePre();
          uni.showToast({ title: '数据已刷新', icon: 'success' });
        } else {
          this.error = (res && res.error) || '刷新失败';
        }
      } catch (e) {
        this.error = e.message || '刷新失败';
      } finally {
        this.loading = false;
      }
    },
    async pullRefresh() {
      this.pulling = true;
      await this.refresh();
      this.pulling = false;
    },
    setDate(date) {
      if (!date || date === this.date) return;
      this.date = date;
      this.datasetKey = '';
      this.resp = null;
      this.invalidatePre();
      void this.loadCached();
    },
    tick() { this.nowTick = Date.now(); },
    loadMore() { this.moreTick = (this.moreTick || 0) + 1; },
    invalidatePre() {
      this.preLoaded = false;
      this.preRaw = { rows: [], periods: [] };
    },
    async loadPre(force = false) {
      if (this.preLoading) return;
      if (this.preLoaded && !force) return;
      this.preLoading = true;
      this.preError = '';
      try {
        await this.ensureInit();
        const [start, end] = this.preDates || [];
        if (!start || !end) throw new Error('请选择日期范围');
        const ids = this.filterTeamIds === null ? this.allTeamIds : this.filterTeamIds;
        if (!ids.length) throw new Error(this.needRefresh ? '请先刷新加载排班数据' : '没有可导出的站点');
        const res = await fetchPreSchedule({ teamIds: ids, start, end });
        if (res && res.ok) {
          this.preRaw = { rows: res.rows || [], periods: res.periods || [] };
          this.preLoaded = true;
        } else {
          this.preError = (res && res.error) || '预排班数据加载失败';
        }
      } catch (e) {
        this.preError = e.message || '预排班数据加载失败';
      } finally {
        this.preLoading = false;
      }
    },
  },
});
