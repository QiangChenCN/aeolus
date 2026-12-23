<template>
  <!-- 单项考核·超时：读历史运单明细（delivery_history），按考核 T8 口径展示超时运单明细。 -->
  <el-config-provider size="small">
    <div class="ta">
      <div class="ta-bar">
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
          class="ta-date"
          @change="onDateChange"
        />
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
        <span class="ta-tag">T8 口径：配送成功且超平台期望 &gt; 8 分钟 · 日期留空为全部历史</span>
      </div>

      <el-alert v-if="loadErrMsg" type="warning" :closable="false" show-icon class="ta-hint">
        {{ loadErrMsg }}
      </el-alert>
      <el-alert v-else-if="loaded && total === 0" type="info" :closable="false" show-icon class="ta-hint">
        所选历史范围内暂无 T8 超时明细（历史运单明细每日 04:00 滚动更新 T-1 ~ T-7，更早日期需先回补入库）。
      </el-alert>

      <div ref="bodyRef" class="ta-body">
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
import { fetchTeams } from '@shared/api/dashboards.js';
import { fetchDeliveryTimeoutHistoryOrders } from '@shared/api/delivery-timeout.js';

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

/* 缺省不限日期、不限站点 = 历史所有日期全部站点。 */
const dateRange = ref([]);
const teamSel = ref([]);
const keyword = ref('');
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
const bodyRef = ref(null);
const bodyH = ref(520);

/* 表格高度预留分页区（20px 间距 + 24px 分页条 + 8px 底部余量），分页贴底由 .ta-pg margin-top:auto 保证 */
const tableH = computed(() => Math.max(200, bodyH.value - 44));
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
let kwTimer = null;
let ro = null;

async function load() {
  const seq = ++reqSeq;
  loading.value = true;
  loadErrMsg.value = '';
  try {
    const [start, end] = dateRange.value || [];
    const team = !teamSel.value.length || teamSel.value.includes('__all__')
      ? ''
      : teamSel.value.join(',');
    const res = await fetchDeliveryTimeoutHistoryOrders({
      start, end, team, q: keyword.value,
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

function onDateChange() {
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
  void load();
}

watch(keyword, () => {
  clearTimeout(kwTimer);
  kwTimer = setTimeout(() => {
    page.value = 1;
    void load();
  }, KEYWORD_DEBOUNCE_MS);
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
  if (typeof ResizeObserver !== 'undefined' && bodyRef.value) {
    ro = new ResizeObserver(measure);
    ro.observe(bodyRef.value);
  }
});
onUnmounted(() => {
  clearTimeout(kwTimer);
  if (ro) ro.disconnect();
});
</script>

<style scoped>
.ta { padding: var(--sp-20); display: flex; flex-direction: column; height: 100%; box-sizing: border-box; }
.ta-bar { display: flex; align-items: center; gap: var(--sp-12); margin-bottom: var(--sp-16); flex-wrap: wrap; }
/* EP 在 .el-date-editor 上自带 --el-date-editor-daterange-width:350px，
   会盖掉 :root 继承值，故本页显式定宽到全站统一的 220px。 */
.ta-date { flex: 0 0 auto; width: 220px !important; }
.ta-sel { width: 220px; }
.ta-kw { width: 240px; }
.ta-tag { font-size: var(--el-font-size-small); color: var(--el-text-color-secondary); }
.ta-hint { margin-bottom: var(--sp-12); }
.ta-body { flex: 1; min-height: 0; display: flex; flex-direction: column; }
.ta-pg { flex: none; margin-top: auto; padding-top: var(--sp-20); display: flex; justify-content: flex-end; }

.rt { font-weight: var(--fw-bold); }
.rt--bad { color: var(--danger, #d32f2f); }

.ta-table {
  --el-table-header-bg-color: var(--el-color-primary-light-9);
  --el-table-header-text-color: var(--el-color-primary);
  flex: none;
  border-radius: var(--el-border-radius-base);
}
.ta-table :deep(.el-table th.el-table__cell),
.ta-table :deep(.el-table td.el-table__cell) { padding: 8px 0; }
.ta-table :deep(.el-table .cell) { line-height: 22px; white-space: nowrap; }
.ta-table :deep(.caret-wrapper) { display: none !important; }
.ta-table :deep(.ascending .caret-wrapper),
.ta-table :deep(.descending .caret-wrapper) { display: inline-flex !important; }
.ta-table :deep(.is-sortable:hover .caret-wrapper) { display: inline-flex !important; opacity: 0.4; cursor: pointer; }
.ta-table :deep(.el-table__header .cell) { white-space: nowrap; }
.ta-table :deep(.el-table__header th.el-table__cell) { text-align: center; }
</style>
