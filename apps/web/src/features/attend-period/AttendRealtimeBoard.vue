<template>
  <div class="rt">
    <!-- 时段上下文条：进行中时段、时间窗与视图切换收口到一处，两个视图不再重复表头 -->
    <header v-if="selected" class="rt-ctx">
      <div class="rt-ctx-left">
        <span class="rt-live-dot" :class="{ 'is-running': selected.run === 'running' }" aria-hidden="true" />
        <span class="rt-ctx-period">{{ selected.time_name }}</span>
        <span class="rt-ctx-time num">{{ selected.start_time }} — {{ selected.end_time }}</span>
        <span v-if="selected.run === 'running'" class="rt-remain">剩余 {{ remainText(selected) }}</span>
      </div>
      <div class="rt-ctx-right">
        <el-popover v-model:visible="mockOpen" placement="bottom-end" :width="264"
                    trigger="click" @show="onMockShow">
          <template #reference>
            <button type="button" class="rt-mock-btn"
                    :class="{ 'is-active': mockRate != null }"
                    :title="mockRate == null ? '模拟实时在线率（调整骑手在线时长与状态）' : `当前模拟 ${mockRate}%，点击调整`">
              {{ mockRate == null ? '模拟在线率' : `模拟 ${mockRate}%` }}
            </button>
          </template>
          <div class="rt-mock-pop" @keydown.enter.prevent="applyMock">
            <div class="rt-mock-pop-row">
              <span class="rt-mock-label">目标在线率</span>
              <el-input-number v-model="mockInput" :min="0" :max="100" :step="1" :precision="0"
                               controls-position="right" size="small" class="rt-mock-input" />
              <span class="rt-mock-pct">%</span>
            </div>
            <div class="rt-mock-pop-actions">
              <el-button type="primary" size="small" @click="applyMock">应用</el-button>
              <el-button v-if="mockRate != null" size="small" @click="clearMock">清除模拟</el-button>
            </div>
            <p class="rt-mock-tip">按骑手在线时长与状态模拟，刷新页面后恢复真实数据</p>
          </div>
        </el-popover>
        <el-segmented v-model="leftView" :options="leftViewOptions" size="small" class="rt-seg" />
      </div>
    </header>

    <!-- 首次/刷新且无进行中时段：骨架占位，与两栏尺寸一致 -->
    <div v-if="loading && !selected" class="rt-body rt-skeleton" aria-busy="true">
      <div class="rt-left">
        <div class="rt-panel rt-sk-panel">
          <div class="rt-sk-hd"><span class="rt-sk-line w-40" /></div>
          <div class="rt-sk-hero"><span class="rt-sk-line w-30" /><span class="rt-sk-line w-60" /><span class="rt-sk-bar" /></div>
          <div class="rt-sk-list"><span class="rt-sk-line w-90" /><span class="rt-sk-line w-80" /><span class="rt-sk-line w-85" /></div>
        </div>
      </div>
      <div class="rt-panel rt-sk-panel rt-sk-riders">
        <div class="rt-sk-hd"><span class="rt-sk-line w-30" /><div class="rt-sk-tools"><span class="rt-sk-pill" /><span class="rt-sk-pill" /><span class="rt-sk-pill" /></div></div>
        <div class="rt-sk-list"><span class="rt-sk-line w-100" /><span class="rt-sk-line w-95" /><span class="rt-sk-line w-90" /><span class="rt-sk-line w-98" /><span class="rt-sk-line w-85" /><span class="rt-sk-line w-95" /><span class="rt-sk-line w-90" /></div>
      </div>
    </div>

    <div v-else-if="selected" class="rt-body">
      <div class="rt-left">
        <!-- 概览卡：实时在线 / 预估达成共用同一骨架，切换只换指标 -->
        <section class="rt-panel rt-overview">
          <header class="rt-panel-hd">
            <h2 class="rt-panel-title">{{ leftView === 'online' ? '实时在线' : '预估达成' }}</h2>
            <span class="rt-panel-note num">共 {{ (leftView === 'online' ? stationOnlineCards : sortedStationCards).length }} 站</span>
          </header>

          <div v-if="leftView === 'online' && onlineStats" class="rt-hero" :class="rateTone(onlineStats.rate)">
            <div class="rt-hero-top">
              <span class="rt-hero-label">在线率<em v-if="mockRate != null" class="rt-mock-tag">模拟</em></span>
              <span class="rt-hero-val num">{{ onlineStats.rate == null ? '—' : onlineStats.rate }}<small>%</small></span>
            </div>
            <div class="rt-bar rt-bar-lg">
              <i :class="rateTone(onlineStats.rate)" :style="{ width: barWidth(onlineStats.rate) }" />
              <span class="rt-bar-mark is-warn" aria-hidden="true" />
              <span class="rt-bar-mark is-bad" aria-hidden="true" />
            </div>
            <div class="rt-kpi-row">
              <div class="rt-kpi"><span>排班人数</span><b class="num">{{ onlineStats.sched }}</b></div>
              <div class="rt-kpi"><span>在线人数</span><b class="num">{{ onlineStats.online }}</b></div>
              <div class="rt-kpi is-bad"><span>未在线</span><b class="num">{{ onlineStats.notOnline }}</b></div>
            </div>
          </div>

          <div v-if="leftView === 'online' && onlineStats" class="rt-composition num">
            未在线构成：小休 {{ onlineStats.rest }} 人 · 下班 {{ onlineStats.offline }} 人
            <span v-if="onlineStats.offlineDeliv" class="rt-inline-tag">其中背单下班 {{ onlineStats.offlineDeliv }} 人</span>
          </div>


          <div v-if="leftView === 'achievement'" class="rt-hero">
            <div class="rt-dual">
              <div class="rt-rate-col" :class="rateTone(overview.schedRateShown)">
                <div class="rt-hero-top">
                  <span class="rt-hero-label">{{ selected.run === 'running' ? '预计排班达成率' : '排班达成率' }}</span>
                  <span class="rt-dual-val num">{{ fmtRate(overview.schedRateShown) }}</span>
                </div>
                <div class="rt-bar rt-bar-lg">
                  <i :class="rateTone(overview.schedRateShown)" :style="{ width: barWidth(overview.schedRateShown) }" />
                  <span class="rt-bar-mark is-warn" aria-hidden="true" />
                  <span class="rt-bar-mark is-bad" aria-hidden="true" />
                </div>
              </div>
              <div class="rt-rate-col" :class="rateTone(overview.targetRateShown)">
                <div class="rt-hero-top">
                  <span class="rt-hero-label">{{ selected.run === 'running' ? '预计目标达成率' : '目标达成率' }}</span>
                  <span class="rt-dual-val num">{{ fmtRate(overview.targetRateShown) }}</span>
                </div>
                <div class="rt-bar rt-bar-lg">
                  <i class="is-neutral" :style="{ width: barWidth(overview.targetRateShown) }" />
                  <span class="rt-bar-mark is-warn" aria-hidden="true" />
                  <span class="rt-bar-mark is-bad" aria-hidden="true" />
                </div>
              </div>
            </div>
            <div class="rt-kpi-row">
              <div class="rt-kpi"><span>目标人数</span><b class="num">{{ overview.target == null ? '—' : overview.target }}</b></div>
              <div class="rt-kpi"><span>排班人数</span><b class="num">{{ overview.scheduled == null ? '—' : overview.scheduled }}</b></div>
              <div class="rt-kpi is-brand"><span>已达标 + 预估可达</span><b class="num">{{ overview.achievedN + overview.projectedN }}</b></div>
            </div>
          </div>

          <div v-if="leftView === 'achievement'" class="rt-breakdown num">
            <div class="rt-brk is-done">
              <span class="rt-brk-top"><span class="rt-brk-dot" /><span>已达标</span></span><b>{{ overview.achievedN }}</b>
            </div>
            <div class="rt-brk is-project">
              <span class="rt-brk-top"><span class="rt-brk-dot" /><span>预估可达标</span></span><b>{{ overview.projectedN }}</b>
            </div>
            <div class="rt-brk is-bad">
              <span class="rt-brk-top"><span class="rt-brk-dot" /><span>不可达标</span></span><b>{{ overview.badN }}</b>
            </div>
          </div>
        </section>

        <!-- 站点排行：低率优先，点击下钻右侧骑手明细 -->
        <section class="rt-panel rt-stations">
          <header class="rt-panel-hd rt-panel-hd-sm">
            <h2 class="rt-panel-title">站点{{ leftView === 'online' ? '在线' : '预估达成' }}</h2>
            <span class="rt-panel-note">点击站点筛选明细</span>
          </header>
          <div class="rt-station-list">
            <template v-if="leftView === 'online'">
              <div v-for="s in stationOnlineCards" :key="s.team_id" class="rt-station-row"
                   :class="{ 'is-drill': String(drillTeamId) === String(s.team_id) }"
                   role="button" tabindex="0" :aria-pressed="String(drillTeamId) === String(s.team_id)"
                   @click="toggleDrill(s.team_id)" @keydown.enter.prevent="toggleDrill(s.team_id)" @keydown.space.prevent="toggleDrill(s.team_id)">
                <div class="rt-station-top">
                  <span class="rt-station-name" :title="s.team_name">{{ s.team_name }}</span>
                  <span class="rt-station-rate num" :class="s.tone">{{ s.rate == null ? '—' : s.rate + '%' }}</span>
                </div>
                <div class="rt-station-bar">
                  <i :class="s.tone" :style="{ width: barWidth(s.rate) }" />
                  <span class="rt-bar-mark is-warn" aria-hidden="true" />
                  <span class="rt-bar-mark is-bad" aria-hidden="true" />
                </div>
                <div class="rt-station-foot num">
                  排班 {{ s.sched }} · 在线 {{ s.online }} · 未在线 {{ s.notOnline }}（小休 {{ s.rest }}人 · 下班 {{ s.offline }}<span v-if="s.restDeliv"> · 背单小休 {{ s.restDeliv }}</span><span v-if="s.offlineDeliv"> · 背单下班 {{ s.offlineDeliv }}</span>）
                </div>
              </div>
              <div v-if="!stationOnlineCards.length" class="rt-empty">暂无站点在线数据</div>
            </template>
            <template v-else>
              <div v-for="s in sortedStationCards" :key="s.team_id" class="rt-station-row"
                   :class="{ 'is-drill': String(drillTeamId) === String(s.team_id) }"
                   role="button" tabindex="0" :aria-pressed="String(drillTeamId) === String(s.team_id)"
                   @click="toggleDrill(s.team_id)" @keydown.enter.prevent="toggleDrill(s.team_id)" @keydown.space.prevent="toggleDrill(s.team_id)">
                <div class="rt-station-top">
                  <span class="rt-station-name" :title="s.team_name">{{ s.team_name }}</span>
                  <span class="rt-station-rate num" :class="rateTone(s.schedRateShown)">
                    排班 {{ fmtRate(s.schedRateShown) }}
                  </span>
                </div>
                <div class="rt-station-bar">
                  <i :class="rateTone(s.schedRateShown)" :style="{ width: barWidth(s.schedRateShown) }" />
                  <span class="rt-bar-mark is-warn" aria-hidden="true" />
                  <span class="rt-bar-mark is-bad" aria-hidden="true" />
                </div>
                <div class="rt-station-target num">
                  <span>目标</span>
                  <span class="rt-station-bar is-sub"><i :style="{ width: barWidth(s.targetRateShown) }" /></span>
                  <b :class="rateTone(s.targetRateShown)">{{ fmtRate(s.targetRateShown) }}</b>
                </div>
                <div class="rt-station-foot num">
                  排班 {{ s.scheduled == null ? '—' : s.scheduled }} · 达标 {{ s.achievedN }} · 预估达标 {{ s.projectedN }} · 不可达标 {{ s.badN }}
                </div>
              </div>
              <div v-if="!sortedStationCards.length" class="rt-empty">暂无站点数据</div>
            </template>
          </div>
        </section>
      </div>

      <section class="rt-panel rt-riders">
        <header class="rt-panel-hd rt-riders-hd">
          <div class="rt-riders-title">
            <h2 class="rt-panel-title">骑手达成明细</h2>
            <button v-if="drillTeamId" type="button" class="rt-drill-chip" title="清除站点下钻" @click="drillTeamId = ''">
              仅看 {{ drillTeamName || drillTeamId }}<i aria-hidden="true">×</i>
            </button>
          </div>
          <div class="rt-tools" :class="{ 'is-more-open': moreFilters }">
            <el-input v-model="keyword" clearable placeholder="搜索骑手姓名 / ID" size="small" class="rt-search">
              <template #prefix><el-icon><Search /></el-icon></template>
            </el-input>
            <el-select v-model="statusFilter" clearable placeholder="达标状态" size="small" class="rt-status-sel">
              <el-option label="已达标" value="achieved" />
              <el-option label="可达标" value="projected" />
              <el-option label="不可达标" value="bad" />
            </el-select>
            <el-select v-model="schedFilter" clearable placeholder="排班" size="small" class="rt-sched-sel rt-m-extra">
              <el-option label="排班" value="yes" />
              <el-option label="未排班" value="no" />
            </el-select>
            <el-select v-model="wsFilter" multiple collapse-tags collapse-tags-tooltip :max-collapse-tags="1"
                       clearable placeholder="在线状态" size="small" class="rt-ws-sel rt-m-extra">
              <el-option v-for="opt in wsOptions" :key="opt" :label="opt" :value="opt" />
            </el-select>
            <el-select v-model="delivFilter" multiple collapse-tags collapse-tags-tooltip :max-collapse-tags="1"
                       clearable placeholder="配送中单量" size="small" class="rt-deliv-sel rt-m-extra" @change="onDelivChange">
              <el-option label="全选" :value="SELECT_ALL" />
              <el-option v-for="v in delivOptions" :key="v" :label="String(v)" :value="v" />
            </el-select>
            <select class="rt-m-sort rt-m-extra" :value="orderSort" aria-label="完成单量排序" @change="onMobileSortChange">
              <option value="">默认排序</option>
              <option value="asc">完成单量升序</option>
              <option value="desc">完成单量降序</option>
            </select>
            <button v-if="hasActiveFilters" type="button" class="rt-reset" @click="resetFilters">重置</button>
            <button type="button" class="rt-m-more" :aria-expanded="moreFilters" @click="moreFilters = !moreFilters">
              {{ moreFilters ? '收起筛选' : '更多筛选' }}
            </button>
          </div>
        </header>

        <div class="rt-table">
          <el-table
            :data="pagedRiders" stripe size="small" class="rt-el-table" height="100%"
            empty-text="该筛选条件下暂无骑手" :default-sort="{ prop: 'orders', order: orderSort || undefined }"
            @sort-change="onOrderSortChange"
          >
            <el-table-column prop="rider_id" label="骑手ID" min-width="90" align="center" fixed show-overflow-tooltip />
            <el-table-column prop="rider_name" label="骑手" min-width="120" fixed>
              <template #default="{ row }">
                <span class="rt-rider">
                  <span class="rt-rider-top">
                    <b>{{ row.rider_name || '—' }}</b>
                    <el-tag size="small" :type="row.scheduled ? 'primary' : 'info'">
                      {{ row.scheduled ? '排班' : '未排班' }}
                    </el-tag>
                  </span>
                </span>
              </template>
            </el-table-column>
            <el-table-column prop="team_name" label="站点" min-width="150" class-name="rt-col-nowrap" />
            <el-table-column label="在线状态" min-width="110" align="center">
              <template #default="{ row }">
                <el-tag size="small" :type="workStatusInfo(row).tagType">{{ workStatusText(row) }}</el-tag>
              </template>
            </el-table-column>
            <el-table-column prop="deliveryOrder" label="配送中单量" min-width="110" align="center">
              <template #default="{ row }">
                <span :class="{ 'rt-deliv': row.deliveryOrder > 0 }">{{ row.deliveryOrder }}</span>
              </template>
            </el-table-column>
            <el-table-column prop="orders" label="完成单量" min-width="150" align="center" sortable="custom">
              <template #default="{ row }">
                <span class="rt-orders num" :class="{ 'is-short': row.ordersShort }" title="已达标需单量与时长同时达标；预估仅按时长">
                  {{ row.orders == null ? '—' : row.orders }}<em> / {{ row.orderTarget ? row.orderTarget : '免考核' }}</em>
                </span>
              </template>
            </el-table-column>
            <el-table-column label="有效在线时长" min-width="280" align="center">
              <template #default="{ row }">
                <div class="rt-dur">
                  <span class="rt-prog-txt num" :class="{ 'is-short': !!gapText(row) }" :title="gapText(row)">
                    {{ row.doneSec == null ? '—' : fmtH(row.doneSec) }}<em> / {{ row.reqSec ? fmtH(row.reqSec) : '免考核' }}</em>
                  </span>
                  <span class="rt-dur-track" aria-hidden="true">
                    <i class="rt-dur-done" :style="{ width: barWidth(row.donePct) }" />
                    <i v-if="row.canProject && row.potentialPct > row.donePct" class="rt-dur-pot"
                       :style="{ left: barWidth(row.donePct), width: barWidth(row.potentialPct - row.donePct) }" />
                  </span>
                </div>
              </template>
            </el-table-column>
            <el-table-column label="达成状态" min-width="130" align="center">
              <template #default="{ row }">
                <span class="rt-status" :class="row.status.tone">{{ row.status.text }}</span>
              </template>
            </el-table-column>
          </el-table>
        </div>

        <!-- 窄屏卡片式明细：与表格同源 pagedRiders，字段一一对应 -->
        <div class="rt-m-cards">
          <div v-for="row in pagedRiders" :key="row.rider_id + '_' + row.team_id" class="rt-m-card">
            <div class="rt-m-card-hd">
              <span class="rt-m-name">{{ row.rider_name || '—' }}</span>
              <el-tag size="small" :type="row.scheduled ? 'primary' : 'info'">{{ row.scheduled ? '排班' : '未排班' }}</el-tag>
              <span class="rt-status" :class="row.status.tone">{{ row.status.text }}</span>
            </div>
            <div class="rt-m-card-meta">{{ row.team_name }} · {{ workStatusText(row) }} · 配送中 {{ row.deliveryOrder }} · {{ row.rider_id }}</div>
            <div class="rt-m-card-metrics">
              <span>完成单量 <b class="rt-orders num" :class="{ 'is-short': row.ordersShort }">{{ row.orders == null ? '—' : row.orders }}<em> / {{ row.orderTarget ? row.orderTarget : '免考核' }}</em></b></span>
              <span>有效在线时长 <b class="rt-prog-txt num" :class="{ 'is-short': !!gapText(row) }" :title="gapText(row)">{{ row.doneSec == null ? '—' : fmtH(row.doneSec) }}<em> / {{ row.reqSec ? fmtH(row.reqSec) : '免考核' }}</em></b></span>
              <span class="rt-dur-track" aria-hidden="true">
                <i class="rt-dur-done" :style="{ width: barWidth(row.donePct) }" />
                <i v-if="row.canProject && row.potentialPct > row.donePct" class="rt-dur-pot"
                   :style="{ left: barWidth(row.donePct), width: barWidth(row.potentialPct - row.donePct) }" />
              </span>
            </div>
          </div>
          <div v-if="!pagedRiders.length" class="rt-empty">该筛选条件下暂无骑手</div>
        </div>

        <div class="rt-pager">
          <el-pagination
            v-model:current-page="page" v-model:page-size="pageSize"
            :page-sizes="[25, 50, 100]" :total="filteredRiders.length"
            layout="total, sizes, prev, pager, next" background size="small"
            @size-change="page = 1"
          />
        </div>
      </section>
    </div>

    <div v-else class="rt-empty-board">
      <div v-if="dataError" class="rt-empty-err" role="alert">
        <p>数据加载失败：{{ dataError }}</p>
        <el-button type="primary" size="small" @click="store.refresh()">重试</el-button>
      </div>
      <el-empty v-else :description="emptyDescription" />
    </div>
  </div>
</template>

<script setup>
import { computed, onBeforeUnmount, onMounted, ref, watch } from 'vue';
import { storeToRefs } from 'pinia';
import { useAttendPeriodStore } from './store.js';
import {
  fmtDurSec as fmtH, workStatusInfo as sharedWorkStatusInfo,
  timing as sharedTiming, remainText as sharedRemainText,
  buildRealtimeModel, buildRiderDetailRows, applyOnlineRateMock,
} from '@shared/attend-period/derive.js';

const store = useAttendPeriodStore();
const {
  riderRowsFiltered: riderRows, stationRowsFiltered: stationRows, riderPeriods: periods, date, needRefresh,
  keyword, statusFilter, schedFilter, wsFilter, delivFilter,
  page, pageSize, orderSort, loading, dataError,
  mockOnlineRate: mockRate,
} = storeToRefs(store);

/* 左侧视图：实时在线 / 预估达成 二选一展示 */
const leftView = ref('online');
/* 站点下钻：仅收窄右侧骑手明细，不影响左站点排行与其他 tab 的共享站点筛选 */
const drillTeamId = ref('');
/* 窄屏筛选折叠：默认只外露搜索与达标状态，其余经「更多筛选」展开 */
const moreFilters = ref(false);
const leftViewOptions = [
  { label: '实时在线', value: 'online' },
  { label: '预估达成', value: 'achievement' },
];

/* 北京时间时钟：每 30 秒跳一次，让进行中时段的剩余时长持续更新 */
const nowTick = ref(Date.now());
let timer = null;
onMounted(() => { timer = setInterval(() => { nowTick.value = Date.now(); }, 30000); });
onBeforeUnmount(() => { if (timer) clearInterval(timer); });

const emptyDescription = computed(() => needRefresh.value
  ? '当前暂无缓存数据，后台定时同步后点「刷新」即可更新'
  : '暂无可展示的时段达成数据');

/* 口径实现统一在 @shared/attend-period/derive.js，这里只保留组件层适配。 */
function workStatusInfo(row) { return sharedWorkStatusInfo(row.workStatus); }
/* 未映射状态的展示文案与筛选选项统一为「未映射」 */
function workStatusText(row) {
  const text = workStatusInfo(row).text;
  return text === '-' ? '未映射' : text;
}
function remainText(p) { return sharedRemainText(p.remain); }
function gapText(r) {
  if (r.reqSec <= 0 || r.doneSec == null) return '';
  const gap = Math.ceil(r.reqSec - r.doneSec);
  if (gap <= 0) return '';
  const s = selected.value;
  return s ? `距时长达标还差 ${fmtH(gap)} · 本时段剩余 ${remainText(s)}` : `距时长达标还差 ${fmtH(gap)}`;
}
/* 所有派生指标统一走共享实现，移动端复用同一函数。
   模拟在线率只覆盖本页骑手行，选中时段仍取真实数据，避免循环依赖。 */
const rawModel = computed(() => buildRealtimeModel({
  stationRows: stationRows.value,
  riderRows: riderRows.value,
  periods: periods.value,
  date: date.value,
  nowMs: nowTick.value,
}));
const selected = computed(() => rawModel.value.selected);
const mockOpen = ref(false);
const mockInput = ref(0);
const mockedRiderRows = computed(() => {
  if (mockRate.value == null || !selected.value) return riderRows.value;
  return applyOnlineRateMock(riderRows.value, selected.value, mockRate.value, {
    nowMs: nowTick.value, date: date.value,
  });
});
const model = computed(() => {
  if (mockRate.value == null || !selected.value) return rawModel.value;
  return buildRealtimeModel({
    stationRows: stationRows.value,
    riderRows: mockedRiderRows.value,
    periods: periods.value,
    date: date.value,
    nowMs: nowTick.value,
  });
});
function onMockShow() {
  leftView.value = 'online';
  mockInput.value = Math.round(onlineStats.value?.rate ?? 0);
}
function applyMock() {
  const v = Number(mockInput.value);
  mockRate.value = Number.isFinite(v) ? Math.max(0, Math.min(100, Math.round(v))) : 0;
}
function clearMock() {
  mockRate.value = null;
  mockOpen.value = false;
}

const overview = computed(() => model.value.overview);
const stationCards = computed(() => model.value.stationCards);
const stationOnlineCards = computed(() => model.value.stationOnlineCards);
const onlineStats = computed(() => model.value.onlineStats);
function barWidth(rate) { return Math.max(0, Math.min(100, Number(rate) || 0)) + '%'; }
function fmtRate(rate) { return rate == null ? '—' : rate + '%'; }
/* 与站点在线率一致的低率着色口径：<60% 危险、<80% 警告；仅着色文字与进度条，不给整行加底色 */
function rateTone(rate) {
  if (rate == null) return '';
  return rate < 60 ? 'is-bad' : rate < 80 ? 'is-warn' : '';
}
/* 预估达成站点按排班达成率低率优先；shared 模型保持原排序，不影响移动端 */
const sortedStationCards = computed(() => stationCards.value.slice()
  .sort((a, b) => (a.schedRateShown ?? Infinity) - (b.schedRateShown ?? Infinity)));
const drillTeamName = computed(() => {
  const id = String(drillTeamId.value);
  if (!id) return '';
  const cards = leftView.value === 'online' ? stationOnlineCards.value : sortedStationCards.value;
  return cards.find((s) => String(s.team_id) === id)?.team_name || '';
});
const hasActiveFilters = computed(() => !!(
  keyword.value || statusFilter.value || schedFilter.value
  || wsFilter.value?.length || delivFilter.value?.length || drillTeamId.value
));
function resetFilters() {
  keyword.value = '';
  statusFilter.value = '';
  schedFilter.value = '';
  wsFilter.value = [];
  delivFilter.value = [];
  drillTeamId.value = '';
  page.value = 1;
}

/* 骑手明细行：按选中时段展开，附时长进度（实线=已达成，虚线=剩余可争取）。
   筛选态放在 Pinia store，切 tab 后仍保留。 */
/* 筛选项取自当前骑手明细实际出现的在线状态，按固定优先级排序 */
const WS_ORDER = ['上班', '小休', '申请小休', '下班', '申请下班', '未映射'];
const wsOptions = computed(() => {
  const keys = new Set();
  for (const r of allRiderRows.value) {
    keys.add(workStatusText(r));
  }
  return WS_ORDER.filter(k => keys.has(k)).concat([...keys].filter(k => !WS_ORDER.includes(k)).sort());
});
/* 完成单量排序：'' 默认按达成状态 | 'asc' 升序 | 'desc' 降序（由 el-table sort-change 驱动，对全量数据排序） */
function onOrderSortChange({ prop, order }) {
  orderSort.value = prop === 'orders' ? (order === 'ascending' ? 'asc' : order === 'descending' ? 'desc' : '') : '';
  page.value = 1;
}
/* 窄屏卡片视图复用同一排序态 */
function onMobileSortChange(e) {
  orderSort.value = e.target.value;
  page.value = 1;
}

const allRiderRows = computed(() => {
  const s = selected.value;
  if (!s) return [];
  const info = sharedTiming(s, { nowMs: nowTick.value, date: date.value });
  return buildRiderDetailRows(mockedRiderRows.value, s, info, orderSort.value);
});

/* 配送中单量筛选：选项去重自当前时段骑手明细的「配送中单量」列，数值升序。
   「全选」是下拉里的普通选项：未全选时点它全选，已全选时点它清空（反选），占位值不参与过滤。 */
const SELECT_ALL = '__ALL__';
const delivOptions = computed(() =>
  [...new Set((allRiderRows.value || []).map(r => r.deliveryOrder))].sort((a, b) => a - b)
);
function onDelivChange(sel) {
  const arr = Array.isArray(sel) ? sel : [];
  if (!arr.includes(SELECT_ALL)) {
    delivFilter.value = arr.filter(v => v !== SELECT_ALL);
    return;
  }
  const real = arr.filter(v => v !== SELECT_ALL);
  const isAll = delivOptions.value.length > 0 && delivOptions.value.every(v => real.includes(v));
  delivFilter.value = isAll ? [] : delivOptions.value.slice();
}

function toggleDrill(teamId) {
  drillTeamId.value = String(drillTeamId.value) === String(teamId) ? '' : String(teamId);
}

const filteredRiders = computed(() => {
  const kw = keyword.value.trim().toLowerCase();
  const toneOf = { achieved: 'done', projected: 'project', bad: 'bad' };
  const wsOptions = wsFilter.value || [];
  const delivSel = delivFilter.value || [];
  return allRiderRows.value.filter(r => {
    if (drillTeamId.value !== '' && String(r.team_id) !== String(drillTeamId.value)) return false;
    if (statusFilter.value && r.status.tone !== toneOf[statusFilter.value]) {
      return false;
    }
    if (schedFilter.value && (r.scheduled ? 'yes' : 'no') !== schedFilter.value) {
      return false;
    }
    if (wsOptions.length && !wsOptions.includes(workStatusText(r))) return false;
    if (delivSel.length && !delivSel.includes(r.deliveryOrder)) return false;
    if (!kw) return true;
    return [r.rider_name, r.rider_id]
      .some(v => String(v || '').toLowerCase().includes(kw));
  });
});
const pagedRiders = computed(() => {
  const start = (page.value - 1) * pageSize.value;
  return filteredRiders.value.slice(start, start + pageSize.value);
});
watch([keyword, statusFilter, schedFilter, wsFilter, delivFilter, drillTeamId], () => { page.value = 1; });
</script>

<style scoped>
.rt { height: 100%; min-height: 0; display: flex; flex-direction: column; gap: var(--sp-12); overflow: hidden; }

/* ── 时段上下文条 ── */
.rt-ctx { flex: none; display: flex; align-items: center; justify-content: space-between; gap: var(--sp-12); flex-wrap: wrap; padding: var(--sp-10) var(--sp-16); border: var(--bw) solid color-mix(in srgb, var(--c-brand) 14%, var(--el-border-color-lighter)); border-radius: 12px; background: linear-gradient(100deg, var(--c-brand-soft), var(--el-bg-color) 62%); box-shadow: 0 1px 2px rgba(16, 24, 40, .04); }
.rt-ctx-left { display: flex; align-items: center; gap: var(--sp-10); flex-wrap: wrap; min-width: 0; }
.rt-ctx-period { font-size: var(--el-font-size-medium); font-weight: var(--fw-semibold); color: var(--el-text-color-primary); }
.rt-ctx-time { font-size: var(--el-font-size-extra-small); color: var(--el-text-color-secondary); font-variant-numeric: tabular-nums; }
.rt-seg { flex: none; }
.rt-ctx-right { display: flex; align-items: center; gap: var(--sp-10); flex: none; }
.rt-live-dot { width: 8px; height: 8px; border-radius: 50%; flex: none; background: var(--el-text-color-placeholder); }
.rt-live-dot.is-running { background: var(--el-color-success); box-shadow: 0 0 0 3px var(--el-color-success-light-9); animation: rt-pulse 2s ease-in-out infinite; }
@keyframes rt-pulse { 50% { box-shadow: 0 0 0 6px color-mix(in srgb, var(--el-color-success) 12%, transparent); } }
@media (prefers-reduced-motion: reduce) { .rt-live-dot.is-running { animation: none; } }
.rt-remain { flex: none; padding: 2px var(--sp-10); border-radius: var(--r-pill); background: var(--c-brand); color: #fff; font-size: 11px; font-weight: var(--fw-semibold); font-variant-numeric: tabular-nums; line-height: 1.4; }

/* ── 主体两栏 ── */
.rt-body { flex: 1; min-height: 0; display: grid; grid-template-columns: minmax(320px, 372px) minmax(0, 1fr); gap: var(--sp-12); }
.rt-left { min-height: 0; display: flex; flex-direction: column; gap: var(--sp-12); }
.rt-panel { min-height: 0; display: flex; flex-direction: column; border: var(--bw) solid var(--el-border-color-lighter); border-radius: var(--r-modal); background: var(--el-bg-color); box-shadow: 0 1px 2px rgba(16, 24, 40, .04); overflow: hidden; }
.rt-panel-hd { flex: none; display: flex; align-items: center; justify-content: space-between; gap: var(--sp-12); padding: var(--sp-12) var(--sp-16); border-bottom: var(--bw) solid var(--el-border-color-lighter); }
.rt-panel-hd-sm { padding: var(--sp-10) var(--sp-16); }
.rt-panel-title { margin: 0; font-size: var(--el-font-size-medium); font-weight: var(--fw-semibold); color: var(--el-text-color-primary); line-height: 1.35; }
.rt-panel-note { font-size: 11px; color: var(--el-text-color-placeholder); white-space: nowrap; }
.rt-mock-btn { flex: none; padding: 2px var(--sp-8); border: var(--bw) solid var(--el-border-color); border-radius: var(--r-pill); background: var(--el-bg-color); color: var(--el-text-color-regular); font-size: 11px; cursor: pointer; }
.rt-mock-btn:hover { border-color: var(--c-brand); color: var(--c-brand); }
.rt-mock-btn.is-active { border-color: var(--c-brand); background: var(--c-brand-soft); color: var(--c-brand-dark); font-weight: var(--fw-medium); }
.rt-mock-tag { margin-left: var(--sp-6); padding: 1px var(--sp-6); border-radius: var(--r-pill); background: var(--c-brand-soft); color: var(--c-brand-dark); font-size: 10px; font-style: normal; font-weight: var(--fw-semibold); vertical-align: 1px; }

/* ── 概览卡：主指标 + 进度条 + KV ── */
.rt-overview { flex: none; }
.rt-hero { margin: var(--sp-12) var(--sp-16) 0; padding: var(--sp-12) var(--sp-14); border-radius: 12px; background: linear-gradient(120deg, var(--c-brand-soft), var(--el-fill-color-lighter) 78%); }
.rt-hero-top { display: flex; align-items: baseline; justify-content: space-between; gap: var(--sp-8); }
.rt-hero-label { font-size: var(--el-font-size-extra-small); font-weight: var(--fw-medium); color: var(--el-text-color-regular); }
.rt-hero-val { font-size: 30px; font-weight: var(--fw-bold); color: var(--c-brand); line-height: 1.1; font-variant-numeric: tabular-nums; }
.rt-hero-val small { font-size: 15px; font-weight: var(--fw-semibold); margin-left: var(--sp-2); }
.rt-hero.is-warn .rt-hero-val { color: var(--el-color-warning); }
.rt-hero.is-bad .rt-hero-val { color: var(--el-color-danger); }
/* 预估达成双率：主率品牌橙 / 目标率中性灰，各自带阈值刻度 */
.rt-dual { display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); gap: var(--sp-12); }
.rt-rate-col { min-width: 0; }
.rt-rate-col .rt-hero-top { flex-direction: column; align-items: flex-start; gap: var(--sp-2); }
.rt-rate-col .rt-hero-label { font-size: 11px; white-space: nowrap; }
.rt-dual-val { font-size: 24px; font-weight: var(--fw-bold); color: var(--c-brand); line-height: 1.15; font-variant-numeric: tabular-nums; white-space: nowrap; }
.rt-rate-col.is-warn .rt-dual-val { color: var(--el-color-warning); }
.rt-rate-col.is-bad .rt-dual-val { color: var(--el-color-danger); }
.rt-bar { position: relative; border-radius: var(--r-pill); background: var(--el-fill-color); overflow: hidden; }
.rt-bar-lg { height: 8px; margin-top: var(--sp-10); }
.rt-bar-lg > i { display: block; height: 100%; border-radius: var(--r-pill); background: var(--c-brand); transition: width var(--dur-slow); }
.rt-bar-lg > i.is-warn { background: var(--el-color-warning); }
.rt-bar-lg > i.is-bad { background: var(--el-color-danger); }
.rt-bar-lg > i.is-neutral { background: var(--el-text-color-secondary); }
.rt-bar-mark { position: absolute; top: 0; bottom: 0; width: 1px; background: rgba(16, 24, 40, .18); z-index: 2; }
.rt-bar-mark.is-warn { left: 80%; }
.rt-bar-mark.is-bad { left: 60%; }
.rt-kpi-row { display: grid; grid-template-columns: repeat(3, minmax(0, 1fr)); gap: var(--sp-8); margin-top: var(--sp-12); }
.rt-kpi { display: flex; flex-direction: column; gap: var(--sp-2); min-width: 0; }
.rt-kpi span { font-size: 11px; color: var(--el-text-color-secondary); line-height: 1.3; }
.rt-kpi b { font-size: var(--el-font-size-large); font-weight: var(--fw-semibold); color: var(--el-text-color-primary); font-variant-numeric: tabular-nums; line-height: 1.2; }
.rt-kpi.is-brand b { color: var(--c-brand); }
.rt-kpi.is-bad b { color: var(--el-color-danger); }
.rt-composition { margin: var(--sp-10) var(--sp-16) var(--sp-12); padding: var(--sp-8) var(--sp-10); border-radius: 8px; background: var(--el-fill-color-lighter); font-size: 11px; color: var(--el-text-color-secondary); line-height: var(--lh-normal); }
.rt-inline-tag { display: inline-block; margin-left: var(--sp-6); padding: 1px var(--sp-8); border-radius: var(--r-pill); color: var(--el-color-danger); background: var(--el-color-danger-light-9); font-weight: var(--fw-medium); }
.rt-mock-pop-row { display: flex; align-items: center; gap: var(--sp-8); }
.rt-mock-label { font-size: 11px; font-weight: var(--fw-medium); color: var(--el-text-color-regular); white-space: nowrap; }
.rt-mock-input { width: 96px; }
.rt-mock-pct { font-size: 11px; color: var(--el-text-color-secondary); margin-left: calc(-1 * var(--sp-4)); }
.rt-mock-pop-actions { display: flex; gap: var(--sp-8); margin-top: var(--sp-10); }
.rt-mock-tip { margin: var(--sp-8) 0 0; font-size: 11px; color: var(--el-text-color-secondary); line-height: 1.4; }

/* ── 三态分解 ── */
.rt-breakdown { display: grid; grid-template-columns: repeat(3, minmax(0, 1fr)); gap: var(--sp-8); margin: var(--sp-10) var(--sp-16) var(--sp-12); }
.rt-brk { display: flex; flex-direction: column; align-items: flex-start; gap: var(--sp-4); padding: var(--sp-8) var(--sp-10); border-radius: 8px; background: var(--el-fill-color-lighter); font-size: 11px; color: var(--el-text-color-regular); min-width: 0; }
.rt-brk-top { display: flex; align-items: center; gap: var(--sp-6); max-width: 100%; min-width: 0; }
.rt-brk-top span:last-child { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.rt-brk b { font-size: var(--el-font-size-large); color: var(--el-text-color-primary); font-variant-numeric: tabular-nums; line-height: 1.2; }
.rt-brk-dot { width: 8px; height: 8px; border-radius: 50%; flex: none; }
.rt-brk.is-done .rt-brk-dot { background: var(--c-brand); }
.rt-brk.is-project .rt-brk-dot { background: var(--c-brand-soft); border: var(--bw) dashed var(--c-brand); }
.rt-brk.is-bad .rt-brk-dot { background: var(--el-color-danger); }

/* ── 站点排行：低率优先，进度条带 80% / 60% 阈值刻度 ── */
.rt-stations { flex: 1; min-height: 0; }
.rt-station-list { flex: 1; min-height: 0; overflow-y: auto; padding: var(--sp-10) var(--sp-12) var(--sp-12); display: flex; flex-direction: column; gap: var(--sp-6); }
.rt-station-row { flex: none; padding: var(--sp-10) var(--sp-12); border: var(--bw) solid var(--el-border-color-lighter); border-radius: 10px; background: var(--el-bg-color); transition: border-color var(--dur-base), box-shadow var(--dur-base), background var(--dur-base); cursor: pointer; }
.rt-station-row:hover { border-color: var(--c-brand-soft); box-shadow: 0 1px 4px rgba(16, 24, 40, .05); }
.rt-station-row:focus-visible { outline: none; border-color: var(--c-brand); box-shadow: var(--ring-brand); }
.rt-station-row.is-drill { border-color: var(--c-brand); background: var(--c-brand-soft); }
.rt-station-top { display: flex; align-items: baseline; justify-content: space-between; gap: var(--sp-8); }
.rt-station-name { font-size: var(--el-font-size-extra-small); font-weight: var(--fw-medium); color: var(--el-text-color-primary); overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.rt-station-rate { font-size: var(--el-font-size-medium); font-weight: var(--fw-bold); color: var(--c-brand); font-variant-numeric: tabular-nums; white-space: nowrap; }
.rt-station-rate.is-warn { color: var(--el-color-warning); }
.rt-station-rate.is-bad { color: var(--el-color-danger); }
.rt-station-bar { position: relative; height: 6px; border-radius: var(--r-pill); background: var(--c-brand-soft); overflow: hidden; margin-top: var(--sp-8); }
.rt-station-bar i { position: relative; z-index: 1; display: block; height: 100%; border-radius: var(--r-pill); background: var(--c-brand); transition: width var(--dur-slow); }
.rt-station-bar i.is-warn { background: var(--el-color-warning); }
.rt-station-bar i.is-bad { background: var(--el-color-danger); }
/* 站点目标达成率：细中性条与主率区分，低率仍只着色文字与进度条 */
.rt-station-target { display: flex; align-items: center; gap: var(--sp-8); margin-top: var(--sp-6); font-size: 11px; color: var(--el-text-color-secondary); line-height: 1.4; }
.rt-station-bar.is-sub { flex: 1; min-width: 0; height: 4px; margin-top: 0; background: var(--el-fill-color); }
.rt-station-bar.is-sub i { background: var(--el-text-color-secondary); }
.rt-station-target b { flex: none; min-width: 46px; text-align: right; font-weight: var(--fw-semibold); color: var(--el-text-color-regular); }
.rt-station-target b.is-warn { color: var(--el-color-warning); }
.rt-station-target b.is-bad { color: var(--el-color-danger); }
.rt-station-foot { font-size: 11px; color: var(--el-text-color-secondary); margin-top: var(--sp-6); font-variant-numeric: tabular-nums; line-height: 1.5; }

/* ── 骑手明细表 ── */
.rt-riders-hd { align-items: center; flex-wrap: wrap; }
.rt-riders-title { display: flex; align-items: center; gap: var(--sp-10); flex-wrap: wrap; min-width: 0; }
.rt-drill-chip { display: inline-flex; align-items: center; gap: var(--sp-6); padding: 2px var(--sp-8); border: var(--bw) solid var(--c-brand); border-radius: var(--r-pill); background: var(--c-brand-soft); color: var(--c-brand-dark); font-size: 11px; font-weight: var(--fw-medium); cursor: pointer; }
.rt-drill-chip:hover { background: color-mix(in srgb, var(--c-brand) 16%, var(--el-bg-color)); }
.rt-drill-chip i { font-style: normal; font-size: 13px; line-height: 1; }
.rt-tools { display: flex; align-items: center; gap: var(--sp-8); flex-wrap: wrap; justify-content: flex-end; }
.rt-search { width: 168px; }
.rt-ws-sel { width: 126px; }
.rt-deliv-sel { width: 126px; }
.rt-sched-sel { width: 96px; }
.rt-status-sel { width: 108px; }
.rt-reset { flex: none; padding: 0 var(--sp-4); border: none; background: none; color: var(--el-color-primary); font-size: var(--el-font-size-extra-small); cursor: pointer; }
.rt-reset:hover { opacity: .8; }
.rt-m-sort, .rt-m-more { display: none; }
.rt-table { flex: 1; min-height: 0; display: flex; flex-direction: column; }
/* 表头按 Element Plus 默认收敛：白色浅底 + 常规文字；hover 保持默认浅灰 */
.rt-el-table {
  --el-table-header-bg-color: var(--el-fill-color-blank);
  --el-table-header-text-color: var(--el-text-color-regular);
  --el-table-row-hover-bg-color: var(--el-fill-color-light);
  font-size: var(--el-font-size-extra-small);
}
.rt-el-table :deep(.el-table__cell) { padding: 3px 0; }
.rt-el-table :deep(.rt-col-nowrap .cell) { white-space: nowrap; overflow: visible; text-overflow: clip; }
.rt-el-table :deep(.cell) { padding-left: var(--sp-12); padding-right: var(--sp-12); }
.rt-el-table :deep(.el-table__header th.el-table__cell) { text-align: center; }
/* 排序图标默认透明但保留占位，避免点击排序时列宽抖动；仅激活态显示箭头 */
.rt-el-table :deep(.caret-wrapper) { visibility: hidden; }
.rt-el-table :deep(.ascending .caret-wrapper),
.rt-el-table :deep(.descending .caret-wrapper) { visibility: visible; }
.rt-rider { display: flex; flex-direction: column; line-height: 1.35; min-width: 0; }
.rt-rider-top { display: flex; align-items: center; gap: var(--sp-6); min-width: 0; }
.rt-rider b { color: var(--el-text-color-primary); font-size: var(--el-font-size-small); font-weight: var(--fw-regular); overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
/* 配送中单量 */
.rt-deliv { color: var(--c-brand); font-weight: var(--fw-semibold); font-variant-numeric: tabular-nums; }
.rt-orders { font-variant-numeric: tabular-nums; color: var(--el-text-color-primary); white-space: nowrap; }
/* 要求值（单量 / 时长）统一置灰弱化，与已达成实绩区分 */
.rt-orders em, .rt-prog-txt em { font-style: normal; color: var(--el-text-color-placeholder); }
.rt-prog-txt { color: var(--el-text-color-regular); font-variant-numeric: tabular-nums; }
/* 单量 / 时长未达成 → 完成值统一语义红；要求值 em 有自己的灰色规则，不受父级影响 */
.rt-orders.is-short, .rt-prog-txt.is-short { color: var(--el-color-danger); }
/* 有效在线时长进度：实线=已达成，虚线=剩余可争取（复用 derive 的 donePct / potentialPct） */
.rt-dur { display: flex; flex-direction: column; align-items: center; gap: var(--sp-4); min-width: 0; }
.rt-dur-track { position: relative; display: block; width: 100%; max-width: 220px; height: 4px; border-radius: var(--r-pill); background: var(--el-fill-color); overflow: hidden; }
.rt-dur-done { position: absolute; left: 0; top: 0; bottom: 0; border-radius: var(--r-pill); background: var(--c-brand); }
.rt-dur-pot { position: absolute; top: 0; bottom: 0; border-top: var(--bw) dashed var(--c-brand); border-bottom: var(--bw) dashed var(--c-brand); background: var(--c-brand-soft); }
.rt-status { justify-self: start; padding: 3px var(--sp-10); border-radius: var(--r-pill); font-size: 11px; font-weight: var(--fw-semibold); white-space: nowrap; }
.rt-status.is-done { color: #fff; background: var(--c-brand); }
.rt-status.is-project { color: var(--c-brand-dark); background: var(--c-brand-soft); border: var(--bw) dashed var(--c-brand); }
.rt-status.is-bad { color: var(--el-color-danger); background: var(--el-color-danger-light-9); }
.rt-status.is-mute { color: var(--el-text-color-secondary); background: var(--el-fill-color-light); }
/* 窄屏卡片式明细 */
.rt-m-cards { display: none; flex: 1; min-height: 0; overflow-y: auto; padding: var(--sp-12) var(--sp-16); flex-direction: column; gap: var(--sp-8); }
.rt-m-card { flex: none; padding: var(--sp-12); border: var(--bw) solid var(--el-border-color-lighter); border-radius: 12px; background: var(--el-bg-color); }
.rt-m-card-hd { display: flex; align-items: center; gap: var(--sp-8); flex-wrap: wrap; }
.rt-m-name { font-size: var(--el-font-size-small); font-weight: var(--fw-semibold); color: var(--el-text-color-primary); }
.rt-m-card-hd .rt-status { margin-left: auto; }
.rt-m-card-meta { font-size: 11px; color: var(--el-text-color-secondary); margin-top: var(--sp-6); font-variant-numeric: tabular-nums; line-height: 1.5; }
.rt-m-card-metrics { display: flex; flex-direction: column; gap: var(--sp-4); margin-top: var(--sp-8); font-size: var(--el-font-size-extra-small); color: var(--el-text-color-secondary); font-variant-numeric: tabular-nums; }
.rt-m-card-metrics b { font-weight: var(--fw-medium); margin-left: var(--sp-6); }
.rt-m-card-metrics .rt-dur-track { max-width: none; margin-top: var(--sp-4); }
.rt-pager { flex: none; display: flex; justify-content: flex-end; padding: var(--sp-8) var(--sp-16); border-top: var(--bw) solid var(--el-border-color-lighter); }
.rt-empty, .rt-empty-board { padding: var(--sp-40) 0; text-align: center; color: var(--el-text-color-secondary); font-size: var(--el-font-size-extra-small); }
.rt-empty-board { flex: 1; display: grid; place-items: center; padding: var(--sp-24); border: var(--bw) dashed var(--el-border-color-lighter); border-radius: var(--r-modal); background: var(--el-bg-color); }
.rt-empty-err { display: flex; flex-direction: column; align-items: center; gap: var(--sp-12); color: var(--el-color-danger); }
.rt-empty-err p { margin: 0; }

/* ── 骨架屏（尺寸与两栏一致，避免加载抖动） ── */
.rt-sk-panel { padding: var(--sp-16); gap: var(--sp-16); }
.rt-sk-hd { display: flex; align-items: center; justify-content: space-between; gap: var(--sp-12); }
.rt-sk-tools { display: flex; gap: var(--sp-8); }
.rt-sk-hero { display: flex; flex-direction: column; gap: var(--sp-12); }
.rt-sk-list { flex: 1; display: flex; flex-direction: column; gap: var(--sp-14); min-height: 160px; }
.rt-sk-line, .rt-sk-pill, .rt-sk-bar { display: block; border-radius: var(--r-pill); background: linear-gradient(90deg, var(--el-fill-color-light) 25%, var(--el-fill-color-lighter) 50%, var(--el-fill-color-light) 75%); background-size: 200% 100%; animation: rt-shimmer 1.4s ease-in-out infinite; }
.rt-sk-line { height: 12px; }
.rt-sk-pill { width: 72px; height: 24px; }
.rt-sk-bar { width: 100%; height: 8px; }
.rt-sk-line.w-30 { width: 30%; height: 18px; }
.rt-sk-line.w-40 { width: 40%; height: 18px; }
.rt-sk-line.w-50 { width: 50%; }
.rt-sk-line.w-60 { width: 60%; }
.rt-sk-line.w-80 { width: 80%; }
.rt-sk-line.w-85 { width: 85%; }
.rt-sk-line.w-90 { width: 90%; }
.rt-sk-line.w-95 { width: 95%; }
.rt-sk-line.w-98 { width: 98%; }
.rt-sk-line.w-100 { width: 100%; }
@keyframes rt-shimmer { 0% { background-position: 200% 0; } 100% { background-position: -200% 0; } }
@media (prefers-reduced-motion: reduce) { .rt-sk-line, .rt-sk-pill, .rt-sk-bar { animation: none; } }

/* ── 响应式（断点沿用 tokens.css 登记表：1080 / 760 / 680） ── */
@media (max-width: 1080px) {
  .rt { overflow-y: auto; }
  /* 窄于 1080 时概览与站点并排占一行（均有明确高度，不再因 auto 行高塌陷），明细占下一行 */
  .rt-body { display: flex; flex-direction: column; flex: none; }
  .rt-left { display: grid; grid-template-columns: minmax(260px, 320px) minmax(0, 1fr); gap: var(--sp-12); height: 288px; flex: none; }
  .rt-overview, .rt-stations { height: 100%; min-height: 0; }
  .rt-station-list { max-height: 100%; }
  .rt-riders { min-height: 400px; flex: 1 0 400px; }
}
@media (max-width: 760px) {
  .rt-left { display: flex; flex-direction: column; height: auto; }
  .rt-overview { flex: none; }
  .rt-stations { height: 280px; flex: none; }
}
@media (max-width: 680px) {
  .rt { padding-bottom: env(safe-area-inset-bottom); }
  .rt-ctx { padding: var(--sp-10) var(--sp-12); }
  .rt-panel-hd { flex-wrap: wrap; }
  .rt-hero { margin: var(--sp-12) var(--sp-12) 0; }
  .rt-hero-val { font-size: 26px; }
  .rt-dual { gap: var(--sp-8); }
  .rt-dual-val { font-size: 22px; }
  .rt-kpi-row { gap: var(--sp-6); }
  .rt-composition, .rt-breakdown { margin-left: var(--sp-12); margin-right: var(--sp-12); }
  .rt-breakdown { gap: var(--sp-6); }
  .rt-brk { padding: var(--sp-6); }
  .rt-tools { width: 100%; justify-content: flex-start; }
  .rt-search, .rt-sched-sel, .rt-ws-sel, .rt-deliv-sel, .rt-status-sel { flex: 1 1 calc(50% - var(--sp-8)); width: auto; min-width: 0; }
  .rt-m-more { display: inline-flex; align-items: center; justify-content: center; flex: 1 1 calc(50% - var(--sp-8)); min-width: 0; min-height: 32px; padding: 0 var(--sp-8); border: var(--bw) solid var(--el-border-color); border-radius: var(--el-border-radius-base); background: var(--el-bg-color); color: var(--el-text-color-regular); font-size: var(--el-font-size-extra-small); cursor: pointer; }
  .rt-tools:not(.is-more-open) .rt-m-extra { display: none; }
  .rt-m-sort { display: inline-block; flex: 1 1 calc(50% - var(--sp-8)); min-width: 0; min-height: 32px; padding: 0 var(--sp-8); border: var(--bw) solid var(--el-border-color); border-radius: var(--el-border-radius-base); background: var(--el-bg-color); color: var(--el-text-color-regular); font-size: var(--el-font-size-extra-small); }
  .rt-table { display: none; }
  .rt-m-cards { display: flex; }
  .rt-pager { justify-content: center; }
}
</style>
