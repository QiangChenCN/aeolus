<template>
  <div class="dv">
    <div class="dv-bar">
      <h1 class="v-title">标准达成</h1>
    </div>
    <div class="dv-filter-bar">
      <el-select v-model="teamSel" size="small" style="width: 130px" placeholder="站点" @change="load">
        <el-option label="全部站点" value="__all__" />
        <el-option v-for="t in teamOptions" :key="t.id" :label="t.name" :value="t.id" />
      </el-select>
      <el-date-picker
        v-model="date" type="date" value-format="YYYY-MM-DD"
        placeholder="选择日期" size="small" clearable @change="load"
      />
      <el-tooltip v-for="h in hints" :key="h.key" :content="h.text" placement="bottom" :show-after="100">
        <span class="dv-inline-hint" :class="{ 'is-warning': h.type === 'warning' }">
          <el-icon><component :is="h.type === 'info' ? 'InfoFilled' : 'WarningFilled'" /></el-icon>
          {{ h.label }}
        </span>
      </el-tooltip>
      <div class="dv-refresh-group">
        <span
          class="dv-data-time"
          :class="{
            'is-stale': dataStale && !refreshState,
            'is-success': refreshState === 'success',
            'is-error': refreshState === 'error',
          }"
          :title="refreshTitle"
        >
          <el-icon><component :is="refreshIcon" /></el-icon> {{ refreshLabel }}
        </span>
        <el-button
          type="primary"
          size="small"
          :loading="refreshing"
          :disabled="refreshing || cooldown > 0"
          :title="cooldown > 0 ? `刷新过于频繁，请等待 ${cooldown} 秒（与后端限时一致）` : ''"
          @click="onRefresh"
        >
          <el-icon><Refresh /></el-icon>
          <span v-if="refreshing">刷新中…</span>
          <span v-else-if="cooldown > 0">请等待 {{ cooldown }}s</span>
          <span v-else>刷新</span>
        </el-button>
      </div>
    </div>

    <el-tabs v-model="tab" class="dv-tabs">
      <el-tab-pane label="站点看板" name="station">
        <div class="dv-table-wrap">
          <el-table v-loading="loading" :data="stationRows" stripe border size="small" class="dv-table" height="100%" :row-class-name="stationRowClass" @sort-change="onStationSort">
            <!-- 数值列 min-width 按 small 表格 12px 表头 + 24px 排序箭头 + 16px 内边距估算；站点名较长，单独保留 120 -->
            <el-table-column prop="team_name" label="站点" min-width="120" fixed sortable="custom" show-overflow-tooltip />
            <el-table-column prop="scale_target" label="天应排" min-width="80" align="center" sortable="custom" />
            <el-table-column label="门槛" min-width="72" align="center" sortable="custom">
              <template #default="{ row }">
                <span v-if="row._isTotal">{{ row.threshold_count == null ? '—' : row.threshold_count }}</span>
                <span v-else-if="row.threshold_count == null" class="dv-warn" :title="row.data_note || '未设置门槛'">未设置</span>
                <span v-else>{{ row.threshold_count }}</span>
              </template>
            </el-table-column>
            <el-table-column label="封顶" min-width="72" align="center" sortable="custom">
              <template #default="{ row }">
                <span v-if="row._isTotal">{{ row.cap_count == null ? '—' : row.cap_count }}</span>
                <span v-else-if="row.cap_count == null" class="dv-warn" :title="row.data_note || '未设置封顶'">未设置</span>
                <span v-else>{{ row.cap_count }}</span>
              </template>
            </el-table-column>
            <el-table-column prop="scheduled_num" label="排班" min-width="72" align="center" sortable="custom" />
            <el-table-column prop="schedule_rate" label="排班满足率" min-width="104" align="center" sortable="custom" show-overflow-tooltip>
              <template #default="{ row }"><span :class="rateCls(row.schedule_rate)">{{ fmtPct(row.schedule_rate) }}</span></template>
            </el-table-column>
            <el-table-column prop="rider_with_order" label="有单" min-width="72" align="center" sortable="custom" />
            <el-table-column prop="achieved_num" label="达标" min-width="72" align="center" sortable="custom" />
            <el-table-column prop="achieved_rate" label="达标率" min-width="80" align="center" sortable="custom" show-overflow-tooltip>
              <template #default="{ row }">
                <span :class="gradientRateCell(row, 'achieved_rate').cls" :style="gradientRateCell(row, 'achieved_rate').style">{{ fmtPct(row.achieved_rate) }}</span>
              </template>
            </el-table-column>
            <el-table-column prop="expected_achievable_num" label="预计达成" min-width="92" align="center" sortable="custom" show-overflow-tooltip />
            <el-table-column prop="expected_achievable_rate" label="预计达成率" min-width="104" align="center" sortable="custom" show-overflow-tooltip>
              <template #default="{ row }">
                <span :class="gradientRateCell(row, 'expected_achievable_rate').cls" :style="gradientRateCell(row, 'expected_achievable_rate').style">{{ fmtPct(row.expected_achievable_rate) }}</span>
              </template>
            </el-table-column>
          </el-table>
        </div>
      </el-tab-pane>

      <el-tab-pane label="骑手看板" name="rider">
          <div class="dv-filter">
            <el-input v-model="riderFilter" clearable placeholder="筛选骑手姓名" size="small" style="width: 180px">
              <template #prefix><el-icon><Search /></el-icon></template>
            </el-input>
            <el-select :model-value="riderStdFilter" multiple collapse-tags collapse-tags-tooltip clearable placeholder="全部" size="small" style="width: 150px" @change="onStdChange">
              <el-option label="全部" :value="ALL_SENTINEL" />
              <el-option v-for="s in riderStdOptions" :key="s" :label="s" :value="s" />
            </el-select>
            <el-select :model-value="riderOnlineFilter" multiple collapse-tags collapse-tags-tooltip clearable placeholder="在线状态" size="small" style="width: 140px" @change="onOnlineChange">
              <el-option v-for="o in riderOnlineOptions" :key="o.value" :label="o.label" :value="o.value" />
            </el-select>
            <el-popover placement="bottom-end" :width="280" trigger="click">
              <template #reference>
                <el-button size="small"><el-icon><Setting /></el-icon> 列设置</el-button>
              </template>
              <div class="col-set">
                <div v-for="g in COL_GROUPS" :key="g.name" class="col-set-group">
                  <div class="col-set-gname">{{ g.name }}</div>
                  <el-checkbox v-for="c in g.cols" :key="c.prop" v-model="colVis[c.prop]" size="small">{{ c.label }}</el-checkbox>
                </div>
                <div class="col-set-tip">「骑手ID / 姓名」为固定定位列；「所属站点」始终显示但可横向滚动</div>
              </div>
            </el-popover>
          </div>
          <div class="dv-rider-body">
            <div class="dv-table-wrap">
              <el-table v-loading="riderLoading" :data="riderPagedRows" stripe border size="small" class="dv-table" height="100%" empty-text="暂无骑手数据" @sort-change="onRiderSort">
                <el-table-column prop="rider_id" label="骑手ID" :min-width="riderColWidths['rider_id']" fixed sortable="custom" />
                <el-table-column prop="rider_name" label="骑手姓名" :min-width="riderColWidths['rider_name']" fixed sortable="custom">
                  <template #default="{ row }">
                    <span>{{ row.rider_name }}</span><el-tag size="small" :type="row.scheduled ? 'success' : 'info'" class="dv-sched-tag">{{ row.scheduled ? '排班' : '未排班' }}</el-tag>
                  </template>
                </el-table-column>
                <el-table-column prop="team_name" label="所属站点" :min-width="riderColWidths['team_name']" sortable="custom" />
                <el-table-column v-if="colVisible('valid_orders')" prop="valid_orders" label="有效完成单量" :min-width="riderColWidths['valid_orders']" align="center" sortable="custom" />
                <el-table-column v-if="colVisible('valid_online_min')" prop="valid_online_min" label="有效出勤时长" :min-width="riderColWidths['valid_online_min']" align="center" sortable="custom">
                  <template #default="{ row }">{{ fmtDur(row.valid_online_min) }}</template>
                </el-table-column>
                <el-table-column v-if="colVisible('full_day_carry_min')" prop="full_day_carry_min" label="全天背单时长" :min-width="riderColWidths['full_day_carry_min']" align="center" sortable="custom">
                  <template #default="{ row }">{{ fmtDur(row.full_day_carry_min) }}</template>
                </el-table-column>
                <el-table-column v-if="colVisible('achieved_standard')" prop="achieved_standard" label="达成标准" :min-width="riderColWidths['achieved_standard']" align="center" sortable="custom">
                  <template #default="{ row }"><el-tag size="small" :type="stdType(row.achieved_standard)">{{ row.achieved_standard }}</el-tag></template>
                </el-table-column>
                <el-table-column v-if="colVisible('std1_forecast_level')" prop="std1_forecast_level" label="预计可达标" :min-width="riderColWidths['std1_forecast_level']" align="center" sortable="custom">
                  <template #default="{ row }"><el-tag size="small" :type="fcType(row.std1_forecast)">{{ row.std1_forecast }}</el-tag></template>
                </el-table-column>
                <el-table-column v-if="colVisible('next_level_order_gap')" prop="next_level_order_gap" label="距下一标准单量差值" :min-width="riderColWidths['next_level_order_gap']" align="center" sortable="custom">
                  <template #default="{ row }"><span :class="{ 'dv-zero-gray': Number(row.next_level_order_gap) === 0 }">{{ row.next_level_order_gap }}</span></template>
                </el-table-column>
                <el-table-column v-if="colVisible('prev_level_duration_gap')" prop="prev_level_duration_gap" label="距下一标准时长差异" :min-width="riderColWidths['prev_level_duration_gap']" align="center" sortable="custom">
                  <template #default="{ row }"><span :class="{ 'dv-zero-gray': Number(row.prev_level_duration_gap) === 0 }">{{ fmtDur(row.prev_level_duration_gap) }}</span></template>
                </el-table-column>
                <el-table-column v-if="colVisible('carry_gap_min')" prop="carry_gap_min" label="全天背单时长差异" :min-width="riderColWidths['carry_gap_min']" align="center" sortable="custom">
                  <template #default="{ row }"><span :class="{ 'dv-zero-gray': Number(row.carry_gap_min) === 0 }">{{ fmtDur(row.carry_gap_min) }}</span></template>
                </el-table-column>
                <el-table-column v-if="colVisible('online_status_code')" prop="online_status_code" label="在线状态" :min-width="riderColWidths['online_status_code']" align="center" sortable="custom">
                  <template #default="{ row }"><el-tag size="small" :type="onlineTagType(row.online_status_code)">{{ row.online_status || '—' }}</el-tag></template>
                </el-table-column>
                <el-table-column v-if="colVisible('delivering_orders')" prop="delivering_orders" label="配送中单量" :min-width="riderColWidths['delivering_orders']" align="center" sortable="custom">
                  <template #default="{ row }"><span :class="{ 'dv-zero-gray': Number(row.delivering_orders) === 0 }">{{ row.delivering_orders }}</span></template>
                </el-table-column>
                <el-table-column v-if="colVisible('non_today_orders')" prop="non_today_orders" label="非今日订单" :min-width="riderColWidths['non_today_orders']" align="center" sortable="custom">
                  <template #default="{ row }"><span :class="{ 'dv-zero-gray': Number(row.non_today_orders) === 0 }">{{ row.non_today_orders }}</span></template>
                </el-table-column>
                <el-table-column v-if="colVisible('reverse_orders')" prop="reverse_orders" label="逆向单" :min-width="riderColWidths['reverse_orders']" align="center" sortable="custom">
                  <template #default="{ row }"><span :class="{ 'dv-zero-gray': Number(row.reverse_orders) === 0 }">{{ row.reverse_orders }}</span></template>
                </el-table-column>
                <el-table-column v-if="colVisible('reassign_orders')" prop="reassign_orders" label="改派单" :min-width="riderColWidths['reassign_orders']" align="center" sortable="custom">
                  <template #default="{ row }"><span :class="{ 'dv-zero-gray': Number(row.reassign_orders) === 0 }">{{ row.reassign_orders }}</span></template>
                </el-table-column>
              </el-table>
            </div>
            <el-pagination
              class="dv-pager" background size="small" :layout="pagerLayout"
              :total="riderTotal" :page-size="riderPageSize" :current-page="riderPage"
              :page-sizes="[25, 50, 75, 100]"
              @current-change="riderPage = $event" @size-change="onRiderSizeChange"
            />
          </div>
      </el-tab-pane>
    </el-tabs>
  </div>
</template>

<script setup>
import { computed, onMounted, onUnmounted, reactive, ref, watch } from 'vue';
import { Search, Refresh, Setting, Clock } from '@element-plus/icons-vue';
import { ElMessage } from 'element-plus';

import { filterRiders } from '@shared/utils/riderFilter.js';
import {
  fetchTeams, fetchStandardStationReport, fetchStandardRiders,
  refreshStandard, fetchRefreshStatus,
  fetchStandardGradeGlobal,
} from '@shared/api/dashboards.js';


const teams = ref([]);
const teamSel = ref('__all__');
/* 站点下拉严格按「标准达成设置」里当前月份的参与站点（partIds）显示，不回落全部站点、不回落默认站点 */
const partIds = ref(new Set());
/* 「标准达成设置」里的门槛/封顶百分比（与 achieved_rate 同为百分数口径），用于达标率渐变配色 */
const gradeCfg = ref({ default: { threshold: null, cap: null }, teams: {} });
const monthConfigured = ref(true);
const teamOptions = computed(() => (teams.value || []).filter((t) => partIds.value.has(String(t.id))));
const noStationConfig = computed(() => partIds.value.size === 0);
const tab = ref('station');
const riderFilter = ref('');
function todayStr() {
  const d = new Date();
  const p = (n) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}`;
}
const date = ref(todayStr());
const effDate = computed(() => date.value || todayStr());
function monthOf() { return effDate.value.slice(0, 7); }
const data = ref(null);
const loading = ref(false);
const refreshing = ref(false);
/* 刷新反馈落在「刷新于」标签上：成功短暂展示，失败持续到下一次刷新 */
const refreshState = ref('');   // '' | 'success' | 'error'
const refreshMsg = ref('');
let refreshStateTimer = null;
function setRefreshState(state, msg = '') {
  if (refreshStateTimer) clearTimeout(refreshStateTimer);
  refreshStateTimer = null;
  refreshState.value = state;
  refreshMsg.value = msg;
  if (state === 'success') {
    refreshStateTimer = setTimeout(() => {
      refreshState.value = '';
      refreshMsg.value = '';
    }, 4000);
  }
}
let pollTimer = null;

/* 进度轮询兜底：与后端 REFRESH_MAX_SEC（watchdog 强制收尾阈值）对齐。
   后端卡死时 running 会一直是 true，只靠「running=false 才复位」会把按钮永久锁在
   「刷新中…」。故这里再加两道闸：轮询总时长上限 + 后端自报 elapsed_sec 上限，
   任一超限就停止等待并把按钮交还给用户。 */
const POLL_MAX_SEC = 15 * 60;
let pollStartedAt = 0;
function stopPolling(reason) {
  if (pollTimer) { clearInterval(pollTimer); pollTimer = null; }
  refreshing.value = false;
  loading.value = false;
  riderLoading.value = false;
  if (reason) {
    ElMessage({ type: 'warning', message: reason, duration: 10000, showClose: true });
  }
}

// 刷新按钮冷却倒计时：对齐后端 refresh-all 频控（refresh-runner.service.ts 的
// RATE_LIMIT_SEC=60，全局 REFRESH_ALL_GLOBAL_GAP_SEC=15）。后端接受刷新的那一刻
// 起算 60s；若被频控拒绝（429 + RATE_LIMITED），用服务端返回的 retry_after 对齐剩余秒数。
const cooldown = ref(0);
let cooldownTimer = null;
const REFRESH_COOLDOWN_SEC = 60;
/* 分页器窄屏去掉 jumper，避免「总数+每页+页码+跳页」挤爆容器 */
const isNarrow = ref(false);
let pagerMq = null;
function onPagerMqChange(e) { isNarrow.value = e.matches; }
const pagerLayout = computed(() => isNarrow.value
  ? 'total, sizes, prev, pager, next'
  : 'total, sizes, prev, pager, next, jumper');
function startCooldown(sec) {
  const s = Math.max(1, Math.ceil(Number(sec) || REFRESH_COOLDOWN_SEC));
  cooldown.value = s;
  if (cooldownTimer) clearInterval(cooldownTimer);
  cooldownTimer = setInterval(() => {
    cooldown.value -= 1;
    if (cooldown.value <= 0) {
      clearInterval(cooldownTimer);
      cooldownTimer = null;
      cooldown.value = 0;
    }
  }, 1000);
}

const rows = computed(() => (data.value && data.value.rows) || []);
const needRefresh = computed(() => rows.value.some((r) => r.need_refresh) || (data.value && data.value.need_refresh));
const dataNote = computed(() => (data.value && data.value.data_note) || '');
/* 取数时间：原始数据最近一次落盘时间；若早于所选日期则视为过期 */
const dataTime = computed(() => (data.value && data.value.data_time) || '');
/* 右侧操作组只展示「月-日 时:分」，完整时间放到 title 提示 */
const dataTimeShort = computed(() => {
  const t = dataTime.value;
  if (!t) return '未知';
  return t.length >= 16 ? `${t.slice(5, 10)} ${t.slice(11, 16)}` : t;
});
const dataStale = computed(() => {
  const t = dataTime.value;
  if (!t) return true;                       // 无取数时间 → 视为过期/未知
  return t.slice(0, 10) < effDate.value;       // 取数日期 < 所选日期 → 过期
});
const refreshIcon = computed(() =>
  refreshState.value === 'success' ? 'CircleCheckFilled'
    : refreshState.value === 'error' ? 'WarningFilled' : 'Clock');
const refreshLabel = computed(() =>
  refreshState.value === 'success' ? '已刷新'
    : refreshState.value === 'error' ? '刷新失败' : `刷新于 ${dataTimeShort.value}`);
const refreshTitle = computed(() =>
  refreshState.value === 'error' ? refreshMsg.value
    : refreshState.value === 'success' ? `刷新完成，数据刷新时间：${dataTime.value || '未知'}`
      : (dataStale.value ? '数据刷新时间早于所选日期，数据可能已过期，请点「刷新」' : `数据刷新时间：${dataTime.value || '未知'}`));
/* 提示改为筛选行内紧凑标签：不占垂直空间，完整文案走 tooltip */
const hints = computed(() => {
  const list = [];
  if (needRefresh.value) {
    list.push({ key: 'refresh', type: 'info', label: '待刷新', text: '当前数据尚未刷新，点击「刷新」拉取最新结果。' });
  }
  if (dataNote.value) {
    list.push({ key: 'note', type: 'warning', label: '数据提示', text: dataNote.value });
  }
  if (noStationConfig.value) {
    const m = monthOf();
    list.push({
      key: 'config', type: 'warning', label: '站点未配置',
      text: monthConfigured.value
        ? `${m} 月份未添加任何参与考核站点（已保存为空），请到「考核设置 → 标准达成设置」添加站点。`
        : `${m} 月份尚未配置考核标准，请到「考核设置 → 标准达成设置」为该月份添加参与站点并保存，看板才会展示数据。`,
    });
  }
  return list;
});

/* 站点看板：合计行固定在第一行；自定义排序只作用于站点行，合计行始终置顶 */
const stationSortProp = ref('');
const stationSortOrder = ref('');
function onStationSort({ prop, order }) {
  stationSortProp.value = prop || '';
  stationSortOrder.value = order || '';
}
const stationDataRows = computed(() => rows.value);
const stationTotalRow = computed(() => {
  const list = stationDataRows.value;
  const sum = (k) => list.reduce((a, r) => a + (Number(r[k]) || 0), 0);
  /* 门槛/封顶是各站点按天应排算出的人数，跨站点可求和；未配置的站点跳过，全无配置则显示 — */
  const sumConfigured = (k) => {
    const vals = list.map((r) => r[k]).filter((v) => v != null).map(Number);
    return vals.length ? vals.reduce((a, b) => a + b, 0) : null;
  };
  const target = sum('scale_target');
  const scheduled = sum('scheduled_num');
  const achieved = sum('achieved_num');
  const exp = sum('expected_achievable_num');
  /* 后端 rate 字段是百分数（如 85.5 表示 85.5%），合计行按分子/分母汇总后须同口径换算 */
  const pct = (n, d) => (d ? Math.round((n / d) * 1000) / 10 : null);
  return {
    team_name: '合计',
    scale_target: target,
    threshold_count: sumConfigured('threshold_count'),
    cap_count: sumConfigured('cap_count'),
    scheduled_num: scheduled,
    schedule_rate: pct(scheduled, target),
    rider_with_order: sum('rider_with_order'),
    achieved_num: achieved,
    achieved_rate: pct(achieved, target),
    expected_achievable_num: exp,
    expected_achievable_rate: pct(exp, target),
    _isTotal: true,
  };
});
const stationRows = computed(() => {
  const list = stationDataRows.value.slice();
  const p = stationSortProp.value;
  const o = stationSortOrder.value;
  if (p && o) {
    const mul = o === 'ascending' ? 1 : -1;
    list.sort((a, b) => mul * cmpVal(a[p], b[p]));
  }
  return list.length ? [stationTotalRow.value, ...list] : [];
});
function stationRowClass({ row }) { return row._isTotal ? 'dv-total-row' : ''; }

function fmtPct(v) { return v == null ? '—' : (Math.round(v * 10) / 10) + '%'; }
function rateCls(v) {
  if (v == null) return '';
  if (v >= 80) return 'rate-good';
  if (v >= 50) return 'rate-mid';
  return 'rate-bad';
}

/* 达标率 / 预计达成率配色：门槛以下红，门槛~100% 红橙渐变，100% 橙，100%~封顶 橙绿渐变，封顶以上绿。
   门槛/封顶优先取「标准达成设置」的百分比配置（与率字段同为百分数口径），
   合计行按汇总后的门槛/封顶人数与天应排换算；配置缺失则回退原有三档色。 */
const RATE_RED = '#f56c6c';
const RATE_ORANGE = '#e6a23c';
const RATE_GREEN = '#1aac5a';
function mixHex(a, b, t) {
  const rgb = (hex) => [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16));
  const [r1, g1, b1] = rgb(a);
  const [r2, g2, b2] = rgb(b);
  const k = Math.max(0, Math.min(1, t));
  const ch = (x, y) => Math.round(x + (y - x) * k);
  return `rgb(${ch(r1, r2)}, ${ch(g1, g2)}, ${ch(b1, b2)})`;
}
function countBounds(row) {
  const target = Number(row.scale_target);
  if (!Number.isFinite(target) || target <= 0 || row.threshold_count == null || row.cap_count == null) return null;
  return {
    threshold: (Number(row.threshold_count) / target) * 100,
    cap: (Number(row.cap_count) / target) * 100,
  };
}
function boundsFor(row) {
  if (row._isTotal) return countBounds(row);
  const cfg = (gradeCfg.value.teams && gradeCfg.value.teams[String(row.team_id)]) || gradeCfg.value.default;
  if (cfg && Number.isFinite(cfg.threshold) && Number.isFinite(cfg.cap)) {
    return { threshold: cfg.threshold, cap: cfg.cap };
  }
  return countBounds(row);
}
function gradientRateColor(row, key) {
  const rate = Number(row[key]);
  if (!Number.isFinite(rate)) return null;
  const b = boundsFor(row);
  if (!b || !Number.isFinite(b.threshold) || !Number.isFinite(b.cap)) return null;
  if (rate < b.threshold) return RATE_RED;
  if (rate < 100) return mixHex(RATE_RED, RATE_ORANGE, b.threshold < 100 ? (rate - b.threshold) / (100 - b.threshold) : 0);
  if (rate <= 100) return RATE_ORANGE;
  if (b.cap > 100) {
    if (rate < b.cap) return mixHex(RATE_ORANGE, RATE_GREEN, (rate - 100) / (b.cap - 100));
    return RATE_GREEN;
  }
  return RATE_GREEN;
}
function gradientRateCell(row, key) {
  const color = gradientRateColor(row, key);
  return color ? { cls: 'rate-colored', style: { color } } : { cls: rateCls(row[key]), style: {} };
}

/* 骑手看板 */
const riderLoading = ref(false);
const riderRows = ref([]);
const riderLoaded = ref(false);
/* 「全部」哨兵：点击=全选，已全选再点=取消全部；达成标准 / 在线状态共用同一套逻辑 */
const ALL_SENTINEL = '__all__';
function useAllToggle(options, model) {
  const selected = computed(() => model.value.filter((v) => v !== ALL_SENTINEL));
  function onChange(val) {
    const arr = Array.isArray(val) ? val : [];
    const opts = options.value
      .map((o) => (typeof o === 'string' ? o : o.value))
      .filter((v) => v && v !== ALL_SENTINEL);
    const hadAll = model.value.includes(ALL_SENTINEL);
    const hasAll = arr.includes(ALL_SENTINEL);
    const picked = arr.filter((v) => opts.includes(v));

    if (hasAll && !hadAll) { model.value = opts.length ? [...opts, ALL_SENTINEL] : []; return; }
    if (!hasAll && hadAll) {
      model.value = picked.length === opts.length && opts.length > 0 ? [] : picked;
      return;
    }
    model.value = picked.length === opts.length && opts.length > 0
      ? [...picked, ALL_SENTINEL] : picked;
  }
  return { selected, onChange };
}

const riderStdFilter = ref([]);
const riderStdOptions = computed(() => {
  const set = new Set();
  (riderRows.value || []).forEach((r) => { if (r.achieved_standard != null) set.add(r.achieved_standard); });
  return [...set];
});
const { selected: riderStdSelected, onChange: onStdChange } = useAllToggle(riderStdOptions, riderStdFilter);

/* 在线状态选项与「在线状态」列文案一致（在线/小休/下线） */
const riderOnlineFilter = ref([]);
const riderOnlineOptions = computed(() => [
  { label: '全部', value: ALL_SENTINEL },
  { label: '在线', value: '在线' },
  { label: '小休', value: '小休' },
  { label: '下线', value: '下线' },
]);
const { selected: riderOnlineSelected, onChange: onOnlineChange } = useAllToggle(riderOnlineOptions, riderOnlineFilter);

const riderRowsView = computed(() => filterRiders(riderRows.value, {
  name: riderFilter.value,
  std: riderStdSelected.value,
  online: riderOnlineSelected.value,
}));

/* ============ 骑手看板：自定义排序 + 前端分页 ============ */
const riderPage = ref(1);
const riderPageSize = ref(25);
const riderSortProp = ref('');
const riderSortOrder = ref(''); // 'ascending' | 'descending' | ''
function onRiderSort({ prop, order }) {
  riderSortProp.value = prop || '';
  riderSortOrder.value = order || '';
  riderPage.value = 1;
}
function onRiderSizeChange(size) {
  riderPageSize.value = size;
  riderPage.value = 1;
}
/* 各列排序取值（与列 prop 对应；无 prop 的列已补 prop） */
function riderSortVal(row, prop) {
  switch (prop) {
    case 'valid_online_min': return Number(row.valid_online_min) || 0;
    case 'achieved_standard': return stdRank(row.achieved_standard);
    case 'std1_forecast_level': return fcRank(row.std1_forecast_level);
    case 'online_status_code': return onlineSort(row.online_status_code);
    default: {
      const v = row[prop];
      return v == null ? (typeof v === 'string' ? '' : -Infinity) : v;
    }
  }
}
function cmpVal(a, b) {
  if (typeof a === 'number' && typeof b === 'number') return a - b;
  return String(a == null ? '' : a).localeCompare(String(b == null ? '' : b), 'zh-Hans-CN');
}
const riderSortedRows = computed(() => {
  const arr = riderRowsView.value.slice();
  const p = riderSortProp.value;
  const o = riderSortOrder.value;
  if (p && o) {
    const mul = o === 'ascending' ? 1 : -1;
    arr.sort((a, b) => mul * cmpVal(riderSortVal(a, p), riderSortVal(b, p)));
  }
  return arr;
});
const riderTotal = computed(() => riderSortedRows.value.length);
const riderPagedRows = computed(() => {
  const start = (riderPage.value - 1) * riderPageSize.value;
  return riderSortedRows.value.slice(start, start + riderPageSize.value);
});
/* 筛选条件变化时回到第一页 */
watch([riderFilter, riderStdFilter, riderOnlineFilter], () => { riderPage.value = 1; });
function fmtDur(m) {
  if (m == null) return '—';
  const total = Math.round(Number(m) || 0);
  const h = Math.floor(total / 60);
  const mm = total % 60;
  return `${String(h).padStart(2, '0')}小时${String(mm).padStart(2, '0')}分钟`;
}
/* 全列自适应最小列宽：用 canvas 按 small 表格实际字号(12px)实测「表头 / 单元格」文本像素宽度，
   取较宽者 + 实际内边距/标签/排序箭头余量，保证不换行不省略。总宽超容器时，前 2 列固定冻结。 */
let _measureCtx = null;
function measureTextWidth(str, fontSize = 12, fontWeight = 400) {
  if (str == null) return 0;
  if (!_measureCtx) _measureCtx = document.createElement('canvas').getContext('2d');
  /* 用页面实际字体栈测量，避免换了 Inter/Noto Sans SC 后仍按旧字体估宽导致挤行 */
  const family = typeof window !== 'undefined'
    ? (getComputedStyle(document.body).fontFamily || 'sans-serif')
    : 'sans-serif';
  _measureCtx.font = `${fontWeight} ${fontSize}px ${family}`;
  return _measureCtx.measureText(String(str)).width;
}
/* 骑手看板列元信息：label=表头文案；fmt=单元格展示文本转换；tag=是否带 el-tag（需额外内边距）；
   statusText=在线状态文案取 online_status；extra=额外宽度（如姓名后附排班状态标签）。 */
const RIDER_COLUMNS = [
  { prop: 'rider_id', label: '骑手ID' },
  { prop: 'rider_name', label: '骑手姓名', extra: 46 },
  { prop: 'team_name', label: '所属站点' },
  { prop: 'valid_orders', label: '有效完成单量' },
  { prop: 'valid_online_min', label: '有效出勤时长', fmt: fmtDur },
  { prop: 'full_day_carry_min', label: '全天背单时长', fmt: fmtDur },
  { prop: 'achieved_standard', label: '达成标准', tag: true },
  { prop: 'std1_forecast_level', label: '预计可达标', tag: true },
  { prop: 'next_level_order_gap', label: '距下一标准单量差值' },
  { prop: 'prev_level_duration_gap', label: '距下一标准时长差异', fmt: fmtDur },
  { prop: 'carry_gap_min', label: '全天背单时长差异', fmt: fmtDur },
  { prop: 'online_status_code', label: '在线状态', tag: true, statusText: true },
  { prop: 'delivering_orders', label: '配送中单量' },
  { prop: 'non_today_orders', label: '非今日订单' },
  { prop: 'reverse_orders', label: '逆向单' },
  { prop: 'reassign_orders', label: '改派单' },
];
function riderColText(row, c) {
  if (c.statusText) return row.online_status || '—';
  if (c.fmt) return c.fmt(row[c.prop]);
  const v = row[c.prop];
  return v == null ? '' : String(v);
}
function riderColFitWidth(c) {
  /* .el-table--small .cell 左右内边距共 16px；caret-wrapper 宽 24px（仅排序列显示，统一预留避免排序后变窄）；
     el-tag--small 左右内边距+边框约 16px，取 18px 余量；再加 8px 防舍入/字体差异导致换行。 */
  const cellPadding = 16;
  const sortCaret = 24;
  const safe = 8;
  const headerW = measureTextWidth(c.label, 12, 700) + cellPadding + sortCaret + safe;
  let bodyMax = 0;
  for (const r of (riderRows.value || [])) {
    const w = measureTextWidth(riderColText(r, c), 12);
    if (w > bodyMax) bodyMax = w;
  }
  const bodyW = bodyMax + cellPadding + (c.tag ? 18 : 0) + (c.extra || 0) + safe;
  return Math.max(80, Math.ceil(Math.max(headerW, bodyW)));
}
/* 自托管字体 font-display:swap，字体就绪后 bump 一次，触发列宽按真实字体重算 */
const fontReadyTick = ref(0);
const riderColWidths = computed(() => {
  void fontReadyTick.value;
  const m = {};
  for (const c of RIDER_COLUMNS) m[c.prop] = riderColFitWidth(c);
  return m;
});
/* 方案1：列显隐设置——按指标分组，用户勾选显示哪些列；默认仅开启关键 KPI，表格更窄、避免横向滚动。
   前 2 列（骑手ID/姓名）为固定定位列；所属站点始终显示但参与横向滚动，均不在此设置范围内。 */
const COL_GROUPS = [
  { name: '单量', cols: [
    { prop: 'valid_orders', label: '有效完成单量' },
    { prop: 'delivering_orders', label: '配送中单量' },
    { prop: 'non_today_orders', label: '非今日订单' },
    { prop: 'reverse_orders', label: '逆向单' },
    { prop: 'reassign_orders', label: '改派单' },
    { prop: 'next_level_order_gap', label: '距下一标准单量差值' },
  ]},
  { name: '时长', cols: [
    { prop: 'valid_online_min', label: '有效出勤时长' },
    { prop: 'full_day_carry_min', label: '全天背单时长' },
    { prop: 'prev_level_duration_gap', label: '距下一标准时长差异' },
    { prop: 'carry_gap_min', label: '全天背单时长差异' },
  ]},
  { name: '达成', cols: [
    { prop: 'achieved_standard', label: '达成标准' },
    { prop: 'std1_forecast_level', label: '预计可达标' },
    { prop: 'online_status_code', label: '在线状态' },
  ]},
];
const colVis = reactive({
  valid_orders: true, delivering_orders: true, non_today_orders: true,
  reverse_orders: true, reassign_orders: true, next_level_order_gap: true,
  valid_online_min: true, full_day_carry_min: true, prev_level_duration_gap: true,
  carry_gap_min: true,
  achieved_standard: true, std1_forecast_level: true, online_status_code: true,
});
function colVisible(prop) { return colVis[prop] === true; }
const STD_RANK = { '标准5': 5, '标准4': 4, '标准3': 3, '标准2': 2, '标准1': 1, '未达标': 0, '时长未知': -1, '背单时长未知': -2 };
function stdRank(label) { return STD_RANK[label] ?? -2; }
function stdType(label) {
  if (label === '标准5' || label === '标准4') return 'success';
  if (label === '标准3') return 'warning';
  if (label === '标准2' || label === '标准1') return 'primary';
  if (label === '未达标') return 'danger';
  if (label === '背单时长未知') return 'warning';
  return 'info';
}
/* 在线状态（来自实时考勤 workStatus）：3=下线 / 2=小休 / 其他=在线 / null=未知 */
function onlineTagType(code) {
  if (code == null) return 'info';
  if (code === 3) return 'danger';
  if (code === 2) return 'warning';
  return 'success';
}
function onlineSort(code) {
  if (code == null) return -1;
  if (code === 3) return 0;   // 下线
  if (code === 2) return 1;   // 小休
  return 2;                   // 在线
}
/* 标准一达成预测（剩余时间外推）的排序与配色 */
const FC_RANK = { '已达成': 4, '轻松': 3, '一般': 2, '困难': 1, '时长未知': 0, '不可达标': -1, '背单时长未知': -2 };
function fcRank(level) { return level == null ? -1 : (level); }
function fcType(label) {
  if (label === '已达成' || label === '轻松') return 'success';
  if (label === '一般') return 'warning';
  if (label === '困难' || label === '不可达标') return 'danger';
  if (label === '背单时长未知') return 'warning';
  return 'info';
}

async function loadRiders() {
  riderLoading.value = true;
  try {
    const res = await fetchStandardRiders({ team: teamSel.value, start: start(), end: end(), month: monthOf() });
    riderRows.value = (res && res.rows) || [];
    riderLoaded.value = true;
  } catch (e) {
    ElMessage.error(e.message || '骑手数据加载失败');
    riderRows.value = [];
  } finally {
    riderLoading.value = false;
  }
}

function start() { return effDate.value; }
function end() { return effDate.value; }

/* 当前月份的参与考核站点（来自「标准达成设置」，有配置即参与），驱动站点下拉与看板联动 */
async function refreshParticipating() {
  try {
    const res = await fetchStandardGradeGlobal(monthOf());
    partIds.value = new Set(Object.keys((res && res.teams) || {}));
    monthConfigured.value = !!(res && res.configured);
    const pct = (cfg) => ({
      threshold: cfg && cfg.threshold_pct != null && cfg.threshold_pct !== '' ? Number(cfg.threshold_pct) : null,
      cap: cfg && cfg.cap_pct != null && cfg.cap_pct !== '' ? Number(cfg.cap_pct) : null,
    });
    const teamsCfg = {};
    for (const [tid, cfg] of Object.entries((res && res.teams) || {})) {
      teamsCfg[String(tid)] = pct(cfg);
    }
    gradeCfg.value = { default: pct(res && res.default), teams: teamsCfg };
    if (teamSel.value !== '__all__' && !partIds.value.has(String(teamSel.value))) {
      teamSel.value = '__all__';
    }
  } catch (e) {
    monthConfigured.value = true; // 配置接口异常时不误报「未配置」
    gradeCfg.value = { default: { threshold: null, cap: null }, teams: {} };
  }
}

async function load() {
  loading.value = true;
  try {
    const res = await fetchStandardStationReport({ team: teamSel.value, start: start(), end: end(), month: monthOf() });
    data.value = res || {};
  } catch (e) {
    ElMessage.error(e.message || '加载失败');
    data.value = { rows: [] };
  } finally {
    loading.value = false;
  }
}

/* 切到骑手看板且未加载过 → 拉取；站点/日期变化时若正在看骑手则重新拉 */
watch(tab, (v) => {
  if (v === 'rider' && !riderLoaded.value) loadRiders();
});
watch([teamSel, date], () => {
  riderLoaded.value = false;
  if (tab.value === 'rider') loadRiders();
});
/* 日期（月份）变化 → 重新拉取参与考核站点，驱动下拉与看板联动 */
watch(date, async () => {
  await refreshParticipating();
});

async function onRefresh() {
  if (refreshing.value || cooldown.value > 0) return;
  setRefreshState('');
  refreshing.value = true;
  loading.value = true;          // 覆盖「后端刷新计算 + 轮询等待」这段最长空窗，使表格全程有 loading 反馈
  riderLoading.value = true;
  try {
    const body = { start: start(), end: end() };
    if (teamSel.value !== '__all__') body.teams = [teamSel.value];
    const res = await refreshStandard(body);
    if (res && res.already_running) {
      ElMessage.info('已有刷新任务在进行');
      startCooldown(REFRESH_COOLDOWN_SEC);
      poll();
      return;
    }
    if (!res || !res.ok) {
      const msg = (res && res.error) || '刷新启动失败';
      setRefreshState('error', msg);
      ElMessage.error(msg);
      refreshing.value = false;
      loading.value = false;           // 启动失败不进入轮询，手动复位表格 loading
      riderLoading.value = false;
      return;
    }
    // 后端已接受刷新：从此时起进入 60s 冷却（与 RATE_LIMIT_SEC 对齐）
    startCooldown(REFRESH_COOLDOWN_SEC);
    poll();
  } catch (e) {
    // 后端频控：429 + RATE_LIMITED，body.retry_after 为实际剩余秒数（≤60 或全局 15s 窗口剩余）
    const ra = e && e.data && e.data.retry_after;
    startCooldown(ra && ra > 0 ? ra : REFRESH_COOLDOWN_SEC);
    const msg = humanizeErr(e.message || '刷新失败');
    setRefreshState('error', msg);
    ElMessage.error(msg);
    refreshing.value = false;
    loading.value = false;           // 异常不进入轮询，手动复位表格 loading
    riderLoading.value = false;
  }
}
/* 后端失败原因多为网络层错误码（DNS / 超时 / 连接重置），直接给码用户看不懂，
   这里补一句人话，原始信息仍完整保留便于排查。 */
function humanizeErr(msg) {
  const s = String(msg || '');
  if (/EAI_AGAIN|ENOTFOUND/.test(s)) return `${s}（DNS 解析失败，检查本机网络）`;
  if (/ETIMEDOUT|UND_ERR|timed out|超时/.test(s)) return `${s}（连接上游超时，稍后重试）`;
  if (/ECONNRESET|ECONNREFUSED/.test(s)) return `${s}（连接被重置/拒绝，稍后重试）`;
  return s;
}
function poll() {
  if (pollTimer) clearInterval(pollTimer);
  pollStartedAt = Date.now();
  pollTimer = setInterval(async () => {
    // 闸一：本地等待上限（后端状态接口异常 / 进程重启后状态残留时的最后兜底）
    if ((Date.now() - pollStartedAt) / 1000 > POLL_MAX_SEC) {
      stopPolling('等待刷新超过 15 分钟仍未结束，已停止等待，请稍后重试');
      load();
      return;
    }
    try {
      const st = await fetchRefreshStatus();
      const status = st && st.status;
      // 闸二：后端自报已跑太久（watchdog 会强制收尾，收尾前先别干等）
      const elapsed = Number(status && status.elapsed_sec) || 0;
      if (elapsed > POLL_MAX_SEC) {
        stopPolling(`刷新已运行 ${elapsed}s 仍未结束，已停止等待（后端会按超时处理），请稍后重试`);
        load();
        return;
      }
      if (!status || !status.running) {
        clearInterval(pollTimer); pollTimer = null;
        refreshing.value = false;
        loading.value = false;
        riderLoading.value = false;
        /* 后端把失败站点记在 status.error 里：只看 running=false 会一律提示「刷新完成」，
           于是阶段 0 取数失败（所有站点都没更新）也显示成功 —— 表现为「刷新了却不生效、也不报错」。
           这里必须先把 error 摆到用户面前。 */
        const errs = Array.isArray(status && status.error) ? status.error : [];
        if (errs.length) {
          const first = String((errs[0] && errs[0].error) || '未知原因');
          const more = errs.length > 1 ? `（另有 ${errs.length - 1} 个站点同样失败）` : '';
          const msg = `刷新失败：${humanizeErr(first)}${more}`;
          setRefreshState('error', msg);
          ElMessage({ type: 'error', message: msg, duration: 10000, showClose: true });
        } else if (!status) {
          const msg = '刷新状态读取失败，请确认后端服务是否正常';
          setRefreshState('error', msg);
          ElMessage.error(msg);
        } else {
          setRefreshState('success');
        }
        load();
        riderLoaded.value = false;
        if (tab.value === 'rider') loadRiders();
      }
    } catch (e) { /* 轮询失败忽略 */ }
  }, 2000);
}

onMounted(async () => {
  if (typeof window !== 'undefined' && window.matchMedia) {
    pagerMq = window.matchMedia('(max-width: 1280px)');
    isNarrow.value = pagerMq.matches;
    pagerMq.addEventListener('change', onPagerMqChange);
  }
  if (typeof document !== 'undefined' && document.fonts && document.fonts.ready) {
    document.fonts.ready.then(() => { fontReadyTick.value += 1; });
  }
  try { const t = await fetchTeams(); teams.value = (t && t.teams) || []; } catch (e) { /* ignore */ }
  await load();
  await refreshParticipating();
  // 刷新页面后从后端恢复刷新冷却：后端频控是进程级内存态（按用户 60s + 全局 15s），
  // 跨页面刷新仍有效，但前端 cooldown 是内存态会丢失，故加载时查询剩余秒数并重建倒计时，
  // 使「刷新页面也保持限制状态」。
  try {
    const st = await fetchRefreshStatus();
    const sec = st && st.status && st.status.cooldown_sec;
    if (sec && sec > 0) startCooldown(sec);
    // 后端仍有任务在跑（刚刷新过页面 / 从别的页签回来）：直接接入进度轮询，
    // 否则按钮显示「刷新」，点下去只会回一句 already_running。
    if (st && st.status && st.status.running) {
      refreshing.value = true;
      loading.value = true;
      poll();
    }
  } catch (e) { /* 查询失败不影响首屏 */ }
});

onUnmounted(() => {
  if (cooldownTimer) clearInterval(cooldownTimer);
  if (refreshStateTimer) clearTimeout(refreshStateTimer);
  if (pagerMq) pagerMq.removeEventListener('change', onPagerMqChange);
});
</script>

<style scoped>
/* 整页 flex 列布局，占满 app-main 高度，使表格区域可弹性填充视口、底部贴合边缘 */
.dv { --dv-fs-caption: 11px; padding: var(--sp-20); display: flex; flex-direction: column; height: 100%; box-sizing: border-box; overflow: hidden; }
.dv-bar { display: flex; align-items: center; gap: var(--sp-12); margin-bottom: var(--sp-12); flex-wrap: wrap; }
/* 站点/日期筛选独占一行，整体下移到标题行下方 */
.dv-filter-bar { display: flex; align-items: center; gap: var(--sp-12); margin-bottom: var(--sp-16); flex-wrap: wrap; }
/* 数据刷新时间 + 刷新按钮组成右侧操作组 */
.dv-refresh-group { margin-left: auto; display: flex; align-items: center; gap: var(--sp-8); }
.v-title { margin: 0; font-size: var(--el-font-size-extra-large); }
/* 需自定义宽度的输入组件用模板内联 style（EP 透传 $attrs.style，优先级最高）；
   日期框按 EP 默认宽度，不在此声明，避免两套宽度来源。 */
/* 字号：从 EP extra-small(12px) 再降两级 → 10px；灰度仍用 EP secondary 阶 */
.dv-data-time { display: inline-flex; align-items: center; gap: 4px; font-size: var(--dv-fs-caption); color: var(--el-text-color-secondary); white-space: nowrap; font-variant-numeric: tabular-nums; }
.dv-data-time.is-stale { color: var(--el-color-warning); font-weight: var(--fw-semibold); }
.dv-data-time.is-success { color: var(--el-color-success); font-weight: var(--fw-semibold); }
.dv-data-time.is-error { color: var(--el-color-danger); font-weight: var(--fw-semibold); }
/* 提示收拢为筛选行内紧凑标签，完整文案走 tooltip；不占垂直空间 */
.dv-inline-hint { display: inline-flex; align-items: center; gap: 4px; height: 24px; padding: 0 8px; border-radius: 12px; font-size: var(--dv-fs-caption); white-space: nowrap; color: var(--el-color-info); background: var(--el-color-info-light-9); }
.dv-inline-hint.is-warning { color: var(--el-color-warning); background: var(--el-color-warning-light-9); }
/* 表格根元素作为 flex item：min-width:0 破除 flex 默认的 min-width:auto，
   否则内部列宽之和(骑手看板 14 列)会把表格撑出容器，导致两个 tab 宽度不一致 */
.dv-table { border-radius: var(--el-border-radius-base); width: 100%; min-width: 0; flex: 1; }
/* 表格外层包裹层（不再使用 el-card）：占满标签页剩余高度；
   min-width:0 逐层传递，防止骑手看板多列撑出容器；el-table(height=100%) 贴合视口、内部滚动 */
.dv-table-wrap { flex: 1; min-height: 0; display: flex; min-width: 0; overflow: hidden; }
/* 骑手看板：表格 + 分页器纵向铺满；min-width:0 防止被超宽分页器撑出容器 */
.dv-rider-body { flex: 1; min-height: 0; display: flex; flex-direction: column; min-width: 0; }
/* 骑手看板列宽已按内容实测留足余量，单元格统一不换行（含骑手ID长数字串） */
.dv-rider-body :deep(.el-table__body .cell) { white-space: nowrap; }
.dv-pager { flex: none; padding: var(--sp-12) 0 0; display: flex; justify-content: flex-end; flex-wrap: wrap; row-gap: var(--sp-8); min-width: 0; }

/* tabs 占满 dv 剩余高度，内容区弹性填充，确保激活的表格填满可视区 */
.dv-tabs { flex: 1; min-height: 0; display: flex; flex-direction: column; }
.dv-tabs :deep(.el-tabs__header) { margin-bottom: var(--sp-12); flex: none; }
.dv-tabs :deep(.el-tabs__content) { flex: 1; min-height: 0; }
.dv-tabs :deep(.el-tab-pane) { height: 100%; display: flex; flex-direction: column; }
.dv-filter { display: flex; align-items: center; gap: var(--sp-12); row-gap: var(--sp-8); margin-bottom: var(--sp-12); flex-wrap: wrap; }
/* 所有可排序列都显示箭头：未激活用浅灰占位，保证列标题右边缘对齐 */
.dv-table :deep(.caret-wrapper) { display: inline-flex; }
/* 表头：主题浅底（light-9）+ 主题色文字；CSS 变量可被固定列的表头继承 */
.dv-table {
  --el-table-header-bg-color: var(--el-color-primary-light-9);
  --el-table-header-text-color: var(--el-color-primary);
}
/* 排序箭头缩小：三角边长 5px → 4px。注意 border 盒含透明边：
   升序可见区在盒内偏移 4~8px，降序在 0~4px，故 top/bottom 用 -2px 才能上下相邻不重叠 */
.dv-table :deep(.el-table__header .sort-caret) { border-width: 4px; }
.dv-table :deep(.el-table__header .sort-caret.ascending) { top: -2px; }
.dv-table :deep(.el-table__header .sort-caret.descending) { bottom: -2px; }
/* 默认箭头用主题 5 阶浅色，与 light-9 表头同色系且可辨识；当前排序列的对应方向箭头用主题色 */
.dv-table :deep(.el-table__header .sort-caret.ascending) { border-bottom-color: var(--el-color-primary-light-5); }
.dv-table :deep(.el-table__header .sort-caret.descending) { border-top-color: var(--el-color-primary-light-5); }
.dv-table :deep(.el-table__header .ascending .sort-caret.ascending) { border-bottom-color: var(--el-color-primary); }
.dv-table :deep(.el-table__header .descending .sort-caret.descending) { border-top-color: var(--el-color-primary); }
/* 表头防折行：列名与排序图标始终同一行 */
.dv-table :deep(.el-table__header .cell) { white-space: nowrap; }
/* 站点看板合计行（首行）：无背景（透明压过 stripe），保留加粗 + 首格左侧主题色条建立层次 */
.dv-table :deep(.el-table__body tr.dv-total-row > td.el-table__cell) {
  background: transparent !important;
  font-weight: var(--fw-bold);
}
.dv-table :deep(.el-table__body tr.dv-total-row > td.el-table__cell:first-child) {
  border-left: 3px solid var(--el-color-primary) !important;
}
/* 合计行所有单元格居中（站点列默认左对齐，这里统一改为居中；含 fixed 列） */
.dv-table :deep(tr.dv-total-row > td.el-table__cell > .cell) { text-align: center; }
/* 未设置门槛/封顶时的报错提醒（红字） */
.dv-warn { color: var(--el-color-danger); font-weight: var(--fw-semibold); }
/* 骑手姓名前的排班状态标签与姓名间距 */
.dv-sched-tag { margin-left: 6px; vertical-align: middle; font-size: var(--dv-fs-caption); height: 18px; line-height: 16px; padding: 0 5px; }
/* 指定列中值为 0 的单元格字色置浅灰（EP 占位灰阶） */
.dv-zero-gray { color: var(--el-text-color-placeholder); }
.rate-good { color: var(--el-color-success); font-weight: var(--fw-bold); }
.rate-mid { color: var(--el-color-warning); font-weight: var(--fw-bold); }
.rate-bad { color: var(--el-color-danger); font-weight: var(--fw-bold); }
.rate-colored { font-weight: var(--fw-bold); }
/* 列设置弹层：按指标分组勾选 */
.col-set { display: flex; flex-direction: column; gap: 12px; }
.col-set-group { display: flex; flex-direction: column; gap: 4px; }
.col-set-gname { font-size: var(--el-font-size-extra-small); font-weight: var(--fw-semibold); color: var(--el-text-color-secondary); margin-bottom: 2px; }
.col-set-tip { font-size: var(--el-font-size-extra-small); color: var(--el-text-color-secondary); line-height: 1.4; }
</style>
