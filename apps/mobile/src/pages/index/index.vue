<template>
  <view class="m-screen workbench">
    <AuthGate>
      <scroll-view
        class="m-scroll"
        scroll-y
        refresher-enabled
        :refresher-triggered="pulling"
        refresher-background="#fff3ec"
        :scroll-top="scrollTop"
        @scroll="onScroll"
        @refresherrefresh="onPullRefresh"
      >
        <!-- 顶部区：身份与场景 ---- 明确「谁在看、看哪天、数据是否新鲜」 -->
        <view class="hero">
          <view class="hero-row">
            <view class="identity">
              <view class="avatar">{{ avatarChar }}</view>
              <view class="identity-txt">
                <view class="greeting">{{ greeting }}，{{ displayName }}</view>
                <view class="identity-sub">{{ roleLabel }} · {{ todayLabel }}</view>
              </view>
            </view>
            <view class="hero-actions">
              <view class="icon-btn" aria-label="消息" @click="go('msg')">
                <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9">
                  <path d="M18 8a6 6 0 1 0-12 0c0 7-3 7-3 9h18c0-2-3-2-3-9" stroke-linecap="round"/>
                  <path d="M10.3 21a2 2 0 0 0 3.4 0" stroke-linecap="round"/>
                </svg>
                <view v-if="unreadCount" class="icon-badge">{{ unreadCount }}</view>
              </view>
              <view class="icon-btn" :class="{ spinning: pulling }" aria-label="刷新" @click="refreshAll">
                <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9">
                  <path d="M20 11a8 8 0 1 0-2.3 6.1" stroke-linecap="round"/>
                  <path d="M20 4.5V11h-6.5" stroke-linecap="round" stroke-linejoin="round"/>
                </svg>
              </view>
            </view>
          </view>

          <view class="hero-title">今日概览</view>
          <view class="hero-status">
            <view class="live-dot" :class="{ loading: snapshotState === 'loading' }"></view>
            <text>{{ statusText }}</text>
            <text class="sep">·</text>
            <text>{{ monitorUpdated ? '更新 ' + shortTime(monitorUpdated) : '等待数据' }}</text>
            <text v-if="snapshotState === 'error'" class="status-err">读取失败，下拉重试</text>
          </view>
        </view>

        <!-- P0 数据概览：三个关键指标，一屏可见、点击直达对应看板视图 -->
        <view class="metrics">
          <view
            v-for="m in metrics"
            :key="m.key"
            class="metric"
            :class="{ warn: m.warn }"
            @click="openMonitor(m.view)"
          >
            <view class="metric-top">
              <text class="metric-label">{{ m.label }}</text>
              <svg class="metric-arrow" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2"><path d="m9 6 6 6-6 6" stroke-linecap="round" stroke-linejoin="round"/></svg>
            </view>
            <view class="metric-value">{{ m.value }}</view>
            <view class="metric-foot">{{ m.hint }}</view>
          </view>
        </view>

        <view class="view-strip">
          <view v-for="v in monitorViews" :key="v.key" class="view-chip" @click="openMonitor(v.key)">{{ v.label }}</view>
        </view>

        <!-- 改密提醒：仅未改密时出现，属于阻断性提示，置于核心操作之前 -->
        <wd-notice-bar
          v-if="auth.mustChange"
          class="must-change"
          text="初始密码尚未修改，部分功能不可用。请先在桌面端个人中心完成改密。"
          type="warning"
        />

        <!-- P0 行动区：待办优先级最高，默认 2 条、可展开，空态与加载态独立呈现 -->
        <view class="section">
          <view class="section-head">
            <view class="sh-left">
              <text class="section-title">待你处理</text>
              <text v-if="todos.length" class="count-pill">{{ todos.length }}</text>
            </view>
            <text v-if="todos.length > 2" class="sh-link" @click="todosExpanded = !todosExpanded">
              {{ todosExpanded ? '收起' : '查看全部' }} ›
            </text>
          </view>

          <view v-if="snapshotState === 'loading' && !loadedOnce" class="todo-loading">
            <view class="sk-line"></view><view class="sk-line short"></view>
            <view class="sk-line"></view><view class="sk-line short"></view>
          </view>

          <view v-else-if="!visibleTodos.length" class="empty-inline">
            <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.6">
              <circle cx="12" cy="12" r="9"/><path d="m8.5 12.2 2.4 2.4 4.8-5" stroke-linecap="round" stroke-linejoin="round"/>
            </svg>
            <text>暂无待办，当前没有需要你处理的事项</text>
          </view>

          <view v-else class="todo-list">
            <view
              v-for="t in visibleTodos"
              :key="t.id"
              class="todo"
              :class="t.level"
              @click="onTodo(t)"
            >
              <view class="todo-ico"><ListIcon :name="t.icon" /></view>
              <view class="todo-main">
                <view class="todo-title">{{ t.title }}</view>
                <view class="todo-sub">{{ t.sub }}</view>
              </view>
              <text class="todo-tag" :class="t.level">{{ t.tag }}</text>
              <svg class="todo-arrow" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2"><path d="m9 6 6 6-6 6" stroke-linecap="round" stroke-linejoin="round"/></svg>
            </view>
          </view>
        </view>

        <!-- P1 快捷入口：按权限收敛，默认只露出最高频的 4 个入口 -->
        <view class="section">
          <view class="section-head">
            <text class="section-title">快捷入口</text>
            <text class="sh-sub">常用操作一步直达</text>
          </view>
          <view class="quick-grid">
            <view v-for="q in visibleQuick" :key="q.key" class="quick" @click="onQuick(q)">
              <view class="quick-ico" :style="{ background: q.bg, color: q.color }">
                <ListIcon :name="q.icon" />
                <view v-if="q.badge" class="quick-badge">{{ q.badge }}</view>
              </view>
              <text class="quick-label">{{ q.label }}</text>
            </view>
          </view>
          <view v-if="allowedQuick.length > 4" class="more-quick" @click="quickExpanded = !quickExpanded">
            {{ quickExpanded ? '收起入口' : '更多入口' }} <text class="caret" :class="{ open: quickExpanded }">›</text>
          </view>
        </view>

        <!-- P1 消息预览：工作台内给出摘要，完整列表仍在消息 tab -->
        <view class="section">
          <view class="section-head">
            <text class="section-title">最新消息</text>
            <text class="sh-link" @click="go('msg')">全部消息 ›</text>
          </view>
          <view v-if="messages.length" class="msg-preview">
            <view v-for="(m, i) in messages" :key="m.id" class="msg-row" :class="{ first: i === 0 }" @click="openMessage(m)">
              <view class="msg-ico"><ListIcon :name="m.icon" /></view>
              <view class="msg-main">
                <view class="msg-title">{{ m.title }}</view>
                <view class="msg-meta">{{ m.sub }}</view>
              </view>
              <view v-if="m.unread" class="msg-dot"></view>
            </view>
          </view>
          <view v-else class="empty-inline small">暂无新消息</view>
        </view>

        <view class="footnote">指标口径与桌面版一致 · 数据来自风神考核看板</view>
        <view class="bottom-space" />
      </scroll-view>
    </AuthGate>

    <AppTabBar current="home" />
    <wd-toast />
  </view>
</template>

<script setup>
import { computed, ref, watch } from 'vue';
import { onShow } from '@dcloudio/uni-app';
import { useToast } from 'wot-design-uni';
import { useAuthStore } from '@shared/stores/auth.js';
import { useTabStateStore } from '../../stores/tab-state.js';
import { fetchAssessmentStation } from '../../api/monitor.js';
import AppTabBar from '../../components/AppTabBar.vue';
import AuthGate from '../../components/AuthGate.vue';
import ListIcon from '../../components/ListIcon.vue';

const auth = useAuthStore();
const tabState = useTabStateStore();
const toastApi = useToast();
function toast(msg) { toastApi.show(msg); }

const scrollTop = ref(tabState.getScroll('home'));
function onScroll(e) { tabState.setScroll('home', e.detail.scrollTop); }

/* ── 身份与场景 ─────────────────────────────────────────────────────── */
const displayName = computed(() => auth.name || auth.user || '用户');
const avatarChar = computed(() => (String(displayName.value).charAt(0) || 'A').toUpperCase());
const roleLabel = computed(() => ({
  admin: '管理员', station: '站长', manager: '主管', staff: '成员',
}[auth.role] || auth.role || '成员'));
const greeting = computed(() => {
  const h = new Date().getHours();
  if (h < 6) return '夜深了';
  if (h < 11) return '早上好';
  if (h < 14) return '中午好';
  if (h < 18) return '下午好';
  return '晚上好';
});
const todayLabel = computed(() => {
  const d = new Date();
  const week = ['日', '一', '二', '三', '四', '五', '六'][d.getDay()];
  return `${d.getMonth() + 1}月${d.getDate()}日 周${week}`;
});

/* ── P0 数据概览：只读今日已落盘快照，点击直达完整看板 ──────────────── */
const monitorStats = ref({ pushed: '—', t8: '—', violation: '—' });
const monitorUpdated = ref('');
const snapshotState = ref('idle'); // idle | loading | ok | empty | error
const statusText = computed(() => ({
  idle: '实时快照', loading: '正在更新', ok: '实时快照', empty: '尚无数据', error: '读取失败',
}[snapshotState.value]));
let lastPreviewAt = 0;
function num(x) { const n = Number(x); return Number.isFinite(n) ? n : 0; }
function shortTime(s) { return s ? String(s).slice(5, 16).replace('T', ' ') : ''; }

async function loadMonitorPreview({ force = false } = {}) {
  if (!auth.authenticated) return;
  if (!force && Date.now() - lastPreviewAt < 3000) return;
  lastPreviewAt = Date.now();
  snapshotState.value = 'loading';
  const today = new Date(Date.now() + 8 * 3600 * 1000).toISOString().slice(0, 10);
  try {
    const resp = await fetchAssessmentStation({ start: today, end: today });
    if (!resp || !resp.ok || !Array.isArray(resp.rows)) {
      snapshotState.value = 'error';
      return;
    }
    const active = resp.rows.filter((r) => r && num(r.pushed_order_volume) > 0);
    const sum = (key) => active.reduce((a, r) => a + num(r[key]), 0);
    monitorStats.value = {
      pushed: sum('pushed_order_volume'),
      t8: sum('t8_timeout'),
      violation: sum('complaint') + sum('bad_review') + sum('claim'),
    };
    if (resp.fetched_at) monitorUpdated.value = resp.fetched_at;
    snapshotState.value = resp.data_status === 'no_data' ? 'empty' : 'ok';
  } catch (e) {
    // 预览失败不阻断其他模块：保留上次数值并明确提示可重试。
    snapshotState.value = 'error';
  } finally {
    loadedOnce.value = true;
  }
}
const loadedOnce = ref(false);

const metrics = computed(() => [
  { key: 'pushed', label: '推配送单量', value: monitorStats.value.pushed, hint: '今日累计', view: 'score' },
  { key: 't8', label: 'T8 超时单', value: monitorStats.value.t8, hint: '需关注', view: 'rate', warn: num(monitorStats.value.t8) > 0 },
  { key: 'violation', label: '违规单', value: monitorStats.value.violation, hint: '投诉+差评+索赔', view: 'order', warn: num(monitorStats.value.violation) > 0 },
]);
const monitorViews = [
  { key: 'score', label: '得分' }, { key: 'rate', label: '达成' }, { key: 'order', label: '违规' },
];
function openMonitor(view) { uni.navigateTo({ url: '/pages/monitor/index?view=' + view }); }

/* ── P0 待办与 P1 消息（演示数据；结构预留给真实接口） ───────────────── */
const todos = ref([
  { id: 1, icon: 'appeal', title: '2 条违规申诉待处理', sub: '截止今天 18:00', tag: '紧急', level: 'danger', action: '演示' },
  { id: 2, icon: 'health', title: '3 人健康证 7 日内到期', sub: '需通知复审', tag: '提醒', level: 'warn', action: '演示' },
  { id: 3, icon: 'task', title: '昨日运营报表待导出', sub: '数据已就绪', tag: '待办', level: 'info', action: '演示' },
  { id: 4, icon: 'attendance', title: '午高峰 2 人缺勤待确认', sub: '黄江镇站', tag: '待确认', level: 'warn', action: '演示' },
]);
const todosExpanded = ref(false);
const visibleTodos = computed(() => (todosExpanded.value ? todos.value : todos.value.slice(0, 2)));
function onTodo(t) {
  if (t.icon === 'attendance') { go('att'); return; }
  toast(t.title + '（' + t.action + '）');
}

const messages = ref([
  { id: 1, icon: 'notice', title: '站长通知 · 午高峰运力调整', sub: '10:02 · 点击查看', unread: true },
  { id: 2, icon: 'bell', title: '系统提醒 · 2 条申诉即将超时', sub: '09:30 · 请尽快处理', unread: true },
]);
const unreadCount = computed(() => messages.value.filter((m) => m.unread).length);
function openMessage(m) {
  const hit = messages.value.find((x) => x.id === m.id);
  if (hit) hit.unread = false;
  go('msg');
}

/* ── P1 快捷入口：按权限收敛，admin / 有配置权限才看到管理类入口 ─────── */
const allQuick = [
  { key: 'monitor', label: '监控看板', icon: 'chart', bg: 'var(--brand-50)', color: 'var(--brand-600)', route: 'monitor' },
  { key: 'task', label: '任务中心', icon: 'task', bg: 'var(--info-bg)', color: 'var(--info)', route: 'task' },
  { key: 'att', label: '考勤', icon: 'attendance', bg: 'var(--ok-bg)', color: 'var(--ok)', route: 'att' },
  { key: 'msg', label: '消息', icon: 'bell', bg: 'var(--warn-bg)', color: 'var(--warn)', route: 'msg', badge: 2 },
  { key: 'export', label: '报表导出', icon: 'export', bg: '#f3eefb', color: '#7a5aa8', demo: '报表导出' },
  { key: 'staff', label: '站点人员', icon: 'calendar', bg: '#eef8f6', color: '#2c8c84', perm: 'config:write', demo: '站点与人员' },
  { key: 'setting', label: '系统设置', icon: 'setting', bg: '#f5f0ea', color: 'var(--ink-500)', perm: 'config:write', demo: '系统设置' },
];
const allowedQuick = computed(() => allQuick.filter((q) => !q.perm || auth.hasPerm(q.perm)));
const quickExpanded = ref(false);
const visibleQuick = computed(() => (quickExpanded.value ? allowedQuick.value : allowedQuick.value.slice(0, 4)));
function onQuick(q) {
  if (q.route === 'monitor') { openMonitor('score'); return; }
  if (q.route) { go(q.route); return; }
  toast((q.demo || q.label) + '（演示）');
}
function go(key) { uni.redirectTo({ url: `/pages/${key}/index` }); }

/* ── 刷新：下拉或点击图标，仅重取快照，不改动其他模块状态 ───────────── */
const pulling = ref(false);
async function refreshAll() {
  if (pulling.value) return;
  pulling.value = true;
  await loadMonitorPreview({ force: true });
  pulling.value = false;
  toast(snapshotState.value === 'error' ? '刷新失败，请稍后重试' : '已刷新');
}
async function onPullRefresh() { await refreshAll(); }

onShow(loadMonitorPreview);
watch(() => auth.authenticated, (ok) => { if (ok) loadMonitorPreview(); });
</script>

<style scoped>
.workbench { background: var(--paper); }

/* 顶部区 ---------------------------------------------------------- */
.hero {
  padding: calc(52px + env(safe-area-inset-top, 0px)) 20px 40px;
  background:
    radial-gradient(340px 220px at 110% -30%, rgba(255,255,255,.22) 0%, transparent 60%),
    linear-gradient(145deg, var(--brand-500) 0%, var(--brand-600) 88%);
  color: #fff; border-bottom-right-radius: 28px;
  position: relative; overflow: hidden;
}
.hero::after {
  content: 'A'; position: absolute; right: 8px; top: -32px;
  font-size: 124px; font-weight: 800; font-style: italic;
  color: rgba(255,255,255,.09); line-height: 1; pointer-events: none;
}
.hero-row, .hero-title, .hero-status { position: relative; z-index: 1; }
.hero-row { display: flex; align-items: center; justify-content: space-between; gap: 10px; }
.identity { display: flex; align-items: center; gap: 11px; min-width: 0; }
.avatar {
  width: 42px; height: 42px; border-radius: 14px; flex-shrink: 0;
  background: rgba(255,255,255,.94); color: var(--brand-600);
  font-size: 18px; font-weight: 800; display: grid; place-items: center;
}
.identity-txt { min-width: 0; }
.greeting { font-size: 15px; font-weight: 700; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.identity-sub { margin-top: 3px; font-size: 11px; color: rgba(255,255,255,.8); }
.hero-actions { display: flex; gap: 8px; flex-shrink: 0; }
.icon-btn {
  position: relative; width: 36px; height: 36px; border-radius: 12px;
  display: grid; place-items: center; color: #fff;
  background: rgba(255,255,255,.18); border: 1px solid rgba(255,255,255,.34);
}
.icon-btn svg { width: 18px; height: 18px; }
.icon-btn:active { background: rgba(255,255,255,.34); }
.icon-btn.spinning svg { animation: spin 1s linear infinite; }
.icon-badge {
  position: absolute; top: -5px; right: -5px; min-width: 16px; height: 16px;
  padding: 0 4px; box-sizing: content-box; border-radius: 999px;
  background: var(--danger); color: #fff; border: 2px solid #fff;
  font-size: 10px; font-weight: 700; line-height: 16px; text-align: center;
}
.hero-title { margin-top: 18px; font-size: 26px; font-weight: 800; letter-spacing: .01em; }
.hero-status { display: flex; align-items: center; gap: 6px; flex-wrap: wrap; margin-top: 7px; font-size: 11.5px; color: rgba(255,255,255,.9); }
.live-dot { width: 7px; height: 7px; border-radius: 50%; background: #a8f0b8; box-shadow: 0 0 0 3px rgba(168,240,184,.22); flex-shrink: 0; }
.live-dot.loading { animation: pulse 1s ease-in-out infinite; }
.sep { opacity: .55; }
.status-err { color: #ffe1a8; }
@keyframes spin { to { transform: rotate(360deg); } }
@keyframes pulse { 50% { opacity: .3; } }

/* 核心指标 -------------------------------------------------------- */
.metrics { display: flex; gap: 10px; margin: -26px 20px 0; position: relative; z-index: 2; }
.metric {
  flex: 1; min-width: 0; padding: 13px 12px 12px; box-sizing: border-box;
  background: var(--card); border: 1px solid var(--line); border-radius: 14px;
  box-shadow: 0 10px 24px rgba(140,60,15,.10);
}
.metric:active { opacity: .72; }
.metric-top { display: flex; align-items: center; justify-content: space-between; gap: 4px; }
.metric-label { font-size: 11px; font-weight: 600; color: var(--ink-500); overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.metric-arrow { width: 12px; height: 12px; color: var(--ink-300); flex-shrink: 0; }
.metric-value {
  margin-top: 6px; font-size: 23px; font-weight: 800; line-height: 1.1;
  font-variant-numeric: tabular-nums; color: var(--ink-900);
  overflow: hidden; text-overflow: ellipsis; white-space: nowrap;
}
.metric.warn .metric-value { color: var(--danger); }
.metric-foot { margin-top: 5px; font-size: 10px; color: var(--ink-300); overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }

.view-strip { display: flex; gap: 8px; margin: 12px 20px 0; position: relative; z-index: 2; }
.view-chip {
  flex: 1; text-align: center; padding: 7px 0; border-radius: 999px;
  background: rgba(255,255,255,.72); border: 1px solid var(--line);
  font-size: 11.5px; font-weight: 600; color: var(--ink-700);
}
.view-chip:active { background: var(--brand-50); color: var(--brand-600); }
.must-change { display: block; margin: 12px 20px 0; }

/* 通用区块 -------------------------------------------------------- */
.section { margin-top: 22px; }
.section-head { display: flex; align-items: center; justify-content: space-between; gap: 10px; margin: 0 20px 10px; }
.sh-left { display: flex; align-items: center; gap: 7px; min-width: 0; }
.section-title { font-size: 15px; font-weight: 800; letter-spacing: .01em; }
.count-pill {
  min-width: 20px; height: 20px; padding: 0 6px; box-sizing: border-box;
  border-radius: 999px; background: var(--brand-50); color: var(--brand-600);
  font-size: 11px; font-weight: 800; line-height: 20px; text-align: center;
}
.sh-link { font-size: 12px; font-weight: 600; color: var(--brand-600); padding: 6px 0; flex-shrink: 0; }
.sh-link:active { opacity: .6; }
.sh-sub { font-size: 11px; color: var(--ink-300); flex-shrink: 0; }

/* 待办 ------------------------------------------------------------ */
.todo-list { margin: 0 20px; display: flex; flex-direction: column; gap: 8px; }
.todo {
  display: flex; align-items: center; gap: 10px; min-height: 64px;
  padding: 11px 12px; box-sizing: border-box;
  background: var(--card); border: 1px solid var(--line); border-radius: 14px;
}
.todo:active { opacity: .7; }
.todo.danger { background: #fffafa; border-color: #f5cecb; }
.todo.warn { background: #fffdf8; border-color: #f7dfae; }
.todo-ico {
  width: 34px; height: 34px; border-radius: 10px; flex-shrink: 0;
  display: grid; place-items: center; background: var(--brand-50); color: var(--brand-600);
}
.todo-ico :deep(svg) { width: 17px; height: 17px; }
.todo.danger .todo-ico { background: var(--danger-bg); color: var(--danger); }
.todo.warn .todo-ico { background: var(--warn-bg); color: var(--warn); }
.todo.info .todo-ico { background: var(--info-bg); color: var(--info); }
.todo-main { flex: 1; min-width: 0; }
.todo-title { font-size: 13.5px; font-weight: 600; color: var(--ink-900); overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.todo-sub { margin-top: 3px; font-size: 11px; color: var(--ink-500); overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.todo-tag { font-size: 10.5px; font-weight: 700; padding: 3px 8px; border-radius: 999px; flex-shrink: 0; }
.todo-tag.danger { background: var(--danger-bg); color: var(--danger); }
.todo-tag.warn { background: var(--warn-bg); color: var(--warn); }
.todo-tag.info { background: var(--info-bg); color: var(--info); }
.todo-arrow { width: 13px; height: 13px; color: var(--ink-300); flex-shrink: 0; }

.empty-inline {
  margin: 0 20px; padding: 30px 16px; border-radius: 14px; text-align: center;
  background: var(--card); border: 1px dashed var(--line);
  color: var(--ink-300); font-size: 12.5px; line-height: 1.6;
}
.empty-inline svg { display: block; width: 28px; height: 28px; margin: 0 auto 8px; color: var(--ink-300); }
.empty-inline.small { padding: 22px 16px; }
.todo-loading { margin: 0 20px; padding: 16px; background: var(--card); border: 1px solid var(--line); border-radius: 14px; }
.sk-line {
  height: 12px; border-radius: 6px; margin-bottom: 10px;
  background: linear-gradient(90deg, var(--paper) 25%, var(--line) 50%, var(--paper) 75%);
  background-size: 200% 100%; animation: shimmer 1.2s linear infinite;
}
.sk-line.short { width: 55%; margin-bottom: 16px; }
.sk-line:last-child { margin-bottom: 0; }
@keyframes shimmer { to { background-position: -200% 0; } }

/* 快捷入口 -------------------------------------------------------- */
.quick-grid {
  display: grid; grid-template-columns: repeat(4, minmax(0, 1fr)); gap: 8px;
  margin: 0 20px; padding: 14px 8px; box-sizing: border-box;
  background: var(--card); border: 1px solid var(--line); border-radius: var(--radius-m);
}
.quick { display: flex; flex-direction: column; align-items: center; gap: 7px; min-height: 66px; padding: 4px 0; }
.quick:active { opacity: .65; }
.quick-ico {
  position: relative; width: 40px; height: 40px; border-radius: 13px;
  display: grid; place-items: center;
}
.quick-ico :deep(svg) { width: 19px; height: 19px; }
.quick-badge {
  position: absolute; top: -4px; right: -4px; min-width: 15px; height: 15px;
  padding: 0 3px; box-sizing: content-box; border-radius: 999px;
  background: var(--danger); color: #fff; border: 1.5px solid var(--card);
  font-size: 9px; font-weight: 700; line-height: 15px; text-align: center;
}
.quick-label { font-size: 11px; font-weight: 600; color: var(--ink-700); }
.more-quick { margin-top: 8px; text-align: center; padding: 8px; font-size: 12px; font-weight: 600; color: var(--brand-600); }
.caret { display: inline-block; font-size: 14px; transition: transform 180ms var(--ease-out-quart); }
.caret.open { transform: rotate(90deg); }

/* 消息 ------------------------------------------------------------ */
.msg-preview { margin: 0 20px; background: var(--card); border: 1px solid var(--line); border-radius: 14px; overflow: hidden; }
.msg-row { display: flex; align-items: center; gap: 10px; padding: 12px 14px; }
.msg-row + .msg-row { border-top: 1px solid var(--line); }
.msg-row:active { background: var(--paper); }
.msg-ico {
  width: 30px; height: 30px; border-radius: 9px; flex-shrink: 0;
  display: grid; place-items: center; background: var(--brand-50); color: var(--brand-600);
}
.msg-ico :deep(svg) { width: 15px; height: 15px; }
.msg-main { flex: 1; min-width: 0; }
.msg-title { font-size: 13px; font-weight: 600; color: var(--ink-900); overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.msg-meta { margin-top: 3px; font-size: 11px; color: var(--ink-500); }
.msg-dot { width: 7px; height: 7px; border-radius: 50%; background: var(--brand-500); flex-shrink: 0; }

.footnote { margin: 22px 20px 4px; text-align: center; font-size: 10.5px; color: var(--ink-300); line-height: 1.7; }
.bottom-space { height: 20px; }

/* 响应式：大屏/横屏减少纵向滚动，小屏压缩留白 ------------------------ */
@media (min-width: 560px) {
  .quick-grid { grid-template-columns: repeat(6, minmax(0, 1fr)); }
}
@media (orientation: landscape) and (min-height: 380px) {
  .hero { padding-top: calc(24px + env(safe-area-inset-top, 0px)); padding-bottom: 26px; }
  .hero::after { font-size: 96px; }
  .hero-title { margin-top: 10px; font-size: 21px; }
  .metrics { margin-top: -18px; }
  .section { margin-top: 14px; }
}
@media (max-width: 360px) {
  .hero { padding-left: 14px; padding-right: 14px; }
  .metrics, .view-strip, .todo-list, .quick-grid, .msg-preview, .empty-inline, .todo-loading, .must-change, .footnote { margin-left: 14px; margin-right: 14px; }
  .section-head { margin-left: 14px; margin-right: 14px; }
  .metric { padding: 11px 9px; }
  .metric-value { font-size: 19px; }
  .metric-label { font-size: 10px; }
  .quick-grid { gap: 4px; padding: 12px 4px; }
  .quick-ico { width: 36px; height: 36px; border-radius: 11px; }
}
</style>
