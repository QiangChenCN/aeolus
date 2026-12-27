<template>
  <div class="sq" v-loading="loading && !loaded">
    <!-- L0 巡检上下文条 -->
    <header class="sq-ctx">
      <div class="sq-ctx-left">
        <div class="sq-title-row">
          <h1 class="sq-title">服务质量</h1>
          <span class="sq-chip sq-chip-brand num">{{ todayYmd() }}</span>
          <span class="sq-chip">{{ dateTypeText }}</span>
        </div>
        <div class="sq-ctx-sub">
          <span class="sq-live" :class="{ 'is-busy': loading }">
            <i class="sq-live-dot" aria-hidden="true"></i>
            <span>更新时间 {{ updatedTime }}</span>
          </span>
          <span class="num">{{ nextAutoText }}</span>
        </div>
      </div>
      <div class="sq-ctx-tools">
        <el-select v-model="teamSel" size="small" filterable class="sq-site-sel" placeholder="全部站点" @change="() => load(false, false, false)">
          <el-option label="全部站点" value="__all__" />
          <el-option v-for="t in teamOptions" :key="t.id" :label="t.name" :value="t.id" />
        </el-select>
        <el-popover
          v-if="canAutoRefresh"
          v-model:visible="intervalPopoverVisible"
          placement="bottom"
          trigger="click"
          :width="200"
        >
          <template #reference>
            <el-button size="small" class="sq-ctl" :class="{ 'is-off': !autoRefresh }">
              {{ refreshChipText }}
              <el-icon class="sq-caret" :class="{ 'is-open': intervalPopoverVisible }"><ArrowDown /></el-icon>
            </el-button>
          </template>
          <div class="sq-pop-title">自动刷新</div>
          <el-radio-group size="small" v-model="refreshMode" class="sq-pop-opts">
            <el-radio value="off">关闭自动刷新</el-radio>
            <el-radio value="300">5 分钟</el-radio>
            <el-radio value="600">10 分钟</el-radio>
            <el-radio value="900">15 分钟</el-radio>
          </el-radio-group>
          <el-text type="info" size="small">关闭后仅可手动刷新；SSE 在线时由服务端调度</el-text>
        </el-popover>
        <el-button
          size="small"
          type="primary"
          v-perm="refreshPerm"
          :loading="loading"
          :disabled="!autoRefresh && cooldownRemaining > 0"
          @click="load(false, true, true)"
        >
          <template v-if="autoRefresh">刷新<span class="num">（{{ countdown }}s）</span></template>
          <template v-else-if="cooldownRemaining > 0">刷新<span class="num">（{{ cooldownRemaining }}s）</span></template>
          <template v-else><el-icon><Refresh /></el-icon>刷新</template>
        </el-button>
      </div>
    </header>

    <el-alert v-if="hasError" type="error" :closable="false" show-icon class="sq-alert">
      {{ errorMsg || '考核数据读取失败，请稍后重试' }}
    </el-alert>
    <el-alert v-else-if="needRefresh" type="info" :closable="false" show-icon class="sq-alert">
      {{ noDataNote || '当前站点今日运单明细尚未落盘，请点本看板「刷新」拉取运单明细' }}
    </el-alert>
    <el-alert v-else-if="dataNote" type="warning" :closable="false" show-icon class="sq-alert">{{ dataNote }}</el-alert>
    <el-alert v-else-if="refreshNote" type="error" :closable="false" show-icon class="sq-alert">{{ refreshNote }}</el-alert>

    <div v-if="loading && !loaded" class="sq-skeleton" aria-busy="true">
      <div class="sq-sk-row"><span v-for="i in 4" :key="i" class="sq-sk-card"></span></div>
      <div class="sq-sk-panel"></div>
    </div>

    <template v-else>
      <!-- L1 全站质量总览 -->
      <section class="sq-hero" aria-label="全站质量总览">
        <article class="sq-kpi sq-kpi-main">
          <div class="sq-kpi-head">
            <span class="sq-kpi-label">预估总得分（按单量加权）</span>
            <span class="sq-tone" :class="scoreTone(summary.score)">{{ TONE_TEXT[scoreTone(summary.score)] }}</span>
          </div>
          <div class="sq-kpi-val num">{{ fmtScore(summary.score) }}<small>分</small></div>
          <div class="sq-bar"><i :class="scoreTone(summary.score)" :style="{ width: Math.max(0, Math.min(100, num(summary.score))) + '%' }"></i></div>
          <div class="sq-kpi-foot">
            <span>{{ summary.okCount }} / {{ summary.stationCount }} 个站点达标</span>
            <span>目标线 100 分</span>
          </div>
        </article>
        <article v-for="m in rateCards" :key="m.key" class="sq-kpi">
          <div class="sq-kpi-head">
            <span class="sq-kpi-label">{{ m.label }}</span>
            <span class="sq-tone" :class="ratioTone(summary.metricOk[m.key], summary.stationCount)">
              {{ summary.metricOk[m.key] }}/{{ summary.stationCount }} 达标
            </span>
          </div>
          <div class="sq-kpi-val num">{{ m.value }}<small v-if="m.unit">{{ m.unit }}</small></div>
          <div class="sq-kpi-foot"><span>达标按各站目标线</span><span>{{ m.foot }}</span></div>
        </article>
      </section>

      <!-- 规模与风险条 -->
      <section class="sq-risk-strip" aria-label="规模与风险">
        <div class="sq-rs-item"><span class="sq-rs-label">推配送单量</span><b class="num">{{ fmtInt(summary.pushed) }}<small>单</small></b></div>
        <div class="sq-rs-item"><span class="sq-rs-label">配送完成单</span><b class="num">{{ fmtInt(summary.completed) }}<small>单</small></b></div>
        <div class="sq-rs-item"><span class="sq-rs-label">T8 超时单</span><b class="num" :class="{ 'is-bad': summary.t8 > 0 }">{{ fmtInt(summary.t8) }}<small>单</small></b></div>
        <div class="sq-rs-item"><span class="sq-rs-label">违规单</span><b class="num" :class="{ 'is-bad': summary.violation > 0 }">{{ fmtInt(summary.violation) }}<small>单</small></b></div>
        <div class="sq-rs-breakdown">
          <span v-for="b in breakdown" :key="b.key">
            {{ b.label }}
            <button
              v-if="b.count > 0"
              type="button"
              class="sq-drill num"
              :title="`查看「${b.label}」违规处罚明细`"
              @click="drillSummary(b.metric)"
            >{{ fmtInt(b.count) }} ↗</button>
            <span v-else class="num sq-zero">{{ b.count }}</span>
          </span>
        </div>
      </section>

      <!-- 工具栏：分段控制器在左，仅看异常 + 排序在右（四视图共用） -->
      <div class="sq-toolbar">
        <el-segmented v-model="view" size="small" class="sq-seg" :options="[
          { label: '站点总览', value: 'overview' },
          { label: '得分明细', value: 'score' },
          { label: '达成明细', value: 'rate' },
          { label: '违规明细', value: 'order' },
        ]" />
        <div class="sq-tools">
          <label class="sq-chk"><input type="checkbox" v-model="onlyRisk"> 仅看异常</label>
          <el-select v-model="sortBy" size="small" class="sq-sort" aria-label="排序">
            <el-option label="风险优先（默认）" value="risk" />
            <el-option label="得分升序" value="score" />
            <el-option label="推单量降序" value="pushed" />
            <el-option label="T8 超时降序" value="t8" />
            <el-option label="违规单降序" value="violation" />
          </el-select>
        </div>
      </div>

      <!-- L2 站点总览 -->
      <div v-if="view === 'overview'" class="sq-board">
        <section class="sq-panel" aria-label="站点风险列表">
          <header class="sq-panel-hd">
            <h2 class="sq-panel-title">站点风险列表</h2>
            <span class="sq-chip sq-chip-neutral num">{{ filteredRows.length }} 个站点</span>
          </header>
          <div v-if="filteredRows.length" class="sq-st-list">
            <div
              v-for="r in filteredRows"
              :key="r.team_id"
              class="sq-st-row"
              :class="{ 'is-risk': num(r.t8_timeout) > 0 || violationOf(r) > 0, 'is-sel': selectedRow && String(selectedRow.team_id) === String(r.team_id) }"
              role="button" tabindex="0"
              :aria-selected="selectedRow && String(selectedRow.team_id) === String(r.team_id)"
              @click="selectRow(r)" @keydown.enter.prevent="selectRow(r)" @keydown.space.prevent="selectRow(r)"
            >
              <span class="sq-st-name" :title="r.team_name">{{ r.team_name }}</span>
              <span class="sq-st-score num" :class="scoreTone(r.total_score)">{{ fmtMin(r.total_score) }}</span>
              <span>
                <el-tag v-if="r.weather_level" :type="weatherTagType(r.weather_level)" size="small" effect="light">{{ r.weather_level }}</el-tag>
                <span v-else class="sq-muted">—</span>
              </span>
              <span class="sq-st-meta num">{{ fmtInt(r.pushed_order_volume) }} 单 · T8 <b :class="{ 'is-bad': num(r.t8_timeout) > 0 }">{{ fmtInt(r.t8_timeout) }}</b> · 违规 <b :class="{ 'is-bad': violationOf(r) > 0 }">{{ fmtInt(violationOf(r)) }}</b></span>
              <span class="sq-st-acts">
                <button type="button" class="sq-drill" @click.stop="drillTo(r, 'complaint')">违规明细 ↗</button>
              </span>
            </div>
          </div>
          <div v-else class="sq-empty">当前筛选条件下暂无站点</div>
        </section>

        <aside v-if="selectedRow && !detailDismissed" class="sq-panel sq-detail" aria-label="站点诊断">
          <header class="sq-panel-hd">
            <h2 class="sq-panel-title">站点诊断</h2>
            <button type="button" class="sq-drill" @click="detailDismissed = true">关闭</button>
          </header>
          <div class="sq-dt-body">
            <div class="sq-dt-top">
              <div>
                <div class="sq-dt-name">{{ selectedRow.team_name }}</div>
                <div class="sq-hint">预估得分 · 按该站目标线计算（日型 × 天气分层）</div>
              </div>
              <div class="sq-dt-score num">{{ fmtMin(selectedRow.total_score) }}<small>分</small></div>
            </div>
            <div class="sq-dt-grid">
              <div>
                <h3 class="sq-dt-sec">预估得分构成</h3>
                <div v-for="s in detailScores" :key="s.label" class="sq-kv">
                  <span>{{ s.label }}</span>
                  <b class="num" :class="scoreTone(s.value)">{{ fmtMin(s.value) }}</b>
                </div>
              </div>
              <div>
                <h3 class="sq-dt-sec">达成率与目标线</h3>
                <div v-for="m in detailRates" :key="m.label" class="sq-kv" :title="m.title">
                  <span>{{ m.label }}</span>
                  <b class="num" :class="m.tone">{{ m.value }}</b>
                </div>
              </div>
            </div>
            <div class="sq-hint">得分项：<span v-if="detailMisses.length">{{ detailMisses.join(' · ') }}</span><span v-else>无扣分</span></div>
            <div class="sq-dt-cta">
              <el-button size="small" @click="drillTo(selectedRow, 'complaint')">查看违规处罚明细 ↗</el-button>
              <el-button size="small" @click="drillTimeout(selectedRow, 't8_timeout')">查看超时运单明细 ↗</el-button>
            </div>
          </div>
        </aside>
      </div>

      <!-- 明细表（得分 / 达成 / 违规） -->
      <section v-else class="sq-panel sq-table-panel">
        <header class="sq-panel-hd">
          <h2 class="sq-panel-title">{{ { score: '得分明细', rate: '达成明细', order: '违规明细' }[view] }}</h2>
          <span class="sq-chip sq-chip-neutral num">{{ filteredRows.length }} 个站点</span>
        </header>
        <el-table :data="filteredRows" size="small" class="sq-table" :empty-text="'暂无实时数据'" :default-sort="{ prop: 'pushed_order_volume', order: 'descending' }">
          <el-table-column prop="team_name" label="站点" min-width="130" fixed show-overflow-tooltip />
          <el-table-column prop="pushed_order_volume" label="推配送单量" min-width="96" sortable align="center" />
          <el-table-column prop="delivery_completed" label="配送完成单" min-width="96" sortable align="center" />
          <el-table-column prop="weather_level" label="天气分层" min-width="100" align="center">
            <template #default="{ row }">
              <el-tag v-if="row.weather_level" :type="weatherTagType(row.weather_level)" size="small" effect="light">{{ row.weather_level }}</el-tag>
              <span v-else class="sq-muted">—</span>
            </template>
          </el-table-column>

          <el-table-column v-if="view === 'score'" label="预估得分" class-name="sq-grp">
            <el-table-column label="总分" prop="total_score" min-width="80" sortable align="center">
              <template #default="{ row }"><b class="num" :class="scoreTone(row.total_score)">{{ fmtMin(row.total_score) }}</b></template>
            </el-table-column>
            <el-table-column label="T8准时率得分" prop="t8_ontime_score" min-width="100" sortable align="center">
              <template #default="{ row }"><span class="num" :class="scoreTone(row.t8_ontime_score)">{{ fmtMin(row.t8_ontime_score) }}</span></template>
            </el-table-column>
            <el-table-column label="物流妥投率得分" prop="fulfillment_score" min-width="110" sortable align="center">
              <template #default="{ row }"><span class="num" :class="scoreTone(row.fulfillment_score)">{{ fmtMin(row.fulfillment_score) }}</span></template>
            </el-table-column>
            <el-table-column label="不满意得分" prop="unsat_score" min-width="96" sortable align="center">
              <template #default="{ row }"><span class="num" :class="scoreTone(row.unsat_score)">{{ fmtMin(row.unsat_score) }}</span></template>
            </el-table-column>
            <el-table-column label="复合超时时长得分" prop="compound_overtime_score" min-width="120" sortable align="center">
              <template #default="{ row }"><span class="num" :class="scoreTone(row.compound_overtime_score)">{{ fmtMin(row.compound_overtime_score) }}</span></template>
            </el-table-column>
          </el-table-column>

          <el-table-column v-else-if="view === 'rate'" label="达成率" class-name="sq-grp">
            <el-table-column label="T8准时率" prop="t8_ontime_rate" min-width="100" sortable align="center">
              <template #default="{ row }"><span class="num rt" :class="targetCls(row.t8_ontime_rate, row.t8_ontime_tiers, 'pos', row.tier_scores && row.tier_scores.ontime_rate)">{{ fmtRate(row.t8_ontime_rate, 2) }}</span></template>
            </el-table-column>
            <el-table-column label="物流妥投率" prop="fulfillment_rate" min-width="100" sortable align="center">
              <template #default="{ row }"><span class="num rt" :class="targetCls(row.fulfillment_rate, row.fulfillment_tiers, 'pos', row.tier_scores && row.tier_scores.delivery_rate)">{{ fmtRate(row.fulfillment_rate) }}</span></template>
            </el-table-column>
            <el-table-column label="不满意率" prop="unsat_rate" min-width="96" sortable align="center">
              <template #default="{ row }"><span class="num rt" :class="targetCls(row.unsat_rate, row.unsat_tiers, 'neg', row.tier_scores && row.tier_scores.unsat_rate)">{{ fmtRate(row.unsat_rate) }}</span></template>
            </el-table-column>
            <el-table-column label="复合超时时长(秒)" prop="avg_compound_overtime_sec" min-width="120" sortable align="center">
              <template #default="{ row }"><span class="num rt" :class="targetCls(row.avg_compound_overtime_sec, row.compound_tiers, 'neg', row.tier_scores && row.tier_scores.compound_overtime)">{{ fmtMin(row.avg_compound_overtime_sec) }}</span></template>
            </el-table-column>
          </el-table-column>

          <el-table-column v-else label="违规运单" class-name="sq-grp">
            <el-table-column v-for="c in orderCols" :key="c.prop" :prop="c.prop" :label="c.label" min-width="96" sortable align="center">
              <template #default="{ row }">
                <button v-if="num(row[c.prop]) > 0" type="button" class="sq-drill num" @click="c.timeout ? drillTimeout(row, c.prop) : drillTo(row, c.prop)">{{ fmtInt(row[c.prop]) }} ↗</button>
                <span v-else class="num sq-zero">0</span>
              </template>
            </el-table-column>
          </el-table-column>
        </el-table>
      </section>
    </template>
  </div>
</template>

<script setup>
import { computed, ref, watch } from 'vue';
import { ArrowDown, Refresh } from '@element-plus/icons-vue';
import useServiceQualityData from './use-service-quality-data.js';
import { fmtMin, fmtRate, num, targetCls, todayYmd, weatherTagType } from './service-quality-helpers.js';
import {
  TONE_TEXT, ratioTone, scoreTone, sortStations, summarizeRows, violationOf,
} from './service-quality-realtime-model.js';

const props = defineProps({
  showExtendedMetrics: { type: Boolean, default: false },
});

const {
  canAutoRefresh, drillTo, drillTimeout,
  teamSel, teamOptions, rows, loading, loaded, lastUpdated,
  autoRefresh, intervalSec, intervalPopoverVisible, refreshChipText, refreshMode,
  countdown, cooldownRemaining, resolveDateType,
  hasError, errorMsg, needRefresh, noDataNote, dataNote, refreshNote,
  refreshPerm, load,
} = useServiceQualityData({ initialMode: 'today', ...props });

const view = ref('overview');
const onlyRisk = ref(false);
const sortBy = ref('risk');
const selectedTeamId = ref(null);
const detailDismissed = ref(false);

const dateTypeText = computed(() => (resolveDateType(todayYmd()) === 'weekend' ? '周末' : '周中'));
const updatedTime = computed(() => (lastUpdated.value ? String(lastUpdated.value).slice(11, 19) : '—'));
const nextAutoText = computed(() => {
  if (!autoRefresh.value) return '自动刷新已关闭';
  const at = new Date(Date.now() + countdown.value * 1000 + 8 * 3600 * 1000).toISOString().slice(11, 19);
  return `下次自动刷新 ${at}（${intervalSec.value / 60} 分钟）`;
});

const summary = computed(() => summarizeRows(rows.value));
const rateCards = computed(() => [
  { key: 't8_ontime', label: 'T8 准时率', value: fmtRate(summary.value.ontime, 2), unit: '%', foot: `T8 超时 ${fmtInt(summary.value.t8)} 单` },
  { key: 'fulfill', label: '物流妥投率', value: fmtRate(summary.value.fulfill), unit: '%', foot: `物流责取消 ${fmtInt(summary.value.cancel)} · 提前点送达 ${fmtInt(summary.value.early)}` },
  { key: 'unsat', label: '不满意率', value: fmtRate(summary.value.unsat), unit: '%', foot: `投诉 ${fmtInt(summary.value.complaint)} · 差评 ${fmtInt(summary.value.bad)} · 索赔 ${fmtInt(summary.value.claim)}` },
]);
const breakdown = computed(() => [
  { key: 't8', label: 'T8 超时', count: summary.value.t8, metric: 't8_timeout', timeout: true },
  { key: 'complaint', label: '投诉', count: summary.value.complaint, metric: 'complaint' },
  { key: 'bad_review', label: '差评', count: summary.value.bad, metric: 'bad_review' },
  { key: 'claim', label: '索赔', count: summary.value.claim, metric: 'claim' },
  { key: 'cancel_liable', label: '物流责取消', count: summary.value.cancel, metric: 'cancel_liable' },
  { key: 'early_delivered', label: '提前点送达', count: summary.value.early, metric: 'early_delivered' },
]);
const orderCols = [
  { prop: 'early_delivered', label: '提前点送达' },
  { prop: 't8_timeout', label: 'T8 超时', timeout: true },
  { prop: 'gaobi_order', label: '高比单T8超时', timeout: true },
  { prop: 'false_report_slow_unfinished', label: '虚假报备出餐慢取消' },
  { prop: 'cancel_liable', label: '物流责取消' },
  { prop: 'gaobi_cancel_liable', label: '高比单物流责取消' },
  { prop: 'complaint', label: '投诉' },
  { prop: 'bad_review', label: '差评' },
  { prop: 'claim', label: '索赔' },
];

const filteredRows = computed(() => {
  const list = rows.value.filter((r) => !onlyRisk.value || num(r.t8_timeout) > 0 || violationOf(r) > 0);
  return sortStations(list, sortBy.value);
});
const selectedRow = computed(() => rows.value.find((r) => String(r.team_id) === String(selectedTeamId.value)) || filteredRows.value[0] || null);
watch(() => rows.value, (list) => {
  if (list.length && !list.some((r) => String(r.team_id) === String(selectedTeamId.value))) {
    selectedTeamId.value = list[0].team_id;
  }
}, { immediate: true });

const detailScores = computed(() => {
  const r = selectedRow.value;
  if (!r) return [];
  return [
    { label: '总分', value: r.total_score },
    { label: 'T8准时率得分', value: r.t8_ontime_score },
    { label: '物流妥投率得分', value: r.fulfillment_score },
    { label: '不满意得分', value: r.unsat_score },
    { label: '复合超时时长得分', value: r.compound_overtime_score },
  ];
});
const detailRates = computed(() => {
  const r = selectedRow.value;
  if (!r) return [];
  const tier = (v, t, d, s) => targetCls(v, t, d, s).replace(/^is-/, '');
  return [
    { label: 'T8 准时率', value: fmtRate(r.t8_ontime_rate, 2), tone: tier(r.t8_ontime_rate, r.t8_ontime_tiers, 'pos', r.tier_scores && r.tier_scores.ontime_rate), title: '该站目标线' },
    { label: '物流妥投率', value: fmtRate(r.fulfillment_rate), tone: tier(r.fulfillment_rate, r.fulfillment_tiers, 'pos', r.tier_scores && r.tier_scores.delivery_rate), title: '该站目标线' },
    { label: '不满意率', value: fmtRate(r.unsat_rate), tone: tier(r.unsat_rate, r.unsat_tiers, 'neg', r.tier_scores && r.tier_scores.unsat_rate), title: '该站目标线' },
    { label: '复合超时时长', value: r.avg_compound_overtime_sec == null ? '—' : `${fmtMin(r.avg_compound_overtime_sec)} 秒`, tone: tier(r.avg_compound_overtime_sec, r.compound_tiers, 'neg', r.tier_scores && r.tier_scores.compound_overtime), title: '该站目标线' },
  ];
});
const detailMisses = computed(() => detailScores.value.slice(1)
  .filter((s) => s.value != null && Number(s.value) < 100)
  .map((s) => `${s.label} ${fmtMin(s.value)}`));

function fmtInt(v) {
  const n = num(v);
  return Number.isFinite(n) ? Math.round(n).toLocaleString('zh-CN') : '0';
}
function fmtScore(v) {
  return v == null || !Number.isFinite(Number(v)) ? '—' : Number(v).toFixed(2);
}
function selectRow(r) {
  selectedTeamId.value = r.team_id;
  detailDismissed.value = false;
}
function drillSummary(metric) {
  // 汇总条目按「全站」下钻：不携带站点筛选，避免误跳转到排序首行的单站明细。
  const counts = {
    t8_timeout: summary.value.t8,
    complaint: summary.value.complaint,
    bad_review: summary.value.bad,
    claim: summary.value.claim,
    cancel_liable: summary.value.cancel,
    early_delivered: summary.value.early,
  };
  const count = counts[metric];
  if (!count) return;
  const row = { [metric]: count };
  if (metric === 't8_timeout') drillTimeout(row, metric);
  else drillTo(row, metric);
}
</script>

<style scoped>
.sq {
  --ok: #1E8E4B; --ok-bg: #EAF7EE;
  --warn: #B87400; --warn-bg: #FFF4E0;
  --bad: #D93025; --bad-bg: #FBEDF0;
  --deep: #B71C1C; --deep-bg: #FDECEA;
  --sq-line: var(--el-border-color-lighter);
  padding: var(--sp-20); height: 100%; box-sizing: border-box; overflow: auto;
  display: flex; flex-direction: column; gap: var(--sp-16);
}
.sq .rt.is-ok, .sq .sq-tone.is-ok, .sq .sq-kpi-val.is-ok, .sq .num.is-ok { color: var(--ok); }
.sq .rt.is-warn, .sq .sq-tone.is-warn, .sq .num.is-warn { color: var(--warn); }
.sq .rt.is-bad, .sq .sq-tone.is-bad, .sq .num.is-bad, .sq .num.is-deep, .sq .rt.is-deep { color: var(--bad); }
.sq .rt.is-deep, .sq .sq-tone.is-deep { color: var(--deep); }
.sq .rt.is-none, .sq .sq-tone.is-none { color: var(--el-text-color-placeholder); }
.sq .sq-tone.is-ok { background: var(--ok-bg); }
.sq .sq-tone.is-warn { background: var(--warn-bg); }
.sq .sq-tone.is-bad { background: var(--bad-bg); }
.sq .sq-tone.is-deep { background: var(--deep-bg); }
.sq .sq-tone.is-none { background: var(--el-fill-color-light); }

/* L0 */
.sq-ctx {
  display: flex; align-items: center; justify-content: space-between; gap: var(--sp-16); flex-wrap: wrap;
  padding: var(--sp-14, 14px) var(--sp-16); border: var(--bw) solid var(--sq-line);
  border-radius: var(--r-modal); background: linear-gradient(115deg, var(--c-brand-soft), var(--el-bg-color) 62%);
  box-shadow: 0 1px 2px rgba(16,24,40,.04);
}
.sq-ctx-left { display: flex; flex-direction: column; gap: var(--sp-4); min-width: 0; }
.sq-title-row { display: flex; align-items: center; gap: var(--sp-10); flex-wrap: wrap; }
.sq-title { margin: 0; font-size: 22px; line-height: 1.3; font-weight: var(--fw-bold); color: var(--el-text-color-primary); }
.sq-chip { display: inline-flex; align-items: center; padding: 2px var(--sp-10); border-radius: var(--r-pill); font-size: 11px; font-weight: var(--fw-semibold); white-space: nowrap; }
.sq-chip-brand { background: var(--c-brand-soft); color: var(--c-brand-dark); }
.sq-chip-neutral { background: var(--el-fill-color-light); color: var(--el-text-color-secondary); }
.sq-ctx-sub { display: flex; align-items: center; gap: var(--sp-8); flex-wrap: wrap; font-size: var(--el-font-size-extra-small); color: var(--el-text-color-secondary); }
.sq-live { display: inline-flex; align-items: center; gap: var(--sp-6); }
.sq-live-dot { width: 7px; height: 7px; border-radius: 50%; display: inline-block; background: var(--el-color-success); }
.sq-live.is-busy .sq-live-dot { background: var(--el-color-warning); animation: sq-pulse 1.4s ease-in-out infinite; }
@keyframes sq-pulse { 50% { opacity: .35; } }
.sq-ctx-tools { display: flex; align-items: center; gap: var(--sp-8); flex-wrap: wrap; }
.sq-site-sel { width: 158px; }
.sq-ctl.is-off { color: var(--el-text-color-secondary); }
.sq-caret { margin-left: var(--sp-4); font-size: 11px; transition: transform var(--dur-slower); }
.sq-caret.is-open { transform: rotate(180deg); }
.sq-pop-title { font-size: var(--el-font-size-extra-small); font-weight: var(--fw-semibold); margin-bottom: var(--sp-8); }
.sq-pop-opts { display: flex; flex-direction: column; gap: var(--sp-6); margin-bottom: var(--sp-8); }
.sq-alert { flex: none; }

/* L1 */
.sq-hero { display: grid; grid-template-columns: repeat(4, minmax(0, 1fr)); gap: var(--sp-12); flex: none; }
.sq-kpi {
  display: flex; flex-direction: column; gap: var(--sp-8); padding: var(--sp-16); min-width: 0;
  border: var(--bw) solid var(--sq-line); border-radius: var(--r-modal);
  background: var(--el-bg-color); box-shadow: 0 1px 2px rgba(16,24,40,.04);
}
.sq-kpi-main { border-color: color-mix(in srgb, var(--c-brand) 32%, transparent); background: linear-gradient(130deg, var(--c-brand-soft), var(--el-bg-color) 72%); }
.sq-kpi-head { display: flex; align-items: center; justify-content: space-between; gap: var(--sp-8); flex-wrap: wrap; }
.sq-kpi-label { font-size: var(--el-font-size-extra-small); color: var(--el-text-color-secondary); font-weight: var(--fw-semibold); }
.sq-kpi-main .sq-kpi-label { color: var(--c-brand-dark); }
.sq-tone { display: inline-flex; align-items: center; padding: 1px var(--sp-8); border-radius: var(--r-pill); font-size: 11px; font-weight: var(--fw-semibold); white-space: nowrap; }
.sq-kpi-val { font-size: 28px; line-height: 1.15; font-weight: var(--fw-bold); color: var(--el-text-color-primary); }
.sq-kpi-main .sq-kpi-val { color: var(--c-brand); }
.sq-kpi-val small { font-size: var(--el-font-size-extra-small); font-weight: var(--fw-regular); color: var(--el-text-color-secondary); margin-left: 2px; }
.sq-bar { height: 6px; border-radius: var(--r-pill); background: var(--el-fill-color-light); overflow: hidden; }
.sq-bar > i { display: block; height: 100%; border-radius: var(--r-pill); background: var(--c-brand); }
.sq-bar > i.ok { background: var(--ok); } .sq-bar > i.warn { background: var(--warn); }
.sq-bar > i.bad, .sq-bar > i.deep { background: var(--bad); }
.sq-kpi-foot { display: flex; align-items: center; justify-content: space-between; gap: var(--sp-8); font-size: 11px; color: var(--el-text-color-secondary); flex-wrap: wrap; }
.sq-risk-strip {
  display: flex; align-items: center; gap: var(--sp-20); flex-wrap: wrap;
  padding: var(--sp-12) var(--sp-16); border: var(--bw) solid var(--sq-line);
  border-radius: var(--r-modal); background: var(--el-fill-color-lighter);
}
.sq-rs-item { display: flex; flex-direction: column; gap: 2px; }
.sq-rs-label { font-size: 11px; color: var(--el-text-color-secondary); white-space: nowrap; }
.sq-rs-item b { font-size: 16px; font-weight: var(--fw-bold); color: var(--el-text-color-primary); }
.sq-rs-item b small { font-size: 11px; font-weight: var(--fw-regular); color: var(--el-text-color-secondary); margin-left: 2px; }
.sq-rs-item b.is-bad { color: var(--bad); }
.sq-rs-breakdown { display: flex; align-items: center; gap: var(--sp-12); flex-wrap: wrap; margin-left: auto; font-size: 11px; color: var(--el-text-color-regular); }
.sq-drill { border: none; background: transparent; padding: 0; font: inherit; font-weight: var(--fw-semibold); color: var(--c-brand-dark); cursor: pointer; }
.sq-drill:hover { text-decoration: underline; }
.sq-drill:focus-visible { outline: 2px solid var(--c-brand); outline-offset: 2px; border-radius: 2px; }
.sq-zero { color: var(--el-text-color-placeholder); }

/* 工具栏 */
.sq-toolbar { display: flex; align-items: center; justify-content: space-between; gap: var(--sp-12); flex-wrap: wrap; }
.sq-tools { display: flex; align-items: center; gap: var(--sp-8); flex-wrap: wrap; margin-left: auto; }
.sq-chk { display: inline-flex; align-items: center; gap: 5px; font-size: var(--el-font-size-extra-small); color: var(--el-text-color-regular); cursor: pointer; user-select: none; }
.sq-sort { width: 168px; }

/* L2 */
.sq-board { display: grid; grid-template-columns: minmax(0, 1.15fr) minmax(300px, .85fr); gap: var(--sp-12); align-items: start; }
.sq-panel { border: var(--bw) solid var(--sq-line); border-radius: var(--r-modal); background: var(--el-bg-color); box-shadow: 0 1px 2px rgba(16,24,40,.04); overflow: hidden; }
.sq-panel-hd { display: flex; align-items: center; justify-content: space-between; gap: var(--sp-8); padding: var(--sp-12) var(--sp-16); border-bottom: var(--bw) solid var(--el-fill-color-light); }
.sq-panel-title { margin: 0; font-size: 15px; font-weight: var(--fw-bold); }
.sq-st-list { display: flex; flex-direction: column; }
.sq-st-row {
  display: grid; grid-template-columns: minmax(110px, 1.4fr) 70px 84px 1fr 96px;
  align-items: center; gap: var(--sp-10); padding: var(--sp-10) var(--sp-16);
  border-bottom: var(--bw) solid var(--el-fill-color-light); border-left: 3px solid transparent;
  cursor: pointer; transition: background var(--dur-fast);
}
.sq-st-row:last-child { border-bottom: none; }
.sq-st-row:hover { background: var(--el-fill-color-light); }
.sq-st-row.is-risk { background: color-mix(in srgb, var(--el-color-danger) 3%, transparent); border-left-color: color-mix(in srgb, var(--el-color-danger) 55%, transparent); }
.sq-st-row.is-sel { background: var(--c-brand-soft); border-left-color: var(--c-brand); }
.sq-st-row:focus-visible { outline: 2px solid var(--c-brand); outline-offset: -2px; }
.sq-st-name { font-weight: var(--fw-semibold); white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
.sq-st-score { font-size: 15px; font-weight: var(--fw-bold); text-align: right; }
.sq-st-meta { font-size: 11px; color: var(--el-text-color-secondary); line-height: 1.45; }
.sq-st-meta b { color: var(--el-text-color-primary); }
.sq-st-meta b.is-bad { color: var(--bad); }
.sq-st-acts { text-align: right; font-size: 11px; }
.sq-empty { padding: var(--sp-28) var(--sp-16); text-align: center; font-size: var(--el-font-size-small); color: var(--el-text-color-secondary); }

/* 站点诊断 */
.sq-dt-body { padding: var(--sp-16); display: flex; flex-direction: column; gap: var(--sp-16); }
.sq-dt-top { display: flex; align-items: center; justify-content: space-between; gap: var(--sp-12); padding: var(--sp-12) var(--sp-16); border-radius: var(--el-border-radius-base); background: var(--c-brand-soft); }
.sq-dt-name { font-size: 16px; font-weight: var(--fw-bold); }
.sq-dt-score { font-size: 26px; font-weight: var(--fw-bold); color: var(--c-brand); }
.sq-dt-score small { font-size: 12px; font-weight: var(--fw-regular); margin-left: 2px; }
.sq-dt-grid { display: grid; grid-template-columns: 1fr 1fr; gap: var(--sp-16); }
.sq-dt-sec { margin: 0 0 var(--sp-8); font-size: var(--el-font-size-extra-small); font-weight: var(--fw-bold); color: var(--el-text-color-secondary); }
.sq-kv { display: flex; align-items: center; justify-content: space-between; gap: var(--sp-8); padding: 6px 0; border-bottom: var(--bw) solid var(--el-fill-color-light); font-size: var(--el-font-size-extra-small); }
.sq-kv:last-child { border-bottom: none; }
.sq-kv span { color: var(--el-text-color-secondary); }
.sq-kv b { font-weight: var(--fw-bold); }
.sq-hint { font-size: 11px; color: var(--el-text-color-secondary); line-height: var(--lh-normal); }
.sq-dt-cta { display: flex; gap: var(--sp-8); flex-wrap: wrap; padding-top: var(--sp-12); border-top: var(--bw) solid var(--el-fill-color-light); }

/* 明细表 */
.sq-table-panel { flex: none; }
.sq-table { width: 100%; font-variant-numeric: tabular-nums; }
.sq-table :deep(.sq-grp > .cell), .sq-table :deep(.el-table__header-wrapper th.sq-grp) { background: var(--c-brand-soft); color: var(--c-brand-dark); border-left: 3px solid var(--c-brand); font-weight: var(--fw-semibold); }
.sq-table :deep(.el-table__header-wrapper th.el-table__cell) { background: var(--el-fill-color-lighter); color: var(--el-text-color-regular); }
.sq-table :deep(.el-table__header-wrapper th.sq-grp) { background: var(--c-brand-soft); color: var(--c-brand-dark); }

/* 骨架屏 */
.sq-skeleton { display: flex; flex-direction: column; gap: var(--sp-12); }
.sq-sk-row { display: grid; grid-template-columns: repeat(4, minmax(0, 1fr)); gap: var(--sp-12); }
.sq-sk-card, .sq-sk-panel {
  background: linear-gradient(90deg, var(--el-fill-color-light) 25%, var(--el-fill-color-lighter) 50%, var(--el-fill-color-light) 75%);
  background-size: 200% 100%; animation: sq-shimmer 1.4s ease-in-out infinite;
}
.sq-sk-card { height: 108px; border-radius: var(--r-modal); }
.sq-sk-panel { height: 240px; border-radius: var(--r-modal); }
@keyframes sq-shimmer { 0% { background-position: 200% 0; } 100% { background-position: -200% 0; } }

@media (max-width: 1279px) {
  .sq-board { grid-template-columns: minmax(0, 1fr); }
}
@media (max-width: 1080px) {
  .sq-hero { grid-template-columns: repeat(2, minmax(0, 1fr)); }
  .sq-st-row { grid-template-columns: minmax(100px, 1.4fr) 70px 84px 1fr; }
  .sq-st-acts { display: none; }
}
@media (max-width: 680px) {
  .sq { padding: var(--sp-12); gap: var(--sp-12); }
  .sq-title { font-size: 19px; }
  .sq-dt-grid { grid-template-columns: 1fr; }
  .sq-st-row { grid-template-columns: 1fr auto; }
  .sq-st-row > :nth-child(3), .sq-st-row > :nth-child(4) { display: none; }
  .sq-sk-row { grid-template-columns: repeat(2, minmax(0, 1fr)); }
}
@media (prefers-reduced-motion: reduce) {
  .sq-live.is-busy .sq-live-dot, .sq-sk-card, .sq-sk-panel { animation: none; }
  .sq-st-row { transition: none; }
}
</style>
