import { computed, onMounted, onUnmounted, ref, watch } from 'vue';
import { ElMessage } from 'element-plus';
import { fetchTeams, fetchAssessmentStation, fetchAssessmentRefresh, fetchRefreshCooldown, markRefreshCooldown, fetchAssessmentTeams, fetchServiceQualityTargets, fetchAssessmentAutoConfig, saveAssessmentAutoConfig } from '@shared/api/dashboards.js';
import { useAuthStore } from '@shared/stores/auth.js';
import { WEATHER_KEY_BY_NAME } from '@shared/dicts/weather.js';
import { useRouter } from 'vue-router';
import { num, pct, cardFmt, rateSort, fmtRate, fmtMin, scoreBelowFull, weatherSeverityRank, weatherTagType, weatherRank, weatherSort, fmtRatio, adverseRatioCls, measureTextWidth, targetCls, todayYmd } from './service-quality-helpers.js';

/**
 * 服务质量看板共享数据层（实时与历史视图共用）：
 * 站点目录/目标线、SSE 订阅、服务端权威时钟与冷却、自动刷新调度、读盘/刷新、
 * 聚合指标、下钻映射。所有业务口径与 Python 计算层保持一致，表现层不得另算。
 */
export default function useServiceQualityData(props) {
  const router = useRouter();
  const auth = useAuthStore();
  // v-perm 只能作用于原生 DOM；ElPopover 根节点是 Fragment，指令会被 Vue 忽略并告警。
  // 这里用与 v-perm 完全相同的权限口径做 v-if 门控：无权限时不创建组件，而非事后删 DOM。
  const canAutoRefresh = computed(() => auth.hasPerm('data:auto-refresh'));

  /* 违规运单下钻：点击实时监控某站点的违规计数，跳转到「违规处罚」看板（实时 tab）并按
     站点 + 违规分类/类型 + 成立状态 筛选逐单明细。
     映射以 services/compute/analytics/domains/assessment/violations.py 的计数口径为准：
       · 投诉/差评/索赔/物流责取消 → 违规分类 精确相等（COMPLAIN/BAD_REVIEW/CLAIM/CANCEL）
       · 提前点送达 → 违规类型 1039（提前点送达（索赔））
       · 虚假报备商户出餐慢取消 → 违规类型 1004（违规取消，含虚假报备，看板可按违规原因手筛）
       · 高比单物流责取消 → 违规分类 CANCEL（处罚看板无「高比单」字段，仅能落到取消大类）
     T8超时 / 高比单T8超时 是订单口径（非处罚明细），无对应处罚记录，改为下钻到「配送超时」看板·运单明细。 */
  const DRILL = {
    complaint:                   { cat: 'COMPLAIN' },  // 投诉 → 违规分类 COMPLAIN
    bad_review:                  { cat: 'BAD_REVIEW' }, // 差评 → 违规分类 BAD_REVIEW
    claim:                       { cat: 'CLAIM' },     // 索赔 → 违规分类 CLAIM（餐货损）
    cancel_liable:               { cat: 'CANCEL' },    // 物流责取消 → 违规分类 CANCEL
    gaobi_cancel_liable:         { cat: 'CANCEL' },    // 高比单物流责取消 → 违规分类 CANCEL（无法再按高比单细分）
    early_delivered:             { type: '1039' },     // 提前点送达 → 违规类型 1039（提前点送达（索赔））
    false_report_slow_unfinished: { type: '1004' },     // 虚假报备商户出餐慢取消 → 违规类型 1004（违规取消）
  };
  function drillTo(row, metric) {
    const d = DRILL[metric];
    if (!d || num(row[metric]) === 0) return;
    // 历史模式下钻 → 违规处罚「月累计」页签 + 传入日期区间（看历史明细）；
    // 实时模式仍走「实时」页签（原行为）。
    const q = { status: '10' };
    if (row.team_name) q.site = row.team_name;
    if (isHistory.value) {
      q.tab = 'monthly';
      q.start = rangeStart();
      q.end = rangeEnd();
    } else {
      q.tab = 'realtime';
    }
    if (d.cat) q.cat = d.cat;
    if (d.type) q.type = d.type;
    router.push({ name: 'unsatisfied', query: q });
  }
  // T8超时 / 高比单T8超时：订单口径指标，下钻到「配送超时」看板的运单明细页
  // （配送超时看板只存 T8 超时单明细，故 tt=gaobi 仅用于高比单子集的二次过滤）
  function drillTimeout(row, metric) {
    if (num(row[metric]) === 0) return;
    const q = { tab: 'order' };
    if (row.team_id != null && row.team_id !== '') q.team = row.team_id;
    if (metric === 'gaobi_order') q.tt = 'gaobi';
    router.push({ name: 'timeout', query: q });
  }


  const teams = ref([]);
  const teamSel = ref('__all__');
  const filterOpen = ref(false);
  const metricView = ref('score'); // 表格指标分组：得分 / 达成 / 订单
  /* 展示站点配置：teamsCfg = 已配置展示的站点 id；未配置任何站点时回落全部（teamOptions 兜底）。 */
  const teamsCfg = ref([]);
  const teamsLoadError = ref('');
  const teamsCfgLoadError = ref('');
  const teamOptions = computed(() =>
    teams.value.filter((t) => !teamsCfg.value.length || teamsCfg.value.includes(String(t.id)))
  );
  function currentTeamIds() {
    return teamSel.value === '__all__'
      ? teamOptions.value.map((t) => t.id)
      : [teamSel.value];
  }
  function emptyTeamIdsMessage() {
    const parts = [
      `站点目录 ${teams.value.length} 个`,
      `展示配置 ${teamsCfg.value.length} 个`,
      `交集 ${teamOptions.value.length} 个`,
    ];
    if (teamsLoadError.value) parts.push(`站点目录读取失败：${teamsLoadError.value}`);
    if (teamsCfgLoadError.value) parts.push(`展示配置读取失败：${teamsCfgLoadError.value}`);
    return `站点列表为空：${parts.join('；')}。请检查 /api/teams 和 /api/assessment/teams`;
  }
  const rows = ref([]);          // 有数据的站点行（已过滤 need_refresh）
  const loading = ref(false);
  /* loading 改为「引用计数」：手动刷新（load）与等待新数据循环（waitForFresh，也可由 SSE 回读单独发起）
     是两个互相独立、可能并发的生命期，各自 beginLoad/endLoad，计数归零才熄灭动画。
     早先用单一的 refreshing 布尔量决定是否收尾，只要有一个无关的循环在跑，
     load 的 finally 就会跳过复位，把动画永远留在屏幕上。 */
  let loaders = 0;
  function beginLoad() { loaders += 1; loading.value = true; }
  function endLoad() { loaders = Math.max(0, loaders - 1); if (loaders === 0) loading.value = false; }
  const loaded = ref(false);
  const attempted = ref(0);      // 本次实际请求的站点数
  const lastUpdated = ref('');   // 最近一次成功取数时间（YYYY-MM-DD HH:MM:SS，北京时间）

  /* —— 自动刷新：SSE 推送优先，断开时回退前端定时取数 —— */
  // 初始安全默认值；页面加载时会读服务端持久化配置（fetchAssessmentAutoConfig）覆盖为「上次设置」。
  const autoRefresh = ref(true);
  const intervalSec = ref(600);
  const intervalPopoverVisible = ref(false);
  const refreshChipText = computed(() => (
    autoRefresh.value ? `自动 · ${intervalSec.value / 60} 分钟` : '手动 · 已关闭'
  ));
  /* 一个 radio 组同时表达「关闭 / 间隔」；写回时复用 onAutoToggle 的冷却与持久化逻辑。 */
  const refreshMode = computed({
    get: () => (autoRefresh.value ? String(intervalSec.value) : 'off'),
    set: (v) => {
      intervalPopoverVisible.value = false;
      if (v === 'off') {
        void onAutoToggle(false);
      } else {
        intervalSec.value = Number(v);
        void onAutoToggle(true);
      }
    },
  });
  const countdown = ref(0);     // 距下次取数的 ETA（SSE 在线=服务端 next_fetch_at；离线=前端回退轮询时刻）
  let pollTimer = null;          // 前端回退取数定时器（仅 SSE 断开时使用）
  let tickTimer = null;          // 统一读秒 tick（按绝对到期时刻重算，避免本地自减漂移）
  let serverClockSkew = 0;       // 服务端时钟 - 浏览器时钟（ms），用于把服务端绝对时刻换算到浏览器时钟
  let cooldownUntil = 0;         // 手动冷却到期时刻（浏览器时钟 epoch ms）
  let nextFetchAt = 0;           // 下次自动取数时刻（浏览器时钟 epoch ms）

  const sseConnected = ref(false);
  let es = null;                 // EventSource 实例
  let rbTimer = null;            // SSE「updated」防抖回读
  let rbPendingAt = 0;           // 待消费的 updated 服务端时戳（取其中最新的一条）
  let refreshCycleActive = false; // fetch 从发起到读盘结束：期间 SSE 回读不另起循环，时戳留给当前循环消费
  let refreshing = false;        // waitForFresh 循环进行中

  /** 'YYYY-MM-DD HH:MM:SS'（北京时间）→ epoch ms；无法解析返回 NaN。
      与服务端 Date.now()（真 epoch）同一时刻轴，可直接相减比较新旧。 */
  function beijingMs(s) {
    if (typeof s !== 'string' || !s) return NaN;
    const m = /^(\d{4})-(\d{2})-(\d{2})[ T](\d{2}):(\d{2}):(\d{2})/.exec(s);
    if (!m) return NaN;
    return Date.UTC(+m[1], +m[2] - 1, +m[3], +m[4] - 8, +m[5], +m[6]);
  }
  /* 事件时戳在「两路落库之后、推送之前」打点，而 fetched_at 记的是落库时刻，
     两者相差一次入库事务 + 缓存失效回调的耗时（1400 条运单实测约 2~3 秒）。
     两者都是服务端时钟，容差取 15s 足以吸收这段固定偏差与 SSE 传输延迟，
     避免把「刚推来的就是最新数据」误判成陈旧而白等一轮。 */
  const FRESH_TOLERANCE_MS = 15000;

  /** 手动刷新已经读到该事件对应的数据时，连同未触发的防抖定时器一起清掉。
      否则定时器 600ms 后用 sinceMs=0 再拉起 waitForFresh，会把 loading 空转到 45s。 */
  function clearSseReadback() {
    if (rbTimer) { clearTimeout(rbTimer); rbTimer = null; }
    rbPendingAt = 0;
  }

  /**
   * SSE「updated」到达：防抖后回读，并把该事件的服务端时戳带给等待循环。
   *
   * 为什么必须带时戳：手动刷新自己也会「先取数 → 再等新数据」，它在收尾时已经把
   * lastUpdated 推到了本次数据的 fetched_at。若回读仍按「等到比 lastUpdated 更新」为
   * 唯一出口，就会在手动刷新刚结束的瞬间（防抖 600ms 后 refreshing 已复位）又拉起一个
   * 永远等不到结果的循环，空转到 deadline —— 表现即「手动刷新一直卡在 loading」。
   * 有了时戳，循环一旦发现手上数据已不比该事件旧，就立即收尾。
   */
  function scheduleReadback(at = 0) {
    rbPendingAt = Math.max(rbPendingAt, Number(at) || 0);
    if (rbTimer) clearTimeout(rbTimer);
    rbTimer = setTimeout(() => {
      rbTimer = null;
      // 刷新循环或取数周期进行中：时戳留在 rbPendingAt，由 waitForFresh 每轮读取并消费。
      if (refreshing || refreshCycleActive) return;
      const sinceMs = rbPendingAt;
      // 时戳已被本次刷新自己消费（见 clearSseReadback）：别再起一个没有事件可等的空循环。
      if (!sinceMs) return;
      rbPendingAt = 0;
      void waitForFresh(lastUpdated.value || null, sinceMs);
    }, 600);
  }
  /** 订阅实时监控 SSE（/api/assessment-fetch/stream）：取数完成 → 服务端推 updated → 前端回读并校准读秒。 */
  function initSse() {
    if (es) return;
    // withCredentials: 同源（vite 5173 → proxy → 8787，cookie 按 localhost 域共享）携带会话 Cookie，
    // 否则 EventSource 默认不带凭据，会被全局 AccessGuard 拒成 401，SSE 永远连不上。
    es = new EventSource('/api/assessment-fetch/stream', { withCredentials: true });
    es.onopen = () => {
      sseConnected.value = true;
      void syncStatus(); // 连接建立即按服务端权威时钟/调度状态校准读秒
      applyPoll();
    };
    es.onerror = () => { sseConnected.value = false; applyPoll(); };
    es.onmessage = (ev) => {
      let p = {};
      try { p = JSON.parse(ev.data); } catch { /* ignore */ }
      if (p && p.type === 'updated') {
        // SSE 事件携带服务端权威的 cooldown / auto 状态：按绝对到期时刻校准两个读秒，
        // 不再从「取数完成」时刻把 ETA 重置为 intervalSec（后端实际以取数开始时刻计时）。
        applyCooldownStatus(p.cooldown || { server_time_ms: p.server_time_ms });
        if (p.auto) applyAutoStatus(p.auto);
        else { nextFetchAt = Date.now() + intervalSec.value * 1000; renderTick(); }
        scheduleReadback(p.at);
      }
    };
  }

  /* —— 读秒：以服务端权威时钟与绝对到期时刻为准 ——
     后端手动冷却按持久化的 last_manual_refresh_ms + 60s 计算，自动调度按
     lastFetch + intervalSec 计算。前端若用 setInterval 每秒自减，浏览器后台节流、
     请求 RTT、刷新耗时超过前端超时都会让读秒与后端脱节。这里统一保存绝对到期时刻，
     每次 tick 用 Date.now() 重算，并在关键时机向后端校准。 */
  const cooldownRemaining = ref(0); // 距可再次手动刷新的剩余秒数（≥0，由 cooldownUntil 推导）

  function syncServerClock(serverTimeMs) {
    if (typeof serverTimeMs !== 'number' || !Number.isFinite(serverTimeMs)) return;
    serverClockSkew = serverTimeMs - Date.now();
  }
  function applyCooldownStatus(s) {
    if (!s) return;
    syncServerClock(s.server_time_ms);
    let until = 0;
    if (Number.isFinite(Number(s.cooldown_until_ms)) && Number(s.cooldown_until_ms) > 0) {
      until = Number(s.cooldown_until_ms) - serverClockSkew;
    } else if (Number.isFinite(Number(s.remaining_sec)) && Number(s.remaining_sec) > 0) {
      until = Date.now() + Number(s.remaining_sec) * 1000;
    }
    // 后端刷新在途时冷却可能已归零，但仍有 retry_after_sec：保证按钮继续读秒
    if (Number.isFinite(Number(s.retry_after_sec)) && Number(s.retry_after_sec) > 0) {
      until = Math.max(until, Date.now() + Number(s.retry_after_sec) * 1000);
    }
    cooldownUntil = Math.max(0, until);
    renderTick();
  }
  function applyAutoStatus(ac) {
    if (!ac) return;
    syncServerClock(ac.server_time_ms);
    if (typeof ac.enabled === 'boolean') autoRefresh.value = ac.enabled;
    if (ac.intervalSec) intervalSec.value = ac.intervalSec;
    nextFetchAt = Number.isFinite(Number(ac.next_fetch_at)) && Number(ac.next_fetch_at) > 0
      ? Number(ac.next_fetch_at) - serverClockSkew
      : 0;
    renderTick();
  }
  function renderTick() {
    cooldownRemaining.value = cooldownUntil > 0
      ? Math.max(0, Math.ceil((cooldownUntil - Date.now()) / 1000))
      : 0;
    countdown.value = nextFetchAt > 0
      ? Math.max(0, Math.ceil((nextFetchAt - Date.now()) / 1000))
      : (autoRefresh.value && sseConnected.value ? 0 : intervalSec.value);
  }
  function startTick() {
    stopTick();
    renderTick();
    tickTimer = setInterval(renderTick, 500);
  }
  function stopTick() {
    if (tickTimer) { clearInterval(tickTimer); tickTimer = null; }
  }
  /** 拉取后端权威状态（冷却 + 自动调度）校准两个读秒；只 GET，不回写配置。 */
  async function syncStatus() {
    const [cooldown, auto] = await Promise.all([
      fetchRefreshCooldown().catch(() => null),
      fetchAssessmentAutoConfig().catch(() => null),
    ]);
    applyCooldownStatus(cooldown);
    if (auto) applyAutoStatus(auto);
  }

  function stopPoll() {
    if (pollTimer) { clearInterval(pollTimer); pollTimer = null; }
    nextFetchAt = 0;
    renderTick();
  }
  /** 前端回退取数定时器（仅 SSE 断开时启用，保持旧行为）。 */
  function startLegacyPoll() {
    stopPoll();
    const schedule = () => {
      // ETA 对齐下一次本地轮询的触发时刻
      nextFetchAt = Date.now() + intervalSec.value * 1000;
      renderTick();
    };
    schedule();
    pollTimer = setInterval(() => {
      schedule();
      void load(true, true, false);
    }, intervalSec.value * 1000);
  }

  // 把当前开关 + 间隔显式推到服务端（服务端持久化，重启不丢；单一真相源，前端不再用 localStorage）。
  function pushConfig() {
    return saveAssessmentAutoConfig({
      enabled: autoRefresh.value,
      intervalSec: intervalSec.value,
    }).then((ac) => {
      // setConfig 会把 lastFetch 归零并立即触发一轮取数，用响应里的 next_fetch_at 校准读秒
      applyAutoStatus(ac);
    }).catch(() => {
      ElMessage.warning('自动刷新配置保存失败，刷新页面后可能恢复旧设置');
    });
  }
  /**
   * 统一调度自动刷新：
   *   · SSE 在线 → 服务端按服务端配置定时取数并推送「updated」，前端按 next_fetch_at 跑 ETA；
   *   · SSE 断开 → 回退前端定时取数（旧行为），保证仍有数据。
   * 注意：本函数只管定时器，不向服务端回写配置（避免在重连时用前端可能过期的旧值覆盖服务端持久化值）。
   */
  function applyPoll() {
    stopPoll();
    // 关闭自动刷新后，无论 SSE 在线与否都不得再起定时器/取数循环（冷却读秒由常驻 tick 维持）。
    if (!autoRefresh.value) return;
    if (sseConnected.value) {
      // 权威 ETA 由 syncStatus / SSE updated 下发；未就绪前显示 0，不盲显 intervalSec
      renderTick();
    } else {
      startLegacyPoll();
    }
  }
  async function onAutoToggle(on) {
    autoRefresh.value = on; // 开关已移除，这里自行维护状态（原先由 el-switch 的 v-model 更新）
    if (!on) {
      // 从自动切回手动：默认进入 1 分钟冷却，避免刚切回就手动重算；后端落盘保证刷新页面也不失效
      try {
        const s = await markRefreshCooldown();
        applyCooldownStatus(s && s.remaining_sec != null ? s : { remaining_sec: 60 });
      } catch (e) {
        applyCooldownStatus({ remaining_sec: 60 });
      }
    }
    await pushConfig(); // 等 POST 返回后端最新调度状态再起定时器，避免 GET/POST 竞态覆盖
    applyPoll();
  }

  // 是否「全站无落盘数据」：由 station 响应顶层 data_status==='no_data' 判定，
  // 而非 rows 是否为空——否则会把「所选站点当天真实 0 单」误判成「没落盘」而错弹提示。
  const noData = ref(false);
  const noDataNote = ref('');
  // 读取/计算出错态：与「未落盘(no_data)」区分，避免把「计算报错」误显示成「没数据」。
  const hasError = ref(false);
  const errorMsg = ref('');
  const needRefresh = computed(() => loaded.value && attempted.value > 0 && noData.value);
  const dataNote = computed(() => {
    const p = rows.value.find((x) => x.data_status === 'partial');
    return p ? p.data_note || '' : '';
  });
  /* 本次刷新「部分失败」提示（两路取数只要一路失败就置位，成功或未取数时清空）。
     运单那路失败 → 订单类指标整行不可用（站点行不展示），违规指标是上一次成功数据；
     违规那路失败 → 违规类指标显示「—」，订单类指标是上一次成功数据。
     两者都失败 → 看板基本无可展示数据。提示必须常驻，不能只弹一次性 toast
     （自动轮询时用户根本看不到 toast，会以为看板就是当前数据）。 */
  const refreshNote = ref('');

  /* 聚合比率：全精度计算，不做任何四舍五入。
     展示精度统一由 fmtRate 决定（T8准时率最多 2 位小数，不满意率/物流妥投率最多 3 位），
     后端落库与排序也始终用全精度 —— 这里若预 round 到 1 位，卡片就会少显示一位
     （如 97.65% 被压成 97.6%），与「最多 N 位」的口径不符。 */

  const agg = computed(() => {
    const r = rows.value;
    const pushed = r.reduce((a, x) => a + num(x.pushed_order_volume), 0);
    const completed = r.reduce((a, x) => a + num(x.delivery_completed), 0);
    const t8 = r.reduce((a, x) => a + num(x.t8_timeout), 0);
    const complaint = r.reduce((a, x) => a + num(x.complaint), 0);
    const bad = r.reduce((a, x) => a + num(x.bad_review), 0);
    const claim = r.reduce((a, x) => a + num(x.claim), 0);
    const cancel = r.reduce((a, x) => a + num(x.cancel_liable), 0);
    const early = r.reduce((a, x) => a + num(x.early_delivered), 0);
    return {
      pushed, completed, t8, complaint, bad, claim, cancel, early,
      ontime: pct(completed - t8, completed),
      unsat: pct(complaint * 5 + bad * 5 + claim, pushed),
      fulfill: pct(completed, completed + cancel + early * 2),
    };
  });

  /* KPI 卡片数据（供 el-statistic 渲染）。
     el-statistic 的 value 只接受 Number，故无数据时传 0、由 formatter 输出「—」（none 标记）。 */
  const cards = computed(() => {
    const zeroCls = (v) => (v != null && Number(v) === 0 ? 'is-zero' : '');
    const mk = (label, raw, digits, cls, delta = '') => ({
      label,
      value: raw == null ? 0 : raw,
      none: raw == null,
      digits,
      suffix: digits > 0 ? '%' : '',
      cls: cls || '',
      delta,
      deltaCls: '',
    });
    return [
      mk('推配送单量', agg.value.pushed, 0),
      mk('配送完成单', agg.value.completed, 0),
      mk('T8超时单', agg.value.t8, 0),
      mk('投诉', agg.value.complaint, 0, zeroCls(agg.value.complaint)),
      mk('差评', agg.value.bad, 0, zeroCls(agg.value.bad)),
      mk('索赔', agg.value.claim, 0, zeroCls(agg.value.claim)),
      mk('物流责取消', agg.value.cancel, 0, zeroCls(agg.value.cancel)),
      mk('提前点送达', agg.value.early, 0, zeroCls(agg.value.early)),
    ];
  });

  /* 分组列的字段名与表头：分组行由后端在每行回出 group_key / group_label。 */
  const groupColumnLabel = computed(() => ({ month: '月份', day: '日期', layer: '分层' }[props.groupBy] || '分组'));
  const groupColumnProp = computed(() => (props.groupBy === 'day' ? 'stat_date' : 'group_key'));

  /* 日达成表格的日期分层文案（后端 date_type：weekday=周中 / weekend=周末）。 */
  function dateTypeText(row) {
    if (!row || !row.date_type) return '—';
    return row.date_type === 'weekend' ? '周末' : '周中';
  }

  const teamNameMinWidth = computed(() => {
    let max = 0;
    for (const r of (rows.value || [])) {
      const w = measureTextWidth(String(r.team_name || ''));
      if (w > max) max = w;
    }
    return Math.max(120, Math.ceil(max) + 28);
  });
  /* ── 分层目标（考核设置：日期类型 × 天气）前端取数 ───────────────────────────
     表格列用后端随行返回的命中目标线(row.*_tiers)；顶部卡片是全站/多站聚合值，
     后端不按聚合算目标，故前端持有一份目标配置自行取格比较。
     天气键以后端随行返回的 row.weather_key 为准（与 board.py weather_key 一致）。 */
  const sqTargets = ref(null);      // targets[metric][date_type][weather] = {tierKey: 阈值}
  const sqDateOverrides = ref({});  // 特殊日期覆盖表 { 'YYYY-MM-DD': 'weekday'|'weekend' }
  const sqTierScores = ref({});     // 档位→得分映射（按考核项 {metric: {tierKey: score}}；__all__ 为旧共享形态回落）
  /* 旧缓存行无 weather_key 时的固定标签映射回落（默认四级；字典见 @shared/dicts/weather.js） */
  const WEATHER_KEY_MAP = WEATHER_KEY_BY_NAME;
  /* 日型：周六/周日 → weekend，其余 weekday；再套特殊日期覆盖表（与后端 resolve_date_type 一致） */
  function resolveDateType(dateStr) {
    const ov = sqDateOverrides.value[dateStr];
    if (ov === 'weekday' || ov === 'weekend') return ov;
    const d = new Date(`${dateStr}T00:00:00Z`);
    return d.getUTCDay() >= 6 ? 'weekend' : 'weekday';
  }
  /* 取某指标在 (日型, 天气) 下的三档阈值；缺维度回落代表格（与后端 metric_tiers 一致） */
  function metricTiers(metric, dateType, weather) {
    const m = sqTargets.value && sqTargets.value[metric];
    if (!m) return null;
    const dt = m[dateType] || m.weekday;
    if (!dt) return null;
    return dt[weather] || dt.normal || null;
  }
  /* 聚合卡片所用天气档位：所展示站点中的最严档位。
     聚合值混合了各站订单，只要有站点处于更差天气，就按更宽松的目标评，
     避免把恶天订单按正常天目标过严评判（各站同城同日，通常档位一致）。 */
  function worstWeatherKey() {
    let w = 'normal';
    let wr = weatherSeverityRank(w);
    for (const r of rows.value) {
      const k = r.weather_key || WEATHER_KEY_MAP[String(r.weather_level || '')];
      const kr = weatherSeverityRank(k);
      if (k && kr > wr) { w = k; wr = kr; }
    }
    return w;
  }

  /* 昨天（北京时间 T-1）：看板默认展示昨日已完结的考核（较今日实时更稳定）。 */
  function yesterYmd() {
    return new Date(Date.now() + 8 * 3600 * 1000 - 24 * 3600 * 1000).toISOString().slice(0, 10);
  }

  /* ── 日期选择（实时 / 历史）────────────────────────────────────────────
     dateRange = [start, end]（YYYY-MM-DD，el-date-picker value-format 直出字符串）。
     默认 [今天, 今天] = 实时模式（SSE / 自动刷新可用）；
     选历史区间或过去单日 = 历史模式（只读：禁用刷新与轮询，标注「历史数据」）。 */
  const dateRange = ref(props.initialMode === 'history' ? [yesterYmd(), yesterYmd()] : [todayYmd(), todayYmd()]);
  function rangeStart() {
    const v = dateRange.value && dateRange.value[0];
    return v || todayYmd();
  }
  function rangeEnd() {
    const v = dateRange.value && dateRange.value[1];
    return v || todayYmd();
  }
  /* 实时模式：选中区间末日==今天且为单日；其余（历史区间 / 过去单日）为历史模式。 */
  const isHistory = computed(() => !(rangeStart() === rangeEnd() && rangeEnd() === todayYmd()));
  // 历史模式的按钮只是只读提示，不要求 data:refresh；实时刷新才受该权限码约束。
  const refreshPerm = computed(() => (isHistory.value ? 'view' : 'data:refresh'));
  const rangeLabel = computed(() => (rangeStart() === rangeEnd() ? rangeStart() : `${rangeStart()} ~ ${rangeEnd()}`));

  /* 筛选按钮摘要：不展开也能看到当前站点/日期；非默认值时按钮高亮。 */
  const hasActiveFilter = computed(() => teamSel.value !== '__all__' || isHistory.value);
  const filterSummary = computed(() => {
    const site = teamSel.value === '__all__'
      ? '全部站点'
      : (teamOptions.value.find((t) => String(t.id) === String(teamSel.value))?.name || '站点');
    return `${site} · ${isHistory.value ? rangeLabel.value : '今天'}`;
  });
  function resetFilter() {
    const def = props.initialMode === 'history' ? [yesterYmd(), yesterYmd()] : [todayYmd(), todayYmd()];
    const cur = dateRange.value || [];
    const dateChanged = cur[0] !== def[0] || cur[1] !== def[1];
    const teamChanged = teamSel.value !== '__all__';
    teamSel.value = '__all__';
    if (dateChanged) {
      dateRange.value = def; // 由 watch(dateRange) 统一重载，避免重复请求
    } else if (teamChanged) {
      void load(false, false, false);
    }
  }

  /* 把北京时间 YYYY-MM-DD 转成浏览器本地 Date，保证 value-format 得到的仍是该 YYYY-MM-DD；
     不能直接用 new Date()（本地“今天”在非东八区会与 todayYmd() 差一天）。 */
  function ymdDate(ymd) {
    const [y, m, d] = String(ymd).split('-').map(Number);
    return new Date(y, m - 1, d);
  }
  /* 日期选择器快捷项（Element Plus shortcuts 的 value 返回 Date/Date[]，经 value-format 归一为字符串）。 */
  const dateShortcuts = [
    { text: '今天', value: () => { const t = ymdDate(todayYmd()); return [t, t]; } },
    { text: '近 7 天', value: () => { const e = ymdDate(todayYmd()); const s = ymdDate(todayYmd()); s.setDate(s.getDate() - 6); return [s, e]; } },
    { text: '近 30 天', value: () => { const e = ymdDate(todayYmd()); const s = ymdDate(todayYmd()); s.setDate(s.getDate() - 29); return [s, e]; } },
  ];
  /* 不允许选未来日期（考核数据只可能落在北京时间今天及以前）。 */
  function disableFutureDate(time) {
    const y = time.getFullYear();
    const m = String(time.getMonth() + 1).padStart(2, '0');
    const d = String(time.getDate()).padStart(2, '0');
    return `${y}-${m}-${d}` > todayYmd();
  }

  /* 分层目标配置按所选区间「末日所在月份」取（历史模式下用历史月份的目标线）。 */
  async function loadSqTargets(month) {
    try {
      const sq = await fetchServiceQualityTargets(month);
      if (sq && sq.ok) {
        sqTargets.value = sq.targets || null;
        sqDateOverrides.value = sq.date_overrides || {};
        // 档位→得分映射（按考核项 {metric: {tierKey: score}}）；后端缺省回落默认三档。
        // 兼容旧形态：数组（历史全员共用一份）→ 存到 __all__ 供所有指标回落。
        const tIn = sq.tiers || {};
        const toMap = (list) => Object.fromEntries((list || []).map((t) => [t.key, Number(t.score)]));
        if (Array.isArray(tIn)) {
          sqTierScores.value = { __all__: toMap(tIn) };
        } else if (tIn && typeof tIn === 'object') {
          sqTierScores.value = Object.fromEntries(
            Object.entries(tIn).map(([m, list]) => [m, toMap(list)]),
          );
        }
      }
    } catch (e) { /* ignore：目标配置不可用时卡片不着色 */ }
  }

  /* 历史区间「无明细数据」提示（区别于实时的未落盘 no_data）。 */
  const periodNote = ref('');

  /** 休眠 ms 毫秒（手动刷新轮询等待用）。 */
  const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

  /**
   * 把 /api/assessment/station 响应应用到表格状态：过滤展示行、无数据提示、更新时间。
   * 抽出来供「手动刷新轮询」与「普通读盘」共用，避免两处重复同一套过滤/错误判定逻辑。
   */
  function applyStationRows(resp, history) {
    let isNoData = false;
    let noDataNoteText = '';
    const good = [];
    if (resp && resp.ok && Array.isArray(resp.rows)) {
      // 顶层 data_status==='no_data' 判定「全站未落盘」，避免把「当天真实 0 单」误判为「没数据」。
      if (resp.data_status === 'no_data') {
        isNoData = true;
        if (resp.data_note) noDataNoteText = resp.data_note;
      }
      // 历史区间无明细（尚未落库）：只读提示，不触发取数。
      if (history && resp.data_status === 'empty' && resp.data_note) {
        periodNote.value = resp.data_note;
      }
      for (const row of resp.rows) {
        if (!row) continue;
        // 推配送单量为 0 的站点前端不展示（后端仍照常计算）；其余站点正常展示
        if (num(row.pushed_order_volume) === 0) continue;
        good.push(row);
      }
    } else if (resp && resp.ok === false) {
      // 计算层返回 200 但 ok:false（计算报错）：显式错误态，区别于「未落盘」。
      hasError.value = true;
      errorMsg.value = (resp.error && (resp.error.message || resp.error)) || '考核数据计算出错，请稍后重试';
    }
    rows.value = good;
    noData.value = isNoData;
    noDataNote.value = noDataNoteText;
    // 注意：不再于此处更新「更新时间」。lastUpdated 只在「确认真实新数据已就绪」时
    // （load 单次读盘 / waitForFresh 收尾）才更新，避免刷新期间时间先行变动而数字未变。
  }

  /**
   * 「等待新数据就绪」循环：轮询 /api/assessment/station，满足任一出口即收尾。
   *
   * 两个出口缺一不可：
   *  1) 读到比 beforeFa 更新的 fetched_at（手动刷新场景：取数前记下的旧时间戳）；
   *  2) 读到的数据已不比触发本循环的 SSE 事件（sinceMs）旧 —— 说明推来的这批数据
   *     已经在手上，再等「比它更新」只会空转到 deadline。
   *     缺了出口 2，手动刷新刚把 lastUpdated 推新，600ms 后 SSE 回读又会拉起一个
   *     永远等不到结果的循环，把 loading 一直挂在屏幕上（本次修复的核心问题）。
   *
   * 之所以首次命中即可收尾：后端在「两路（违规+运单）均落盘 + 缓存失效」后才发 updated
   * （自动刷新 refreshAll 是 Promise.all 后单次 emit；手动刷新 load 也 await 两路完成才进循环），
   * 故此时数据已是两路齐全的完整结果，无需再等「连续稳定」。
   * 期间 loading 由引用计数维持为真、lastUpdated 不变——绝不在真实数据就绪前收起动画或让时间先行变动。
   */
  function waitForFresh(beforeFa, sinceMs = 0, didRefresh = false) {
    const ids = currentTeamIds();
    if (!ids.length) {
      hasError.value = true;
      errorMsg.value = emptyTeamIdsMessage();
      loaded.value = true;
      return Promise.resolve();
    }
    refreshing = true;
    beginLoad();
    const start = rangeStart();
    const end = rangeEnd();
    const beforeMs = beijingMs(beforeFa);
    let finalResp = null;
    let freshest = null;
    const deadline = Date.now() + 45000;
    const run = async () => {
      while (Date.now() < deadline) {
        const r = await fetchAssessmentStation({ teams: ids, start, end, groupBy: props.groupBy }).catch(() => null);
        finalResp = r;
        if (r && r.ok) applyStationRows(r, false); // 渐进展示，但不在此更新更新时间
        const faMs = beijingMs(r && r.fetched_at);
        // 每轮都取「调用方传入 + 期间新增」的最新事件时戳，避免刷新中到达的 SSE 被丢掉。
        const eventMs = Math.max(sinceMs, rbPendingAt);
        const targetMs = eventMs > 0 ? eventMs - FRESH_TOLERANCE_MS : 0;
        // 出口 2：数据已追上触发本循环的取数事件 → 本次推来的数据已在手上。
        const caughtUp = targetMs > 0 && faMs >= targetMs;
        // 出口 1：读到比刷新前更新的数据（无法解析时间戳时退化为「有值即可」）。
        const newer = Number.isFinite(faMs) && !(Number.isFinite(beforeMs) && faMs <= beforeMs);
        if (caughtUp || newer) {
          freshest = r.fetched_at;
          if (rbPendingAt <= eventMs) clearSseReadback(); // 连防抖定时器一起清，避免随后空转
          break; // 立即收尾（数据与动画/时间同步）
        }
        if (Date.now() < deadline) await sleep(3000);
      }
      // 仅在确认真实新数据（比刷新前新 / 已追上本次事件）时更新「更新时间」，杜绝时间先行变动。
      if (freshest) lastUpdated.value = freshest;
      // 全程没拿到过一次有效响应（网络/超时/5xx）：给常驻提示，而不是静默熄灭动画了事。
      if (!finalResp && !refreshNote.value) {
        refreshNote.value = '等待考核数据更新超时，请稍后重试或联系管理员排查计算服务';
      } else if (didRefresh && !freshest && !refreshNote.value) {
        // 前端取数成功（至少一路 ok）却 45s 内 fetched_at 始终没推进：说明落库 / 缓存失效 /
        // 重算没有真正生效（区别于「数据本就没变」—— 成功写库必刷新 created_at，fetched_at 必推进）。
        // 之前这里会静默收尾，表现即「点刷新不更新、也不报错」。
        refreshNote.value = '已发起刷新，但考核计算结果 45s 内未更新：可能落库 / 缓存失效 / 计算服务异常，请检查服务器';
      }
    };
    return run().finally(() => {
      refreshing = false;
      loaded.value = true;
      endLoad();
    });
  }

  async function load(silent = false, fetch = false, manual = false) {
    beginLoad();
    // 每次加载先清掉上一次的「未落盘 / 出错」态，避免旧提示残留。
    hasError.value = false;
    errorMsg.value = '';
    noData.value = false;
    periodNote.value = '';
    refreshNote.value = ''; // 上次刷新失败提示不得残留到换站点/换日期后的只读加载
    const history = isHistory.value;
    const start = rangeStart();
    const end = rangeEnd();
    const ids = currentTeamIds();
    attempted.value = ids.length;
    if (!ids.length) {
      hasError.value = true;
      errorMsg.value = emptyTeamIdsMessage();
      rows.value = [];
      if (!silent) ElMessage.error(errorMsg.value);
      loaded.value = true;
      endLoad();
      return;
    }
    let didRefresh = false;
    try {
      // 取数触发条件（fetch）：手动刷新（manual=true）与自动轮询都要「取数 + 计算」；
      // 仅页面加载（fetch=false）只读已落盘数据并重新计算，不触发取数。
      // 历史模式为只读：绝不触发取数（fetch 被忽略），只按区间读历史库重算。
      if (fetch && !history) {
        refreshCycleActive = true; // SSE 事件先攒着，交给本次刷新的 waitForFresh 消费
        // 统一刷新端点：一次请求完成违规 + 运单两路；后端单次冷却占用、单次缓存失效/SSE 广播，
        // 根治「违规被冷却拦下但运单已刷新」的半刷新状态。manual=false 的自动轮询不受冷却限制。
        const combined = await fetchAssessmentRefresh({ teams: ids, date: todayYmd(), manual }).catch((e) => {
          if (!silent) ElMessage.warning('考核数据刷新失败：' + (e?.message || e));
          // 请求超时/网络失败时后端可能仍在取数并随后写冷却：立即校准一次，
          // 后端完成后 SSE updated 还会带最新 cooldown 再校准，读秒始终跟随后端。
          void fetchRefreshCooldown().then(applyCooldownStatus).catch(() => {});
          return null;
        });
        const cooldownPart = combined && combined.cooldown
          ? { ok: false, cooldown: true, remaining_sec: combined.remaining_sec, error: combined.error }
          : null;
        const violationRes = cooldownPart || (combined && combined.violation) || null;
        const deliveryRes = cooldownPart || (combined && combined.delivery) || null;
        // 任一路失败都要常驻提示：否则成功那一路的新数据会和失败那一路的旧数据/空数据
        // 混在一起展示，用户无从判断哪些数字是本次的、哪些是历史的。
        // 冷却中（cooldown）不算失败 —— 那一路本次压根没发起取数，盘上数据就是最新有效数据。
        // 请求本身抛错（超时/网络/5xx）时 catch 已把该路置为 null，同样算失败：
        // 否则那一路的失败会被静默吞掉，看板一路刷新不出数却没有任何常驻提示。
        const failed = (res) =>
          res == null || (res.cooldown !== true && res.ok !== true);
        const vFail = failed(violationRes);
        const dFail = failed(deliveryRes);
        const vErr = (violationRes && violationRes.error) || '';
        const dErr = (deliveryRes && deliveryRes.error) || '';
        if (vFail && dFail) {
          refreshNote.value = `本次刷新两路取数都失败（违规${vErr ? '：' + vErr : ''}；运单${dErr ? '：' + dErr : ''}），看板无可展示数据，请稍后重试`;
        } else if (vFail) {
          refreshNote.value = `违规处罚明细本次拉取失败${vErr ? '：' + vErr : ''}，投诉/差评/索赔等违规指标显示「—」，订单类指标仍为上一次成功拉取的数据`;
        } else if (dFail) {
          refreshNote.value = `运单明细本次拉取失败${dErr ? '：' + dErr : ''}，订单类指标暂不展示（站点行不显示），违规类指标仍为上一次成功拉取的数据`;
        } else {
          refreshNote.value = '';
        }
        // 冷却权威状态由服务端放在统一刷新响应的【顶层】（manual=true 必定下发）：
        // status 含 cooldown_until_ms / server_time_ms，冷却拒绝时还有 retry_after_sec。
        // 以服务端绝对到期时刻为准，本次刷新成功即可立刻进入读秒，且不与后端漂移。
        const cdStatus = combined && (combined.status || (combined.cooldown ? combined : null));
        if (cdStatus) applyCooldownStatus(cdStatus);
        else if (combined && combined.retry_after_sec != null) applyCooldownStatus(combined);
        didRefresh = (violationRes && violationRes.ok) || (deliveryRes && deliveryRes.ok);
      }
      // 刷新端点返回时：两路已落盘 + 缓存已失效 + SSE 已发，单次读盘就是完整新数据。
      // 不再走 waitForFresh 的 45s 循环 —— 它自己清掉时戳后，600ms 的 SSE 防抖定时器
      // 仍会用 sinceMs=0 再起一个空循环，表现即「数据闪一下又转 10 多秒」。
      // refreshCycleActive 在本函数 finally 前一直为真，期间到达的 SSE 只会攒着，随后统一清掉。
      const resp = await fetchAssessmentStation({ teams: ids, start, end, groupBy: props.groupBy }).catch((e) => {
        // 请求层异常（网络/超时/5xx）：显式进入错误态，不再静默吞成「空表」或误判「未落盘」。
        hasError.value = true;
        errorMsg.value = (e && e.message) || '读取考核数据失败（网络或超时），请稍后重试';
        return null;
      });
      if (resp) applyStationRows(resp, history);
      if (!history && resp && resp.ok && resp.fetched_at) lastUpdated.value = resp.fetched_at;
      // 本次刷新已回读到新数据：连同未触发的 SSE 防抖定时器一起清掉，杜绝二次转圈。
      if (manual && fetch && !history && didRefresh) clearSseReadback();
    } catch (e) {
      if (!silent) ElMessage.error(e.message || '加载失败');
      if (!silent) rows.value = [];
    } finally {
      // 动画按引用计数收尾：本函数自己 beginLoad 的那一份必定在这里归还，
      // 与「是否有别的等待循环在跑」无关 —— 早先依赖 refreshing 判定，
      // 一个无关的 SSE 回读循环就能让本次加载的动画永不熄灭。
      loaded.value = true;
      refreshCycleActive = false;
      endLoad();
      // 不在 load 结束时重置 countdown：ETA 由服务端 next_fetch_at（或前端回退轮询时刻）驱动，
      // 任何本地读盘/刷新都不改变后端调度时钟。
    }
  }

  /** 页面从后台回到前台时按后端权威时钟校准读秒（后台标签页定时器会被浏览器节流）。 */
  function onVisibilityChange() {
    if (document.visibilityState === 'visible' && !isHistory.value) void syncStatus();
  }

  onMounted(async () => {
    startTick(); // 常驻读秒 tick：按绝对到期时刻重算冷却与 ETA
    // 四项初始化互不依赖：并行拉取，避免串行 await 拖慢首屏。
    await Promise.all([
      fetchTeams().then((t) => { teams.value = (t && t.teams) || []; teamsLoadError.value = ''; })
        .catch((e) => { teamsLoadError.value = (e && e.message) || '站点目录接口失败'; }),
      fetchAssessmentTeams().then((tc) => { teamsCfg.value = (tc && tc.teams) || []; teamsCfgLoadError.value = ''; })
        .catch((e) => { teamsCfgLoadError.value = (e && e.message) || '展示配置接口失败'; }),
      loadSqTargets(rangeEnd().slice(0, 7)),
      syncStatus(),
    ]);
    // 页面加载即读盘展示：fetch=false 只读盘重算，不触发取数；未落盘时由信息栏引导刷新或自动取数兜底。
    await load(false, false, false);
    if (!isHistory.value) { initSse(); applyPoll(); }
    document.addEventListener('visibilitychange', onVisibilityChange);
  });

  /* 日期切换：按新区间末日所在月份重取目标线；历史模式停掉实时轮询/SSE，实时模式恢复；随后重载。 */
  watch(dateRange, () => {
    void loadSqTargets(rangeEnd().slice(0, 7));
    intervalPopoverVisible.value = false; // 历史模式下该入口被卸载，回来时不要自动弹开
    if (isHistory.value) {
      stopPoll();
      if (es) { es.close(); es = null; }
      sseConnected.value = false;
    } else {
      if (!es) initSse();
      applyPoll();
      void syncStatus();
    }
    load(false, false, false);
  });

  /* 历史 tab 切换：只改分组粒度，不重置站点/日期筛选，重新只读取数。 */
  watch(() => props.groupBy, () => { void load(false, false, false); });

  onUnmounted(() => {
    if (es) { es.close(); es = null; }
    if (rbTimer) { clearTimeout(rbTimer); rbTimer = null; }
    document.removeEventListener('visibilitychange', onVisibilityChange);
    stopPoll();
    stopTick();
  });
  return {
    canAutoRefresh, drillTo, drillTimeout,
    teams, teamSel, filterOpen, metricView, teamsCfg, teamsLoadError, teamsCfgLoadError,
    teamOptions, currentTeamIds, emptyTeamIdsMessage,
    rows, loading, loaded, attempted, lastUpdated,
    autoRefresh, intervalSec, intervalPopoverVisible, refreshChipText, refreshMode,
    countdown, sseConnected, cooldownRemaining,
    noData, noDataNote, hasError, errorMsg, needRefresh, dataNote, refreshNote,
    agg, cards, groupColumnLabel, groupColumnProp, dateTypeText, teamNameMinWidth,
    sqTargets, sqDateOverrides, sqTierScores, WEATHER_KEY_MAP,
    resolveDateType, metricTiers, worstWeatherKey,
    dateRange, rangeStart, rangeEnd, isHistory, refreshPerm, rangeLabel,
    hasActiveFilter, filterSummary, resetFilter, dateShortcuts, disableFutureDate,
    loadSqTargets, periodNote, load, onAutoToggle, applyPoll, initSse, stopPoll,
  };
}
