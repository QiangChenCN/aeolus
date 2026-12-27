<template>
  <div class="hb">
    <!-- 巡检上下文：身份 + 归属日 + 数据新鲜度（只承载「看清」所需信息） -->
    <header class="hb-head">
      <div class="hb-head-main">
        <div class="hb-title-row">
          <h1 class="hb-title">今日运营巡检</h1>
          <span class="hb-date-tag">{{ dateText }}</span>
        </div>
        <p class="hb-sub">
          {{ greeting }}，{{ displayName }} · {{ roleText(auth.role) }} ·
          <span class="hb-live" :class="'is-' + snapshotState">
            <i class="hb-live-dot" aria-hidden="true"></i>{{ freshnessText }}
          </span>
        </p>
      </div>
      <div class="hb-head-tools">
        <el-date-picker
          v-model="date" type="date" value-format="YYYY-MM-DD"
          :disabled-date="disableFuture" placeholder="选择巡检日期"
          @change="load({ force: true })"
        />
        <el-button :loading="loading" @click="load({ force: true })">
          <el-icon><Refresh /></el-icon> 刷新快照
        </el-button>
      </div>
    </header>

    <div v-if="loadError" class="hb-notice is-err">
      <el-icon><WarningFilled /></el-icon>
      <span>读取失败，保留上次数据：{{ loadError }}</span>
      <button type="button" class="hb-notice-act" @click="load({ force: true })">重试</button>
    </div>
    <div v-else-if="assessment.partial" class="hb-notice is-warn">
      <el-icon><WarningFilled /></el-icon>
      <span>违规明细缺失，违规相关指标可能不完整，可稍后刷新重试</span>
    </div>

    <!-- 骨架：首屏未拿到数据时占位，避免布局跳动 -->
    <div v-if="assessmentLoading && !loadedOnce" class="hb-skeleton" aria-busy="true">
      <div class="hb-sk-row"><span v-for="i in 4" :key="i" class="hb-sk-card"></span></div>
      <div class="hb-sk-panel"></div>
    </div>

    <template v-else>
      <!-- P0 今日核心指标：与服务质量看板 / 移动端同口径，点击直达对应下钻看板 -->
      <section v-if="canQuality" class="hb-metrics" aria-label="今日核心指标">
        <button type="button" class="hb-metric hb-metric-main" @click="go('/service-quality')">
          <span class="hb-m-label">推配送单量 <el-icon><ArrowRight /></el-icon></span>
          <span class="hb-m-val">{{ fmtInt(assessment.pushed) }}<small>单</small></span>
          <span class="hb-m-foot">配送完成 {{ fmtInt(assessment.completed) }} 单 · {{ assessment.stationCount }} 个站点</span>
        </button>
        <button
          type="button" class="hb-metric" :class="{ 'is-bad': assessment.t8 > 0 }"
          @click="go('/timeout')"
        >
          <span class="hb-m-label">T8 超时单</span>
          <span class="hb-m-val">{{ fmtInt(assessment.t8) }}<small>单</small></span>
          <span class="hb-m-foot">超平台期望 &gt; 8 分钟 · 均超时 {{ compoundText }}</span>
        </button>
        <button
          type="button" class="hb-metric" :class="{ 'is-bad': assessment.violation > 0 }"
          @click="go('/unsatisfied')"
        >
          <span class="hb-m-label">违规单</span>
          <span class="hb-m-val">{{ fmtInt(assessment.violation) }}<small>单</small></span>
          <span class="hb-m-foot">投诉 {{ assessment.complaint }} · 差评 {{ assessment.bad }} · 索赔 {{ assessment.claim }}</span>
        </button>
        <button type="button" class="hb-metric" :class="rateTone(assessment.ontime, 88, 95)" @click="go('/service-quality')">
          <span class="hb-m-label">T8 准时率</span>
          <span class="hb-m-val">{{ fmtRate(assessment.ontime) }}</span>
          <span class="hb-m-foot">不满意率 {{ fmtRate(assessment.unsat, 3) }} · 妥投率 {{ fmtRate(assessment.fulfill, 3) }}</span>
        </button>
      </section>

      <!-- 站点巡检：异常站点置顶，一眼定位是哪个站拖了后腿 -->
      <section v-if="canQuality" class="hb-card hb-stations">
        <header class="hb-card-hd">
          <div class="hb-sec-title">
            <h2>站点巡检</h2>
            <p>按 T8 超时与违规单优先排序，点击站点行进入服务质量看板</p>
          </div>
          <button type="button" class="hb-link" @click="go('/service-quality')">
            完整看板 <el-icon><ArrowRight /></el-icon>
          </button>
        </header>
        <div v-if="stations.length" class="hb-table-wrap">
          <table class="hb-table">
            <thead>
              <tr>
                <th>站点</th><th>推配送单</th><th>配送完成</th><th>T8 超时</th>
                <th>违规单</th><th>T8 准时率</th><th>服务质量得分</th><th>天气分层</th>
              </tr>
            </thead>
            <tbody>
              <tr
                v-for="s in stations" :key="s.teamId" class="hb-tr"
                :class="{ 'is-risk': s.risk > 0 }"
                tabindex="0" role="button"
                @click="go('/service-quality')"
                @keydown.enter.prevent="go('/service-quality')"
                @keydown.space.prevent="go('/service-quality')"
              >
                <td class="hb-td-name"><i class="hb-risk-dot" :class="s.risk > 0 ? 'is-bad' : ''" aria-hidden="true"></i>{{ s.teamName }}</td>
                <td class="num">{{ fmtInt(s.pushed) }}</td>
                <td class="num">{{ fmtInt(s.completed) }}</td>
                <td class="num" :class="{ 'is-bad': s.t8 > 0 }">{{ fmtInt(s.t8) }}</td>
                <td class="num" :class="{ 'is-bad': s.violation > 0 }">{{ fmtInt(s.violation) }}</td>
                <td class="num" :class="rateTone(s.ontime, 88, 95)">{{ fmtRate(s.ontime) }}</td>
                <td class="num" :class="scoreTone(s.score)">{{ s.score == null ? '—' : s.score.toFixed(1) }}</td>
                <td><span class="hb-weather" :class="'is-' + s.weatherKey">{{ s.weatherLevel || '—' }}</span></td>
              </tr>
            </tbody>
          </table>
        </div>
        <div v-else class="hb-empty">
          <el-icon><Document /></el-icon>
          <span>{{ assessment.dataStatus === 'no_data' ? '该日期尚无落盘数据' : '暂无站点数据' }}</span>
          <small>数据由任务中心取数后落盘，可前往任务中心运行对应任务</small>
        </div>
        <p class="hb-footnote">
          口径：北京时间自然日，按骑手接单时间归属；T8 超时 = 配送成功且超平台期望 &gt; 8 分钟；违规仅计成立项；得分按周中/周末 × 天气分层加权。
        </p>
      </section>

      <!-- 下半区：标准达成（运力达标）+ 执行与链路（取数健康） -->
      <section class="hb-grid">
        <div v-if="canStandard" class="hb-card">
          <header class="hb-card-hd">
            <div class="hb-sec-title">
              <h2>标准达成</h2>
              <p>今日站点运力与达标进度</p>
            </div>
            <button type="button" class="hb-link" @click="go('/standard')">
              标准达成看板 <el-icon><ArrowRight /></el-icon>
            </button>
          </header>
          <div class="hb-std-kpis">
            <div><span>天应排</span><b>{{ fmtInt(standard.scaleTarget) }}</b></div>
            <div><span>排班满足率</span><b>{{ fmtRate(standard.scheduleRate) }}</b></div>
            <div><span>达标人数</span><b>{{ fmtInt(standard.achieved) }}</b></div>
            <div><span>达标率</span><b :class="rateTone(standard.achievedRate, 90, 95)">{{ fmtRate(standard.achievedRate) }}</b></div>
            <div><span>预计达成率</span><b>{{ fmtRate(standard.expectedRate) }}</b></div>
          </div>
          <div v-if="standard.stations.length" class="hb-std-list">
            <div
              v-for="s in standardStations" :key="s.teamId" class="hb-std-row"
              role="button" tabindex="0"
              @click="go('/standard')"
              @keydown.enter.prevent="go('/standard')"
            >
              <span class="hb-std-name" :title="s.teamName">{{ s.teamName }}</span>
              <div class="hb-std-bar"><i :style="{ width: clampRate(s.achievedRate) + '%' }" :class="rateTone(s.achievedRate, 90, 95)"></i></div>
              <b :class="rateTone(s.achievedRate, 90, 95)">{{ fmtRate(s.achievedRate, 1) }}</b>
              <span class="hb-std-cnt">{{ s.achieved }}/{{ s.scaleTarget }}</span>
            </div>
          </div>
          <div v-else class="hb-empty hb-empty-sm">暂无标准达成数据</div>
        </div>

        <div class="hb-card hb-ops">
          <header class="hb-card-hd">
            <div class="hb-sec-title">
              <h2>调度与运行</h2>
              <p>自动巡检与近期执行记录</p>
            </div>
            <button v-if="canAutoRuns" type="button" class="hb-link" @click="go('/cron-runs')">
              自动任务 <el-icon><ArrowRight /></el-icon>
            </button>
          </header>
          <div v-if="canAutoRuns" class="hb-auto">
            <div class="hb-auto-top">
              <span>今日自动执行</span>
              <b :class="{ 'is-bad': autoSummary.failed > 0 }">成功 {{ autoSummary.success }} · 失败 {{ autoSummary.failed }} · 执行中 {{ autoSummary.active }}</b>
            </div>
            <small v-if="nextAuto">下次：{{ nextAuto.time }} · {{ nextAuto.title }}</small>
          </div>
          <div v-if="recentRuns.length" class="hb-runs">
            <div class="hb-runs-hd">
              <span>最近运行</span>
              <button v-if="canHistory" type="button" class="hb-link" @click="go('/history')">运行记录 ›</button>
            </div>
            <button
              v-for="h in recentRuns" :key="h.run_id" type="button"
              class="hb-run-row" @click="openRun(h)"
            >
              <span class="hb-run-tag" :class="'is-' + statusCls(h.status)">{{ STATUS_TXT[h.status] || h.status }}</span>
              <span class="hb-run-name" :title="h.name">{{ h.name }}</span>
              <span class="hb-run-meta">{{ shortTime(h.start) }}</span>
            </button>
          </div>
        </div>
      </section>
    </template>
  </div>
</template>

<script setup>
import { computed, onMounted, onUnmounted, ref } from 'vue';
import { useRouter } from 'vue-router';
import { useAuthStore } from '@shared/stores/auth.js';
import { useRunsStore } from '@shared/stores/runs.js';
import { STATUS_TXT } from '@shared/utils/tokens.js';
import {
  fetchAssessmentTeams, fetchTeams, fetchAssessmentStation,
  fetchStandardStationReport, fetchCronAutoRuns,
} from '@shared/api/dashboards.js';
import {
  beijingToday, shortTime, greet, formatDate, roleText,
  num, fmtRate, fmtInt, summarizeAssessment, stationRows,
  summarizeStandard, summarizeRuns, summarizeAutoRuns,
} from './home-model.js';

const router = useRouter();
const auth = useAuthStore();
const runs = useRunsStore();

const canQuality = computed(() => auth.hasMenu('dash:serviceQuality'));
const canStandard = computed(() => auth.hasMenu('dash:standard'));
const canAutoRuns = computed(() => auth.hasMenu('work:cron-runs'));
const canHistory = computed(() => auth.hasMenu('work:history'));

const date = ref(beijingToday());
const now = ref(Date.now());
const loading = ref(false);
const assessmentLoading = ref(false);
const loadedOnce = ref(false);
const loadError = ref('');
const assessmentData = ref(null);
const standardData = ref(null);
const autoData = ref(null);
let teamIds = null;
let clockTimer = null;
let lastLoadAt = 0;

onMounted(() => {
  clockTimer = setInterval(() => { now.value = Date.now(); }, 30_000);
  load();
});
onUnmounted(() => { if (clockTimer) clearInterval(clockTimer); });

async function resolveTeamIds() {
  if (teamIds && teamIds.length) return teamIds;
  const [cfg, all] = await Promise.all([
    fetchAssessmentTeams().catch(() => null),
    fetchTeams().catch(() => null),
  ]);
  const configured = (cfg && Array.isArray(cfg.teams)) ? cfg.teams.map(String) : [];
  const allIds = (all && Array.isArray(all.teams))
    ? all.teams.map((t) => String(typeof t === 'object' ? t.id : t)).filter(Boolean)
    : [];
  teamIds = configured.length ? configured : allIds;
  return teamIds;
}

/** 拉取当日已落盘快照：只读缓存，不触发任何上游取数（刷新由各看板自己承担）。 */
async function load({ force = false } = {}) {
  if (!force && Date.now() - lastLoadAt < 3000) return;
  lastLoadAt = Date.now();
  loading.value = true;
  assessmentLoading.value = true;
  loadError.value = '';
  const d = date.value;
  try {
    const jobs = [];
    if (canQuality.value) {
      jobs.push((async () => {
        const ids = await resolveTeamIds();
        if (!ids.length) { assessmentData.value = { ok: true, rows: [], data_status: 'no_data' }; return; }
        assessmentData.value = await fetchAssessmentStation({ teams: ids, start: d, end: d });
      })());
    }
    if (canStandard.value) {
      jobs.push(fetchStandardStationReport({ team: '__all__', start: d, end: d })
        .then((res) => { standardData.value = res; }).catch(() => { standardData.value = null; }));
    }
    if (canAutoRuns.value) {
      jobs.push(fetchCronAutoRuns('', 20)
        .then((res) => { autoData.value = res; }).catch(() => { autoData.value = null; }));
    }
    const results = await Promise.allSettled(jobs);
    if (results.some((r) => r.status === 'rejected')) {
      loadError.value = '部分快照读取异常，请稍后重试';
    }
  } finally {
    loadedOnce.value = true;
    loading.value = false;
    assessmentLoading.value = false;
  }
}

const displayName = computed(() => auth.name || auth.user || '伙伴');
const greeting = computed(() => greet(now.value));
const dateText = computed(() => formatDate(now.value));
const assessment = computed(() => summarizeAssessment(assessmentData.value?.rows, assessmentData.value || {}));
const stations = computed(() => stationRows(assessmentData.value?.rows));
const standard = computed(() => summarizeStandard(standardData.value?.rows, standardData.value || {}));
const standardStations = computed(() => standard.value.stations.slice(0, 5));
const autoSummary = computed(() => summarizeAutoRuns(autoData.value));
const nextAuto = computed(() => autoSummary.value.next);
const runSummary = computed(() => summarizeRuns(runs.history, runs.queuedIds, runs.current));
const recentRuns = computed(() => runSummary.value.recent);
const compoundText = computed(() => (assessment.value.avgCompoundOvertime == null
  ? '—' : `${Math.round(assessment.value.avgCompoundOvertime)} 秒`));

const snapshotState = computed(() => {
  if (assessmentLoading.value && !loadedOnce.value) return 'loading';
  if (loadError.value) return 'error';
  if (canQuality.value && !assessment.value.stationCount && assessment.value.dataStatus !== 'ok') return 'empty';
  return 'ok';
});
const freshnessText = computed(() => {
  const s = snapshotState.value;
  if (s === 'loading') return '正在读取今日快照';
  if (s === 'error') return '读取失败';
  if (s === 'empty') return '尚无数据';
  return assessment.value.fetchedAt ? `实时快照 · 更新 ${shortTime(assessment.value.fetchedAt)}` : '实时快照';
});

function disableFuture(d) { return d.getTime() > Date.now(); }
function go(path) { router.push(path); }
function openRun(h) { runs.openLog(h.run_id); }
function clampRate(v) { return v == null ? 0 : Math.max(0, Math.min(100, num(v))); }
function rateTone(v, low, warn) {
  if (v == null) return '';
  return v < low ? 'is-bad' : v < warn ? 'is-warn' : '';
}
function scoreTone(v) {
  if (v == null) return '';
  return v < 60 ? 'is-bad' : v < 80 ? 'is-warn' : '';
}
function statusCls(s) {
  return s === 'success' ? 'success' : s === 'failed' ? 'danger'
    : s === 'running' ? 'warning' : s === 'stopped' ? 'info' : s === 'queued' ? 'warning' : 'info';
}
</script>

<style scoped>
.hb { min-height: 100%; padding: var(--sp-20); display: flex; flex-direction: column; gap: var(--sp-16); }

/* ── 巡检页头 ── */
.hb-head {
  display: flex; align-items: center; justify-content: space-between; gap: var(--sp-16);
  flex-wrap: wrap; padding: var(--sp-16) var(--sp-20);
  border: var(--bw) solid var(--el-border-color-lighter); border-radius: var(--r-modal);
  background: linear-gradient(115deg, var(--c-brand-soft), var(--el-bg-color) 65%);
}
.hb-title-row { display: flex; align-items: center; gap: var(--sp-12); flex-wrap: wrap; }
.hb-title { margin: 0; font-size: 22px; line-height: 1.3; font-weight: var(--fw-bold); color: var(--el-text-color-primary); }
.hb-date-tag {
  padding: 2px var(--sp-10); border-radius: var(--r-pill);
  background: var(--c-brand-soft); color: var(--c-brand-dark);
  font-size: var(--el-font-size-extra-small); font-weight: var(--fw-semibold);
  font-variant-numeric: tabular-nums;
}
.hb-sub { margin: var(--sp-6) 0 0; font-size: var(--el-font-size-extra-small); color: var(--el-text-color-secondary); font-variant-numeric: tabular-nums; }
.hb-live { display: inline-flex; align-items: center; gap: var(--sp-6); }
.hb-live-dot { width: 7px; height: 7px; border-radius: 50%; display: inline-block; background: var(--el-color-success); }
.hb-live.is-loading .hb-live-dot { background: var(--el-color-warning); animation: hb-pulse 1.4s ease-in-out infinite; }
.hb-live.is-empty .hb-live-dot { background: var(--el-text-color-placeholder); }
.hb-live.is-error .hb-live-dot { background: var(--el-color-danger); }
@keyframes hb-pulse { 50% { opacity: .35; } }
.hb-head-tools { display: flex; align-items: center; gap: var(--sp-10); flex-wrap: wrap; }

/* 异常提示条 */
.hb-notice {
  display: flex; align-items: center; gap: var(--sp-8); flex: none;
  padding: var(--sp-8) var(--sp-12); border-radius: var(--el-border-radius-base);
  font-size: var(--el-font-size-extra-small);
}
.hb-notice.is-warn { background: var(--el-color-warning-light-9); color: var(--el-color-warning-dark-2); }
.hb-notice.is-err { background: var(--el-color-danger-light-9); color: var(--el-color-danger-dark-2); }
.hb-notice-act { margin-left: auto; border: none; background: transparent; font: inherit; font-weight: var(--fw-semibold); color: inherit; text-decoration: underline; cursor: pointer; }

/* ── P0 核心指标 ── */
.hb-metrics { display: grid; grid-template-columns: repeat(4, minmax(0, 1fr)); gap: var(--sp-12); flex: none; }
.hb-metric {
  display: flex; flex-direction: column; align-items: flex-start; gap: var(--sp-6);
  padding: var(--sp-14) var(--sp-16); min-width: 0;
  border: var(--bw) solid var(--el-border-color-lighter); border-radius: var(--r-modal);
  background: var(--el-bg-color); box-shadow: 0 1px 2px rgba(16,24,40,.04);
  font: inherit; color: inherit; text-align: left; cursor: pointer;
  transition: border-color var(--dur-base), box-shadow var(--dur-base), transform var(--dur-base);
}
.hb-metric:hover { border-color: color-mix(in srgb, var(--c-brand) 35%, transparent); box-shadow: 0 4px 14px rgba(16,24,40,.06); transform: translateY(-1px); }
.hb-metric:focus-visible { outline: none; border-color: var(--c-brand); box-shadow: var(--ring-brand); }
.hb-metric-main { border-color: color-mix(in srgb, var(--c-brand) 35%, transparent); background: linear-gradient(130deg, var(--c-brand-soft), var(--el-bg-color) 72%); }
.hb-metric.is-bad { border-color: color-mix(in srgb, var(--el-color-danger) 30%, transparent); background: linear-gradient(130deg, var(--el-color-danger-light-9), var(--el-bg-color) 72%); }
.hb-m-label { display: inline-flex; align-items: center; gap: var(--sp-4); font-size: var(--el-font-size-extra-small); color: var(--el-text-color-secondary); }
.hb-metric-main .hb-m-label { color: var(--c-brand-dark); font-weight: var(--fw-semibold); }
.hb-m-val { font-size: 28px; line-height: 1.15; font-weight: var(--fw-bold); color: var(--el-text-color-primary); font-variant-numeric: tabular-nums; }
.hb-metric-main .hb-m-val { color: var(--c-brand); }
.hb-metric.is-bad .hb-m-val { color: var(--el-color-danger); }
.hb-metric.is-warn .hb-m-val { color: var(--el-color-warning); }
.hb-m-val small { font-size: var(--el-font-size-extra-small); font-weight: var(--fw-regular); color: var(--el-text-color-secondary); }
.hb-m-foot { font-size: 11px; color: var(--el-text-color-secondary); line-height: var(--lh-normal); font-variant-numeric: tabular-nums; }

/* ── 通用卡片 ── */
.hb-card {
  display: flex; flex-direction: column; gap: var(--sp-12); min-width: 0;
  padding: var(--sp-16); border: var(--bw) solid var(--el-border-color-lighter);
  border-radius: var(--r-modal); background: var(--el-bg-color); box-shadow: 0 1px 2px rgba(16,24,40,.04);
}
.hb-card-hd { display: flex; align-items: center; justify-content: space-between; gap: var(--sp-12); }
.hb-sec-title { min-width: 0; }
.hb-sec-title h2 { margin: 0; font-size: var(--el-font-size-large); font-weight: var(--fw-bold); line-height: var(--lh-tight); color: var(--el-text-color-primary); }
.hb-sec-title p { margin: var(--sp-2) 0 0; font-size: var(--el-font-size-extra-small); color: var(--el-text-color-secondary); }
.hb-link {
  display: inline-flex; align-items: center; gap: var(--sp-4); flex: none;
  border: none; background: transparent; padding: var(--sp-4) 0;
  font: inherit; font-size: var(--el-font-size-extra-small); color: var(--c-brand-dark); cursor: pointer;
}
.hb-link:hover { text-decoration: underline; }
.hb-link:focus-visible { outline: 2px solid var(--c-brand); outline-offset: 2px; border-radius: var(--sp-2); }

/* ── 站点巡检表 ── */
.hb-table-wrap { overflow-x: auto; }
.hb-table { width: 100%; border-collapse: collapse; font-size: var(--el-font-size-extra-small); font-variant-numeric: tabular-nums; }
.hb-table th {
  padding: var(--sp-8) var(--sp-10); text-align: right; white-space: nowrap;
  font-weight: var(--fw-semibold); color: var(--el-text-color-secondary);
  background: var(--el-fill-color-lighter); border-bottom: var(--bw) solid var(--el-border-color-lighter);
}
.hb-table th:first-child { text-align: left; }
.hb-table td { padding: var(--sp-10); text-align: right; border-bottom: var(--bw) solid var(--el-border-color-lighter); color: var(--el-text-color-regular); }
.hb-table td.num { font-weight: var(--fw-medium); color: var(--el-text-color-primary); }
.hb-table td.is-bad, .hb-m-foot .is-bad, .hb-m-val .is-bad, .hb-std-kpis b.is-bad, .hb-std-row b.is-bad { color: var(--el-color-danger); }
.hb-table td.is-warn, .hb-m-val .is-warn, .hb-std-kpis b.is-warn, .hb-std-row b.is-warn { color: var(--el-color-warning); }
.hb-tr { cursor: pointer; transition: background var(--dur-fast); }
.hb-tr:hover { background: var(--el-fill-color-light); }
.hb-tr:focus-visible { outline: 2px solid var(--c-brand); outline-offset: -2px; }
.hb-tr.is-risk { background: color-mix(in srgb, var(--el-color-danger) 3%, transparent); }
.hb-td-name { text-align: left !important; font-weight: var(--fw-semibold); color: var(--el-text-color-primary) !important; white-space: nowrap; }
.hb-risk-dot { display: inline-block; width: 6px; height: 6px; border-radius: 50%; margin-right: var(--sp-8); vertical-align: middle; background: var(--el-color-success); }
.hb-risk-dot.is-bad { background: var(--el-color-danger); }
.hb-weather { display: inline-block; padding: 1px var(--sp-8); border-radius: var(--r-pill); font-size: 11px; white-space: nowrap; background: var(--el-fill-color-light); color: var(--el-text-color-regular); }
.hb-weather.is-normal { background: var(--el-color-success-light-9); color: var(--el-color-success); }
.hb-weather.is-light { background: var(--el-color-info-light-9); color: var(--el-color-info); }
.hb-weather.is-moderate { background: var(--el-color-warning-light-9); color: var(--el-color-warning); }
.hb-weather.is-severe { background: var(--el-color-danger-light-9); color: var(--el-color-danger); }
.hb-footnote { margin: 0; font-size: 11px; color: var(--el-text-color-placeholder); line-height: var(--lh-normal); }
.hb-empty {
  display: flex; flex-direction: column; align-items: center; justify-content: center; gap: var(--sp-6);
  padding: var(--sp-28) var(--sp-12); border: var(--bw) dashed var(--el-border-color-lighter);
  border-radius: var(--el-border-radius-base); color: var(--el-text-color-secondary); font-size: var(--el-font-size-small);
}
.hb-empty-sm { padding: var(--sp-16); }
.hb-empty small { font-size: 11px; }

/* ── 下半区 ── */
.hb-grid { display: grid; grid-template-columns: minmax(0, 1.2fr) minmax(300px, 1fr); gap: var(--sp-12); flex: none; }
.hb-std-kpis { display: grid; grid-template-columns: repeat(5, minmax(0, 1fr)); gap: var(--sp-8); }
.hb-std-kpis > div {
  display: flex; flex-direction: column; gap: var(--sp-4);
  padding: var(--sp-10); border-radius: var(--el-border-radius-base); background: var(--el-fill-color-lighter);
}
.hb-std-kpis span { font-size: 11px; color: var(--el-text-color-secondary); white-space: nowrap; }
.hb-std-kpis b { font-size: var(--el-font-size-large); color: var(--el-text-color-primary); font-variant-numeric: tabular-nums; }
.hb-std-list { display: flex; flex-direction: column; gap: var(--sp-8); }
.hb-std-row { display: flex; align-items: center; gap: var(--sp-10); font-size: var(--el-font-size-extra-small); cursor: pointer; }
.hb-std-name { flex: none; width: 96px; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; color: var(--el-text-color-regular); }
.hb-std-bar { flex: 1; height: 6px; border-radius: var(--r-pill); background: var(--el-fill-color); overflow: hidden; }
.hb-std-bar i { display: block; height: 100%; border-radius: var(--r-pill); background: var(--c-brand); }
.hb-std-bar i.is-bad { background: var(--el-color-danger); }
.hb-std-bar i.is-warn { background: var(--el-color-warning); }
.hb-std-row b { flex: none; min-width: 48px; text-align: right; font-variant-numeric: tabular-nums; }
.hb-std-cnt { flex: none; min-width: 52px; text-align: right; font-size: 11px; color: var(--el-text-color-secondary); font-variant-numeric: tabular-nums; }

/* 执行与链路 */
.hb-auto {
  padding: var(--sp-10) var(--sp-12); border-radius: var(--el-border-radius-base);
  background: var(--c-brand-soft); font-size: var(--el-font-size-extra-small);
  display: flex; flex-direction: column; gap: var(--sp-4); font-variant-numeric: tabular-nums;
}
.hb-auto-top { display: flex; align-items: center; justify-content: space-between; gap: var(--sp-8); flex-wrap: wrap; }
.hb-auto-top span { color: var(--c-brand-dark); font-weight: var(--fw-semibold); }
.hb-auto-top b { color: var(--el-text-color-primary); }
.hb-auto-top b.is-bad { color: var(--el-color-danger); }
.hb-auto small { font-size: 11px; color: var(--el-text-color-secondary); }
.hb-runs { display: flex; flex-direction: column; gap: var(--sp-4); padding-top: var(--sp-8); border-top: var(--bw) solid var(--el-border-color-lighter); }
.hb-runs-hd { display: flex; align-items: center; justify-content: space-between; font-size: var(--el-font-size-extra-small); font-weight: var(--fw-semibold); color: var(--el-text-color-secondary); }
.hb-run-row {
  display: flex; align-items: center; gap: var(--sp-8); width: 100%;
  padding: var(--sp-6); border: none; border-radius: var(--el-border-radius-base);
  background: transparent; font: inherit; text-align: left; cursor: pointer;
}
.hb-run-row:hover { background: var(--el-fill-color-light); }
.hb-run-tag { flex: none; min-width: 48px; text-align: center; padding: 1px var(--sp-6); border-radius: var(--r-pill); font-size: 11px; font-weight: var(--fw-semibold); }
.hb-run-tag.is-success { color: var(--el-color-success); background: var(--el-color-success-light-9); }
.hb-run-tag.is-danger { color: var(--el-color-danger); background: var(--el-color-danger-light-9); }
.hb-run-tag.is-warning { color: var(--el-color-warning); background: var(--el-color-warning-light-9); }
.hb-run-tag.is-info { color: var(--el-text-color-secondary); background: var(--el-fill-color-light); }
.hb-run-name { flex: 1; min-width: 0; font-size: var(--el-font-size-extra-small); overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.hb-run-meta { flex: none; font-size: 11px; color: var(--el-text-color-secondary); font-variant-numeric: tabular-nums; }

/* ── 骨架屏 ── */
.hb-skeleton { display: flex; flex-direction: column; gap: var(--sp-12); }
.hb-sk-row { display: grid; grid-template-columns: repeat(4, minmax(0, 1fr)); gap: var(--sp-12); }
.hb-sk-card { height: 108px; border-radius: var(--r-modal); }
.hb-sk-panel { height: 260px; border-radius: var(--r-modal); }
.hb-sk-card, .hb-sk-panel {
  background: linear-gradient(90deg, var(--el-fill-color-light) 25%, var(--el-fill-color-lighter) 50%, var(--el-fill-color-light) 75%);
  background-size: 200% 100%; animation: hb-shimmer 1.4s ease-in-out infinite;
}
@keyframes hb-shimmer { 0% { background-position: 200% 0; } 100% { background-position: -200% 0; } }

/* ── 响应式（断点沿用 tokens.css 登记表：1080 / 900 / 680 / 560） ── */
@media (max-width: 1080px) {
  .hb-metrics { grid-template-columns: repeat(2, minmax(0, 1fr)); }
  .hb-grid { grid-template-columns: minmax(0, 1fr); }
}
@media (max-width: 900px) {
  .hb { padding: var(--sp-12); gap: var(--sp-12); }
  .hb-std-kpis { grid-template-columns: repeat(3, minmax(0, 1fr)); }
}
@media (max-width: 680px) {
  .hb-sk-row { grid-template-columns: repeat(2, minmax(0, 1fr)); }
}
@media (max-width: 560px) {
  .hb { padding: var(--sp-8); }
  .hb-head { padding: var(--sp-12); }
  .hb-title { font-size: 19px; }
  .hb-metrics { grid-template-columns: minmax(0, 1fr); }
  .hb-card { padding: var(--sp-12); }
  .hb-std-kpis { grid-template-columns: repeat(2, minmax(0, 1fr)); }
  .hb-std-name { width: 72px; }
}
@media (prefers-reduced-motion: reduce) {
  .hb-live.is-loading .hb-live-dot, .hb-sk-card, .hb-sk-panel { animation: none; }
  .hb-metric, .hb-tr { transition: none; }
}
</style>
