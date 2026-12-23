<template>
  <!-- 单项考核·超时：读历史运单明细（delivery_history），按考核 T8 口径展示超时运单明细。 -->
  <el-config-provider size="small">
    <div class="ta">
      <div class="ta-bar">
        <div class="range-picker">
          <el-date-picker
            v-model="dateRange"
            type="daterange"
            value-format="YYYY-MM-DD"
            range-separator="至"
            start-placeholder="开始日期"
            end-placeholder="结束日期"
            :shortcuts="shortcuts"
            :disabled-date="disabledDate"
            clearable
            @change="onDateChange"
          />
        </div>
        <el-select
          v-model="teamSel"
          multiple
          clearable
          collapse-tags
          collapse-tags-tooltip
          placeholder="全部站点"
          class="ta-sel"
          @change="onTeamChange"
        >
          <el-option
            v-for="o in teamOptions"
            :key="o.value"
            :label="o.label"
            :value="o.value"
          />
        </el-select>
        <el-input
          v-model="keyword"
          clearable
          placeholder="运单ID / 骑手 / 商家 / 站点"
          class="ta-kw"
        />
        <el-button :loading="loading" @click="onReload">刷新</el-button>
        <el-segmented v-model="viewMode" size="small" class="ta-view" :options="[
          { label: '图表', value: 'chart' },
          { label: '明细', value: 'detail' },
        ]" />
      </div>

      <el-alert v-if="viewMode === 'chart' ? chartErrMsg : loadErrMsg" type="warning" :closable="false" show-icon class="ta-hint">
        {{ viewMode === 'chart' ? chartErrMsg : loadErrMsg }}
      </el-alert>
      <el-alert v-else-if="loaded && activeTotal === 0" type="info" :closable="false" show-icon class="ta-hint">
        所选历史范围内暂无 T8 超时明细（历史运单明细每日 04:00 滚动更新 T-1 ~ T-7，更早日期需先回补入库）。
      </el-alert>

      <div v-if="drillLabel" class="ta-drill">
        <span>下钻筛选：{{ drillLabel }}</span>
        <el-button link type="primary" size="small" @click="clearDrill">清除筛选</el-button>
      </div>

      <div v-show="viewMode === 'chart'" class="ta-chart">
        <div class="ta-chart-head">
          <span class="ta-chart-title">T8 超时趋势 · {{ granularityLabel }}</span>
          <span class="ta-chart-sub">超时 {{ trendTotal }} 单 · 完成 {{ trendCompleted }} 单 · 单均复合超时 {{ fmtAvgCompound }} 秒</span>
          <el-segmented
            v-model="metricMode"
            size="small"
            class="ta-metric"
            :options="metricOptions"
          />
        </div>
        <div ref="chartEl" v-loading="chartLoading" class="ta-chart-canvas" />
      </div>

      <div v-show="viewMode === 'detail'" ref="bodyRef" class="ta-body">
        <el-table
          v-loading="loading"
          :data="rows"
          :height="tableH"
          stripe
          border
          class="ta-table"
          empty-text="暂无历史 T8 超时运单明细"
          :default-sort="{ prop: 'over_min', order: 'descending' }"
          @sort-change="onSortChange"
        >
          <el-table-column prop="stat_date" label="日期" min-width="110" align="center" sortable="custom" />
          <el-table-column prop="order_id" label="运单ID" min-width="170" fixed sortable="custom" show-overflow-tooltip />
          <el-table-column prop="rider_id" label="骑手ID" min-width="120" fixed sortable="custom" show-overflow-tooltip />
          <el-table-column prop="rider_name" label="骑手姓名" min-width="110" fixed sortable="custom" show-overflow-tooltip />
          <el-table-column prop="team_id" label="站点ID" min-width="130" sortable="custom" show-overflow-tooltip />
          <el-table-column prop="team_name" label="站点姓名" min-width="170" sortable="custom" show-overflow-tooltip />
          <el-table-column prop="merchant_id" label="商家ID" min-width="120" sortable="custom" show-overflow-tooltip />
          <el-table-column prop="merchant_name" label="商家名称" min-width="150" sortable="custom" show-overflow-tooltip />
          <el-table-column prop="flow_no" label="流水号" min-width="140" sortable="custom" show-overflow-tooltip />
          <el-table-column prop="over_min" label="超时分钟" min-width="100" align="center" sortable="custom">
            <template #default="{ row }">{{ fmtMin(row.over_min) }}</template>
          </el-table-column>
          <el-table-column prop="compound_overtime_sec" label="复合超时时长(秒)" min-width="150" align="center" sortable="custom">
            <template #default="{ row }"><span class="rt rt--bad">{{ fmtMin(row.compound_overtime_sec) }}</span></template>
          </el-table-column>
          <el-table-column prop="arrive_dur_sec" label="到店时长" min-width="110" align="center" sortable="custom">
            <template #default="{ row }">{{ fmtSecToMin(row.arrive_dur_sec) }}</template>
          </el-table-column>
          <el-table-column prop="wait_dur_sec" label="等餐时长" min-width="110" align="center" sortable="custom">
            <template #default="{ row }">{{ fmtSecToMin(row.wait_dur_sec) }}</template>
          </el-table-column>
          <el-table-column prop="deliver_dur_sec" label="配送时长" min-width="110" align="center" sortable="custom">
            <template #default="{ row }">{{ fmtSecToMin(row.deliver_dur_sec) }}</template>
          </el-table-column>
          <el-table-column prop="accept_time" label="骑手接单时间" min-width="170" align="center" sortable="custom" />
          <el-table-column prop="arrive_time" label="骑手到店时间" min-width="170" align="center" sortable="custom" />
          <el-table-column prop="pickup_time" label="骑手取餐时间" min-width="170" align="center" sortable="custom" />
          <el-table-column prop="deliver_time" label="骑手送达时间" min-width="170" align="center" sortable="custom" />
          <el-table-column prop="expect_time" label="平台期望时间" min-width="170" align="center" sortable="custom" />
        </el-table>
        <div class="ta-pg">
          <el-pagination
            v-model:current-page="page"
            v-model:page-size="pageSize"
            :total="total"
            :page-sizes="[25, 50, 75, 100]"
            layout="total, sizes, prev, pager, next, jumper"
            background
            @current-change="onPageChange"
            @size-change="onPageSizeChange"
          />
        </div>
      </div>
    </div>
  </el-config-provider>
</template>

<script setup>
import { computed, nextTick, onMounted, onUnmounted, ref, watch } from 'vue';
import * as echarts from 'echarts/core';
import { BarChart, LineChart } from 'echarts/charts';
import { GridComponent, LegendComponent, TooltipComponent } from 'echarts/components';
import { CanvasRenderer } from 'echarts/renderers';
import { fetchTeams } from '@shared/api/dashboards.js';
import { fetchDeliveryTimeoutHistoryOrders, fetchDeliveryTimeoutHistoryTrend } from '@shared/api/delivery-timeout.js';

echarts.use([BarChart, LineChart, GridComponent, LegendComponent, TooltipComponent, CanvasRenderer]);

/* 与配送超时看板·运单明细完全一致的格式化（本看板私有，不跨 feature 引用）。 */
function fmtMin(v) {
  return v == null ? '—' : v;
}
function fmtSecToMin(v) {
  if (v == null) return '—';
  const m = v / 60;
  return Number.isInteger(m) ? m : Math.round(m * 10) / 10;
}

const DAY_MS = 86400000;
const KEYWORD_DEBOUNCE_MS = 350;
function todayYmd() {
  return new Date(Date.now() + 8 * 3600 * 1000).toISOString().slice(0, 10);
}
function shiftDay(n) {
  return new Date(Date.now() + 8 * 3600 * 1000 + n * DAY_MS).toISOString().slice(0, 10);
}
const shortcuts = [
  { text: '昨天', value: () => [shiftDay(-1), shiftDay(-1)] },
  { text: '最近 7 天', value: () => [shiftDay(-7), shiftDay(-1)] },
  { text: '最近 30 天', value: () => [shiftDay(-30), shiftDay(-1)] },
  { text: '全部历史', value: () => [] },
];
function disabledDate(time) {
  return time.getTime() > Date.parse(todayYmd() + 'T23:59:59+08:00');
}

/* 分段视图：默认图表（T8 超时单量 + 复合超时时长双轴趋势）；明细复用下方 T8 明细表。 */
const viewMode = ref('chart');
/* 图表指标：双指标对照 / 仅超时单量 / 仅单均复合超时时长（单指标切单轴，避免双轴误读）。 */
const metricMode = ref('both');
const metricOptions = [
  { label: '全部', value: 'both' },
  { label: '超时单量', value: 'count' },
  { label: '单均复合超时时长', value: 'compound' },
];
/* 缺省日期 T-1（昨天）、不限站点；清空日期或点「全部历史」可查全部历史。 */
const dateRange = ref([shiftDay(-1), shiftDay(-1)]);
const teamSel = ref([]);
const keyword = ref('');
/* 图表下钻：{ hour: '12', date: '' } 或 { hour: '', date: '2026-12-19' }，只作用于明细。 */
const drill = ref({ hour: '', date: '' });
const teams = ref([]);
const teamStats = ref([]);
const rows = ref([]);
const total = ref(0);
const page = ref(1);
const pageSize = ref(25);
const sort = ref('over_min');
const order = ref('desc');
const loading = ref(false);
const loaded = ref(false);
const loadErrMsg = ref('');
const trend = ref({
  granularity: 'day', buckets: [], total: 0, completed: 0,
  compound_overtime_sec: 0, avg_compound_overtime_sec: 0,
});
const chartLoading = ref(false);
const chartErrMsg = ref('');
const chartEl = ref(null);
const bodyRef = ref(null);
const bodyH = ref(520);

/* 表格高度预留分页区（20px 间距 + 24px 分页条 + 8px 底部余量），分页贴底由 .ta-pg margin-top:auto 保证 */
const tableH = computed(() => Math.max(200, bodyH.value - 44));
const trendTotal = computed(() => Number(trend.value?.total) || 0);
const trendCompleted = computed(() => Number(trend.value?.completed) || 0);
const activeTotal = computed(() => viewMode.value === 'chart' ? trendTotal.value : total.value);
const fmtAvgCompound = computed(() => Math.round((Number(trend.value?.avg_compound_overtime_sec) || 0) * 100) / 100);
const granularityLabel = computed(() => (
  trend.value?.granularity === 'hour'
    ? '按小时（运单完成时间）· 点击柱体下钻明细'
    : '按天（历史日期）· 点击柱体下钻明细'
));
const drillLabel = computed(() => {
  if (drill.value.hour) {
    const h = drill.value.hour;
    const next = String((Number(h) + 1) % 24).padStart(2, '0');
    return `${h}:00–${next}:00（运单完成时间）`;
  }
  return drill.value.date ? `${drill.value.date}（历史日期）` : '';
});
const teamOptions = computed(() => {
  const stat = new Map((teamStats.value || []).map((t) => [String(t.team), Number(t.rows) || 0]));
  return [
    { label: '全部站点', value: '__all__' },
    ...teams.value.map((t) => ({
      label: `${t.name}（${stat.get(String(t.id)) ?? 0}）`,
      value: t.id,
    })),
  ];
});

let reqSeq = 0;
let trendSeq = 0;
let kwTimer = null;
let ro = null;
let chart = null;
let chartRo = null;

function filterParams() {
  const [start, end] = dateRange.value || [];
  const team = !teamSel.value.length || teamSel.value.includes('__all__')
    ? ''
    : teamSel.value.join(',');
  return { start, end, team, q: keyword.value };
}

async function loadDetail() {
  const seq = ++reqSeq;
  loading.value = true;
  loadErrMsg.value = '';
  try {
    const res = await fetchDeliveryTimeoutHistoryOrders({
      ...filterParams(),
      date: drill.value.date, hour: drill.value.hour,
      sort: sort.value, order: order.value, page: page.value, pageSize: pageSize.value,
    });
    if (seq !== reqSeq) return;
    if (!res || res.ok === false) {
      loadErrMsg.value = '读取历史 T8 超时明细失败：' + ((res && res.error) || '服务异常');
      rows.value = [];
      total.value = 0;
      return;
    }
    rows.value = res.rows || [];
    total.value = Number(res.total) || 0;
    teamStats.value = res.teams || [];
    page.value = Number(res.page) || 1;
  } catch (e) {
    if (seq !== reqSeq) return;
    loadErrMsg.value = '读取历史 T8 超时明细失败：' + ((e && e.message) || '网络或超时');
    rows.value = [];
    total.value = 0;
  } finally {
    if (seq === reqSeq) {
      loading.value = false;
      loaded.value = true;
    }
  }
}

async function loadTrend() {
  const seq = ++trendSeq;
  chartLoading.value = true;
  chartErrMsg.value = '';
  try {
    const res = await fetchDeliveryTimeoutHistoryTrend(filterParams());
    if (seq !== trendSeq) return;
    if (!res || res.ok === false) {
      chartErrMsg.value = '读取历史 T8 趋势失败：' + ((res && res.error) || '服务异常');
      trend.value = {
        granularity: 'day', buckets: [], total: 0, completed: 0,
        compound_overtime_sec: 0, avg_compound_overtime_sec: 0,
      };
      return;
    }
    trend.value = res;
    if (viewMode.value === 'chart') await renderChart();
  } catch (e) {
    if (seq !== trendSeq) return;
    chartErrMsg.value = '读取历史 T8 趋势失败：' + ((e && e.message) || '网络或超时');
    trend.value = { granularity: 'day', buckets: [], total: 0, compound_overtime_sec: 0 };
  } finally {
    if (seq === trendSeq) chartLoading.value = false;
  }
}

function load() {
  return Promise.all([loadDetail(), loadTrend()]);
}

function buildChartOption() {
  const buckets = trend.value?.buckets || [];
  const hourly = trend.value?.granularity === 'hour';
  const mode = metricMode.value;
  const both = mode === 'both';
  const showCount = both || mode === 'count';
  const showCompound = both || mode === 'compound';
  const C_BLUE = '#5470c6';
  const C_RED = '#ee6666';
  const grad = (top, bottom) => new echarts.graphic.LinearGradient(0, 0, 0, 1, [
    { offset: 0, color: top }, { offset: 1, color: bottom },
  ]);
  const barStyle = (top, bottom) => ({
    borderRadius: [4, 4, 0, 0],
    color: grad(top, bottom),
  });
  // ECharts 默认数值轴会加千分位；这里统一输出纯数字（复合超时时长不要千分位）。
  // 轴名与刻度用对应系列配色，便于区分左右双轴。
  const valueAxis = (name, color, align = 'left') => ({
    type: 'value', name, minInterval: 1,
    nameTextStyle: { color, fontWeight: 600, align, padding: align === 'right' ? [0, 8, 0, 0] : [0, 0, 0, 4] },
    nameGap: 12,
    axisLine: { show: false },
    axisTick: { show: false },
    axisLabel: { color, fontSize: 11, formatter: (v) => String(v) },
    splitLine: { lineStyle: { color: '#eef1f6', type: 'dashed' } },
  });
  const countAxis = valueAxis('超时单量(单)', C_BLUE);
  // 双轴时右轴不显示轴名（图例已带「(秒)」），避免轴名在窄屏下溢出容器；
  // 单指标时该轴在左侧，空间充足，保留完整轴名。
  const compoundAxis = valueAxis(both ? '' : '单均复合超时(秒)', C_RED, both ? 'right' : 'left');
  const yAxis = both
    ? [countAxis, compoundAxis]
    : [showCount ? countAxis : compoundAxis];
  // 单项视图在柱顶展示节点数值（纯数字、无千分位）；密集时自动隐藏重叠标签。
  const nodeLabel = (color) => ({
    show: true, position: 'top', distance: 5,
    color, fontSize: 11, fontWeight: 600, formatter: (p) => String(p.value),
  });
  const series = [];
  if (showCount) {
    series.push({
      name: 'T8 超时单量', type: 'bar', yAxisIndex: 0, barMaxWidth: 30,
      itemStyle: barStyle('#7891e8', '#4a66bd'),
      emphasis: { itemStyle: { color: grad('#8ba2f0', '#5470c6') } },
      label: both ? { show: false } : nodeLabel(C_BLUE),
      data: buckets.map((b) => b.count),
    });
  }
  if (showCompound) {
    const name = '单均复合超时时长(秒)';
    const data = buckets.map((b) => b.avg_compound_overtime_sec);
    series.push(both ? {
      name, type: 'line', yAxisIndex: 1, smooth: 0.35,
      symbol: 'circle', symbolSize: 6, showSymbol: data.length <= 32,
      lineStyle: { color: C_RED, width: 2.5 },
      itemStyle: { color: C_RED, borderColor: '#fff', borderWidth: 1.5 },
      areaStyle: { color: grad('rgba(238,102,102,0.18)', 'rgba(238,102,102,0.01)') },
      emphasis: { focus: 'series' },
      data,
    } : {
      // 单指标用柱形，整列可点，与「点击柱体下钻明细」保持一致。
      name, type: 'bar', yAxisIndex: 0, barMaxWidth: 30,
      itemStyle: barStyle('#f48c8c', '#e85d5d'),
      emphasis: { itemStyle: { color: grad('#f7a0a0', '#ee6666') } },
      label: nodeLabel(C_RED),
      data,
    });
  }
  return {
    animationDuration: 320,
    color: [C_BLUE, C_RED],
    tooltip: {
      trigger: 'axis',
      axisPointer: { type: 'shadow', shadowStyle: { color: 'rgba(84,112,198,0.06)' } },
      backgroundColor: 'rgba(255,255,255,0.96)',
      borderColor: '#e4e7ed',
      borderWidth: 1,
      padding: [10, 14],
      textStyle: { color: '#303133', fontSize: 12 },
      extraCssText: 'box-shadow: 0 4px 16px rgba(0,0,0,0.08); border-radius: 6px;',
      formatter(params) {
        const b = buckets[params[0]?.dataIndex] || {};
        const title = hourly ? `${b.key}:00` : b.key;
        const unit = (name) => (String(name).includes('单量') ? ' 单' : ' 秒');
        return [
          `<div style="font-weight:600;margin-bottom:4px">${title}</div>`,
          `<div style="color:#606266">完成订单：${Number(b.completed || 0)} 单</div>`,
          ...params.map((p) => `<div style="margin-top:2px">${p.marker}${p.seriesName}：${Number(p.value)}${unit(p.seriesName)}</div>`),
        ].join('');
      },
    },
    legend: both ? {
      data: ['T8 超时单量', '单均复合超时时长(秒)'], top: 0, left: 'center',
      icon: 'roundRect', itemWidth: 12, itemHeight: 8,
      textStyle: { color: '#606266', fontSize: 12 },
    } : { show: false },
    grid: { left: 16, right: 16, top: both ? 44 : 30, bottom: 8, containLabel: true },
    labelLayout: { hideOverlap: true },
    xAxis: {
      type: 'category',
      data: buckets.map((b) => b.label),
      axisLine: { lineStyle: { color: '#dcdfe6' } },
      axisTick: { show: false },
      axisLabel: { color: '#606266', fontSize: 11, hideOverlap: true },
    },
    yAxis,
    series,
  };
}

async function renderChart() {
  await nextTick();
  if (!chartEl.value) return;
  if (!chart) {
    chart = echarts.init(chartEl.value);
    chart.on('click', onChartClick);
    if (typeof ResizeObserver !== 'undefined') {
      chartRo = new ResizeObserver(() => chart?.resize());
      chartRo.observe(chartEl.value);
    }
  }
  chart.setOption(buildChartOption(), true);
}

function onChartClick(params) {
  const b = trend.value?.buckets?.[params.dataIndex];
  if (!b || b.key === 'unknown') return;
  drill.value = trend.value.granularity === 'hour'
    ? { hour: b.key, date: '' }
    : { hour: '', date: b.key };
  page.value = 1;
  viewMode.value = 'detail';
  void loadDetail();
}

function clearDrill() {
  drill.value = { hour: '', date: '' };
  page.value = 1;
  void loadDetail();
}

function onDateChange() {
  drill.value = { hour: '', date: '' };
  page.value = 1;
  void load();
}
function onTeamChange(val) {
  const next = Array.isArray(val) ? val : [];
  const all = next.includes('__all__');
  if (all && next.length > 1) {
    teamSel.value = next.filter((v) => v !== '__all__');
    return;
  }
  teamSel.value = all ? ['__all__'] : next;
  drill.value = { hour: '', date: '' };
  page.value = 1;
  void load();
}
function onSortChange({ prop, order: ord }) {
  sort.value = prop || 'over_min';
  order.value = ord === 'ascending' ? 'asc' : ord === 'descending' ? 'desc' : 'desc';
  page.value = 1;
  void load();
}
function onPageChange(p) {
  page.value = p;
  void load();
}
function onPageSizeChange(s) {
  pageSize.value = s;
  page.value = 1;
  void load();
}
function onReload() {
  drill.value = { hour: '', date: '' };
  void load();
}

watch(keyword, () => {
  clearTimeout(kwTimer);
  kwTimer = setTimeout(() => {
    drill.value = { hour: '', date: '' };
    page.value = 1;
    void load();
  }, KEYWORD_DEBOUNCE_MS);
});
/* 从隐藏视图切回时重新量高度 / 触发图表自适应，避免仍用旧尺寸 */
watch(viewMode, (v) => {
  if (v === 'detail') void nextTick(measure);
  else void renderChart();
});
watch(metricMode, () => {
  if (viewMode.value === 'chart') void renderChart();
});

function measure() {
  const h = bodyRef.value ? bodyRef.value.clientHeight : 0;
  if (h > 0) bodyH.value = Math.max(240, h - 8);
}

async function init() {
  try {
    const r = await fetchTeams();
    teams.value = (r && r.teams) || [];
  } catch {
    /* 站点目录失败不阻断明细加载，后端仍返回 team_id/team_name */
  }
  await load();
}

onMounted(async () => {
  await init();
  await nextTick();
  measure();
  await renderChart();
  if (typeof ResizeObserver !== 'undefined' && bodyRef.value) {
    ro = new ResizeObserver(measure);
    ro.observe(bodyRef.value);
  }
});
onUnmounted(() => {
  clearTimeout(kwTimer);
  if (ro) ro.disconnect();
  if (chartRo) chartRo.disconnect();
  if (chart) chart.dispose();
  chart = null;
});
</script>

<style scoped>
.ta { padding: var(--sp-20); display: flex; flex-direction: column; height: 100%; box-sizing: border-box; overflow-y: auto; }
.ta-bar { display: flex; align-items: center; gap: var(--sp-12); margin-bottom: var(--sp-16); flex-wrap: wrap; }
/* daterange 宽度由全局 .range-picker 统一控制（220px）；
   EP 不向 .el-date-editor 透传 scoped data-v，故必须用外层包装。 */
.ta-sel { width: 160px; }
.ta-kw { width: 200px; }
.ta-view { margin-left: auto; }
.ta-hint { margin-bottom: var(--sp-12); }
.ta-drill { display: flex; align-items: center; gap: var(--sp-8); margin-bottom: var(--sp-8); font-size: 12px; color: var(--el-text-color-secondary); }
/* 图表区固定高度，腾出下方空间承载后续新增的其他图表；容器可纵向滚动。 */
.ta-chart { flex: none; height: 280px; display: flex; flex-direction: column; }
.ta-chart-head { display: flex; align-items: baseline; gap: var(--sp-12); flex-wrap: wrap; margin-bottom: var(--sp-8); }
.ta-chart-title { font-weight: var(--fw-bold); }
.ta-chart-sub { color: var(--el-text-color-secondary); font-size: 12px; }
.ta-metric { margin-left: auto; }
.ta-chart-canvas {
  flex: 1; min-height: 0; width: 100%; box-sizing: border-box;
  background: var(--el-bg-color, #fff);
  border: 1px solid var(--el-border-color-lighter);
  border-radius: var(--el-border-radius-base);
}
.ta-body { flex: 1; min-height: 0; display: flex; flex-direction: column; }
.ta-pg { flex: none; margin-top: auto; padding-top: var(--sp-20); display: flex; justify-content: flex-end; }

.rt { font-weight: var(--fw-bold); }
.rt--bad { color: var(--danger, #d32f2f); }

/* 表头走 Element Plus 默认样式；仅保留表格容器与表体的紧凑排版。 */
.ta-table {
  flex: none;
  border-radius: var(--el-border-radius-base);
}
.ta-table :deep(.el-table td.el-table__cell) { padding: 8px 0; }
.ta-table :deep(.el-table__body .cell) { line-height: 22px; white-space: nowrap; }
</style>
