<template>
  <div class="sr-page" v-loading="loading">
    <!-- 页头 -->
    <header class="sr-head">
      <h1 class="sr-title">数据连接器</h1>
      <p class="sr-sub">集中盘点系统取数能力、凭证依赖与下游去向；点击卡片查看服务详情。</p>
    </header>

    <!-- 筛选工具条 -->
    <section class="sr-toolbar" aria-label="筛选">
      <div class="sr-tools">
        <el-input v-model="keyword" class="sr-search" placeholder="搜索名称 / 服务类 / 关联…" clearable>
          <template #prefix><el-icon><Search /></el-icon></template>
        </el-input>
        <el-select v-model="depFilter" class="sr-select" placeholder="全部凭证依赖">
          <el-option label="全部凭证依赖" value="all" />
          <el-option v-for="d in depOptions" :key="d.value" :label="d.label" :value="d.value" />
        </el-select>
      </div>
    </section>

    <div class="sr-count-line">
      <span>共 <strong>{{ filtered.length }}</strong> / {{ items.length }} 个连接器</span>
      <el-button v-if="hasFilter" link type="primary" size="small" @click="resetFilters">清空筛选</el-button>
    </div>

    <!-- 连接器卡片 -->
    <div v-if="filtered.length" class="sr-grid">
      <article v-for="s in filtered" :key="s.id" class="sr-card" @click="openDetail(s)">
        <div class="sr-card-top">
          <div class="sr-tile" :class="'sr-tile--' + s.dependsOn">
            <el-icon :size="19"><component :is="tileIcon(s)" /></el-icon>
          </div>
          <div class="sr-card-heading">
            <h2 class="sr-card-title" :title="s.name">{{ s.name }}</h2>
            <span class="sr-card-service mono" :title="s.service">{{ s.service }}</span>
          </div>
          <span class="sr-kind" :class="'sr-kind--' + kindTag(s).key" :title="kindTag(s).tip">
            <i class="sr-kind-dot" />{{ kindTag(s).label }}
          </span>
        </div>

        <p class="sr-card-desc">{{ s.desc }}</p>

        <div class="sr-card-tags">
          <span class="sr-chip" :class="'sr-chip--' + s.dependsOn">{{ authLabel(s.dependsOn) }}</span>
        </div>

        <div class="sr-card-facts">
          <span><el-icon><Link /></el-icon>{{ (s.endpoints || []).length }} 个入口</span>
          <span><el-icon><Share /></el-icon>{{ (s.linked || []).length }} 个下游</span>
        </div>

        <div class="sr-card-foot">
          <span class="sr-linked" :title="linkedText(s)">{{ linkedText(s) }}</span>
          <span class="sr-detail-link">详情<el-icon><ArrowRight /></el-icon></span>
        </div>
      </article>
    </div>

    <el-empty v-else class="sr-empty" :description="hasFilter ? '没有匹配的数据连接器' : '暂无数据连接器数据'" />

    <!-- 详情抽屉 -->
    <el-drawer v-model="drawer" size="min(720px, 94vw)" class="sr-drawer" destroy-on-close>
      <template #header>
        <div v-if="current" class="sr-drawer-head">
          <div class="sr-drawer-head-main">
            <h2 class="sr-drawer-title">{{ current.name }}</h2>
            <div class="sr-drawer-sub">
              <span class="mono">{{ current.service }}</span>
              <span class="sr-sep">·</span>
              <span>{{ authLabel(current.dependsOn) }}</span>
            </div>
          </div>
        </div>
        <span v-else>数据连接器详情</span>
      </template>

      <template v-if="current">
        <el-alert
          v-if="!canDetail"
          type="info"
          :closable="false"
          show-icon
          title="内部信息（服务文件、落盘路径、任务 ID）仅对具备「风神账号配置」权限的用户开放。"
          class="sr-tip"
        />
        <div v-else-if="detailLoading" class="sr-empty-note">正在加载内部详情…</div>
        <div v-else-if="!detail" class="sr-empty-note">详情加载失败，请稍后重试。</div>

        <template v-else-if="detail">
          <section class="sr-sec">
            <h3 class="sr-sec-title">基础信息</h3>
            <dl class="sr-kv">
              <div class="sr-kv-item"><dt>服务类</dt><dd class="mono">{{ detail.service }}</dd></div>
              <div class="sr-kv-item">
                <dt>连接器类型</dt>
                <dd><span class="sr-kind" :class="'sr-kind--' + kindTag(detail).key"><i class="sr-kind-dot" />{{ kindTag(detail).label }}</span></dd>
              </div>
              <div class="sr-kv-item">
                <dt>登录态依赖</dt>
                <dd><span class="sr-chip" :class="'sr-chip--' + detail.dependsOn">{{ authLabel(detail.dependsOn) }}</span></dd>
              </div>
              <div class="sr-kv-item"><dt>源文件</dt><dd class="mono sr-wrap">{{ detail.file }}</dd></div>
            </dl>
          </section>

          <section class="sr-sec">
            <h3 class="sr-sec-title">HTTP 入口 <span class="sr-sec-count">{{ (detail.endpoints || []).length }}</span></h3>
            <div v-if="(detail.endpoints || []).length" class="sr-endpoints">
              <div v-for="e in detail.endpoints" :key="e.method + ' ' + e.path" class="sr-endpoint">
                <div class="sr-endpoint-line mono">
                  <span class="sr-method" :class="e.method === 'GET' ? 'is-get' : 'is-post'">{{ e.method }}</span>
                  <span class="sr-path">{{ e.path }}</span>
                </div>
                <p class="sr-endpoint-desc">{{ e.desc }}</p>
              </div>
            </div>
            <p v-else class="sr-empty-note">无对外端点（仅内部调用）</p>
          </section>

          <section v-if="(detail.params || []).length" class="sr-sec">
            <h3 class="sr-sec-title">可用参数 <span class="sr-sec-count">{{ detail.params.length }}</span></h3>
            <ul class="sr-params">
              <li v-for="p in detail.params" :key="p" class="sr-param">
                <template v-if="p.includes('：')">
                  <code class="sr-param-key">{{ p.split('：')[0] }}</code>
                  <span>{{ p.slice(p.indexOf('：') + 1) }}</span>
                </template>
                <span v-else>{{ p }}</span>
              </li>
            </ul>
          </section>

          <section class="sr-sec">
            <h3 class="sr-sec-title">数据与下游</h3>
            <dl class="sr-kv sr-kv--stack">
              <div class="sr-kv-item">
                <dt>落盘 / 数据表</dt>
                <dd class="sr-chips">
                  <span v-for="x in (detail.storage || [])" :key="x" class="sr-code-chip">{{ x }}</span>
                  <span v-if="!(detail.storage || []).length" class="sr-muted">无自有落盘</span>
                </dd>
              </div>
              <div class="sr-kv-item">
                <dt>关联任务</dt>
                <dd class="sr-chips">
                  <span v-for="t in (detail.tasks || [])" :key="t" class="sr-code-chip">{{ t }}</span>
                  <span v-if="!(detail.tasks || []).length" class="sr-muted">—</span>
                </dd>
              </div>
              <div class="sr-kv-item">
                <dt>原始层 kind</dt>
                <dd class="sr-chips">
                  <span v-for="k in (detail.rawKinds || [])" :key="k" class="sr-code-chip">{{ k }}</span>
                  <span v-if="!(detail.rawKinds || []).length" class="sr-muted">—</span>
                </dd>
              </div>
              <div class="sr-kv-item">
                <dt>关联看板 / 消费者</dt>
                <dd>{{ (detail.linked || []).join('、') || '—' }}</dd>
              </div>
            </dl>
          </section>

          <section v-if="detail.notes" class="sr-sec">
            <h3 class="sr-sec-title">补充说明</h3>
            <div class="sr-notes">{{ detail.notes }}</div>
          </section>
        </template>

        <section v-if="!canDetail" class="sr-sec">
          <h3 class="sr-sec-title">基础信息</h3>
          <dl class="sr-kv sr-kv--stack">
            <div class="sr-kv-item"><dt>服务类</dt><dd class="mono">{{ current.service }}</dd></div>
            <div class="sr-kv-item"><dt>说明</dt><dd>{{ current.desc }}</dd></div>
          </dl>
        </section>
      </template>
    </el-drawer>
  </div>
</template>

<script setup>
import { computed, onMounted, ref } from 'vue';
import { useAuthStore } from '@shared/stores/auth.js';
import { fetchSources, fetchSourceDetail } from '@shared/api/sources.js';

const auth = useAuthStore();

const loading = ref(false);
const items = ref([]);
const keyword = ref('');
const depFilter = ref('all');
const drawer = ref(false);
const current = ref(null);
const detail = ref(null);
const detailLoading = ref(false);

const canDetail = computed(() => auth.hasPerm('admin:aeolus'));

const depOptions = [
  { label: '风神 Cookie', value: 'aeolus' },
  { label: 'Quark DA', value: 'quark' },
  { label: '钉钉应用', value: 'dingtalk' },
  { label: '无依赖', value: 'none' },
];

function authLabel(dep) {
  return ({ aeolus: '风神 Cookie', quark: 'Quark DA', dingtalk: '钉钉应用', none: '无' })[dep] || '—';
}

function linkedText(s) {
  return (s.linked || []).join('、') || '—';
}

/** 卡片右上角状态：由目录 tags 下发，不硬编码基座清单。 */
function kindTag(s) {
  const tags = s.tags || [];
  if (tags.includes('导出')) return { key: 'export', label: '导出', tip: '批量/异步导出类取数' };
  if (tags.includes('API')) return { key: 'api', label: 'API', tip: '对外提供实时查询 API' };
  return { key: 'internal', label: '内部', tip: '仅内部服务调用' };
}

function tileIcon(s) {
  if (s.dependsOn === 'quark') return 'Coin';
  if (s.dependsOn === 'dingtalk') return 'Bell';
  if ((s.tags || []).includes('导出')) return 'Download';
  return 'Connection';
}

const hasFilter = computed(() => !!keyword.value.trim() || depFilter.value !== 'all');

const filtered = computed(() => {
  const q = keyword.value.trim().toLowerCase();
  return items.value.filter((s) => {
    if (depFilter.value !== 'all' && s.dependsOn !== depFilter.value) return false;
    if (!q) return true;
    const hay = [
      s.name, s.service, s.desc, authLabel(s.dependsOn),
      ...(s.tags || []), ...(s.linked || []),
      ...(s.endpoints || []).flatMap((e) => [e.method, e.path, e.desc]),
    ].join(' ').toLowerCase();
    return hay.includes(q);
  });
});

function resetFilters() {
  keyword.value = '';
  depFilter.value = 'all';
}

async function load() {
  loading.value = true;
  try {
    const r = await fetchSources();
    items.value = (r && r.items) || [];
  } catch (e) {
    ElMessage.error(e.message || '加载数据连接器失败');
  } finally {
    loading.value = false;
  }
}

async function openDetail(s) {
  current.value = s;
  detail.value = null;
  drawer.value = true;
  if (!canDetail.value) return;
  detailLoading.value = true;
  try {
    const r = await fetchSourceDetail(s.id);
    detail.value = (r && r.item) || null;
  } catch (e) {
    if (e.status !== 403) ElMessage.error(e.message || '加载详情失败');
  } finally {
    detailLoading.value = false;
  }
}

onMounted(load);
</script>

<style scoped>
.sr-page {
  width: 100%;
  min-height: 100%;
  box-sizing: border-box;
  padding: 20px 24px 40px;
}

/* ── 页头 ─────────────────────────────────────────── */
.sr-head { margin-bottom: 20px; }
.sr-title {
  margin: 0;
  font-size: 22px;
  font-weight: 600;
  line-height: 1.3;
  color: var(--el-text-color-primary);
}
.sr-sub {
  margin: 6px 0 0;
  max-width: 76ch;
  font-size: 13px;
  color: var(--el-text-color-secondary);
}

/* ── 筛选工具条 ───────────────────────────────────── */
.sr-toolbar {
  display: flex;
  align-items: center;
  flex-wrap: wrap;
  gap: 12px;
  margin-bottom: 14px;
}
.sr-tools {
  display: flex;
  align-items: center;
  gap: 8px;
  flex-wrap: wrap;
}
.sr-search { width: 240px; }
.sr-select { width: 160px; }
.sr-count-line {
  display: flex;
  align-items: center;
  gap: 10px;
  margin-bottom: 12px;
  font-size: 12px;
  color: var(--el-text-color-secondary);
}
.sr-count-line strong { color: var(--el-text-color-primary); font-weight: 600; }

/* ── 卡片网格 ─────────────────────────────────────── */
.sr-grid {
  display: grid;
  grid-template-columns: repeat(auto-fill, minmax(min(330px, 100%), 1fr));
  gap: 16px;
  align-items: stretch;
}
.sr-card {
  display: flex;
  flex-direction: column;
  gap: 12px;
  min-width: 0;
  padding: 18px;
  border: 1px solid var(--el-border-color-lighter);
  border-radius: 12px;
  background: var(--el-bg-color);
  cursor: pointer;
  transition: border-color .15s ease, box-shadow .15s ease, transform .15s ease;
}
.sr-card:hover {
  border-color: var(--el-color-primary-light-5);
  box-shadow: 0 8px 24px rgba(16, 24, 40, .07);
  transform: translateY(-2px);
}
.sr-card-top { display: flex; align-items: flex-start; gap: 12px; min-width: 0; }
.sr-tile {
  width: 40px;
  height: 40px;
  flex: none;
  display: flex;
  align-items: center;
  justify-content: center;
  border-radius: 11px;
  color: var(--tile-tone);
  background: var(--tile-soft);
}
.sr-tile--aeolus { --tile-tone: var(--el-color-primary); --tile-soft: var(--el-color-primary-light-9); }
.sr-tile--quark { --tile-tone: var(--c-cyan); --tile-soft: var(--c-cyan-soft); }
.sr-tile--dingtalk { --tile-tone: var(--c-purple); --tile-soft: var(--c-purple-soft); }
.sr-tile--none { --tile-tone: var(--el-color-info); --tile-soft: var(--el-fill-color-light); }
.sr-card-heading { flex: 1; min-width: 0; }
.sr-card-title {
  margin: 0;
  font-size: 15px;
  font-weight: 600;
  line-height: 1.35;
  color: var(--el-text-color-primary);
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}
.sr-card-service {
  display: block;
  margin-top: 3px;
  font-size: 11px;
  color: var(--el-text-color-secondary);
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

/* 卡片右上角状态胶囊（API / 导出 / 内部） */
.sr-kind {
  display: inline-flex;
  align-items: center;
  gap: 6px;
  flex: none;
  padding: 3px 9px;
  border-radius: var(--r-pill);
  font-size: 11px;
  font-weight: 600;
  line-height: 1.5;
  white-space: nowrap;
  background: var(--kind-bg);
  color: var(--kind-fg);
}
.sr-kind-dot {
  width: 6px;
  height: 6px;
  border-radius: 50%;
  background: currentColor;
}
.sr-kind--export { --kind-fg: var(--el-color-primary); --kind-bg: var(--el-color-primary-light-9); }
.sr-kind--api { --kind-fg: var(--c-cyan); --kind-bg: var(--c-cyan-soft); }
.sr-kind--internal { --kind-fg: var(--el-text-color-secondary); --kind-bg: var(--el-fill-color-light); }

.sr-card-desc {
  flex: 1;
  margin: 0;
  font-size: 12.5px;
  line-height: 1.6;
  color: var(--el-text-color-regular);
  display: -webkit-box;
  -webkit-line-clamp: 2;
  -webkit-box-orient: vertical;
  overflow: hidden;
}
.sr-card-tags { display: flex; flex-wrap: wrap; gap: 6px; }
.sr-chip {
  display: inline-flex;
  align-items: center;
  padding: 2px 8px;
  border-radius: 6px;
  font-size: 11px;
  line-height: 1.5;
  white-space: nowrap;
  background: var(--chip-bg, var(--el-fill-color-light));
  color: var(--chip-fg, var(--el-text-color-regular));
}
.sr-chip--aeolus { --chip-bg: var(--el-color-primary-light-9); --chip-fg: var(--el-color-primary); }
.sr-chip--quark { --chip-bg: var(--c-cyan-soft); --chip-fg: var(--c-cyan); }
.sr-chip--dingtalk { --chip-bg: var(--c-purple-soft); --chip-fg: var(--c-purple); }
.sr-chip--none { --chip-bg: var(--el-fill-color-light); --chip-fg: var(--el-text-color-secondary); }

.sr-card-facts {
  display: flex;
  flex-wrap: wrap;
  gap: 14px;
  font-size: 11.5px;
  color: var(--el-text-color-secondary);
}
.sr-card-facts span { display: inline-flex; align-items: center; gap: 4px; }
.sr-card-foot {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 10px;
  padding-top: 12px;
  border-top: 1px solid var(--el-border-color-lighter);
}
.sr-linked {
  min-width: 0;
  font-size: 11.5px;
  color: var(--el-text-color-secondary);
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}
.sr-detail-link {
  display: inline-flex;
  align-items: center;
  gap: 3px;
  flex: none;
  font-size: 12px;
  font-weight: 500;
  color: var(--el-color-primary);
}
.sr-detail-link :deep(.el-icon) { font-size: 12px; }
.sr-empty { padding: 48px 0; }

/* ── 抽屉 ─────────────────────────────────────────── */
.sr-drawer :deep(.el-drawer__header) {
  margin-bottom: 0;
  padding: 18px 22px;
  border-bottom: 1px solid var(--el-border-color-lighter);
}
.sr-drawer :deep(.el-drawer__body) { padding: 18px 22px 28px; }
.sr-drawer-head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 12px;
  width: 100%;
  padding-right: 24px;
}
.sr-drawer-head-main { min-width: 0; }
.sr-drawer-title {
  margin: 0;
  font-size: 17px;
  font-weight: 600;
  color: var(--el-text-color-primary);
}
.sr-drawer-sub {
  display: flex;
  align-items: center;
  flex-wrap: wrap;
  gap: 6px;
  margin-top: 5px;
  font-size: 12px;
  color: var(--el-text-color-secondary);
}
.sr-sep { opacity: .5; }
.sr-tip { margin: 0 0 16px; }

.sr-sec {
  margin-bottom: 16px;
  padding: 16px 18px;
  border: 1px solid var(--el-border-color-lighter);
  border-radius: 12px;
  background: var(--el-bg-color);
}
.sr-sec:last-child { margin-bottom: 0; }
.sr-sec-title {
  display: flex;
  align-items: center;
  gap: 8px;
  margin: 0 0 14px;
  font-size: 13px;
  font-weight: 600;
  color: var(--el-text-color-primary);
}
.sr-sec-count {
  padding: 1px 7px;
  border-radius: var(--r-pill);
  background: var(--el-fill-color-light);
  color: var(--el-text-color-secondary);
  font-size: 11px;
  font-weight: 400;
}
.sr-kv {
  display: grid;
  grid-template-columns: repeat(2, minmax(0, 1fr));
  gap: 14px 20px;
  margin: 0;
}
.sr-kv--stack { grid-template-columns: 1fr; gap: 12px; }
.sr-kv-item { min-width: 0; }
.sr-kv-item dt {
  margin-bottom: 5px;
  font-size: 11.5px;
  color: var(--el-text-color-secondary);
}
.sr-kv-item dd {
  margin: 0;
  font-size: 13px;
  line-height: 1.6;
  color: var(--el-text-color-primary);
}
.sr-wrap { word-break: break-all; }
.sr-chips { display: flex; flex-wrap: wrap; gap: 6px; }
.sr-code-chip {
  padding: 2px 8px;
  border: 1px solid var(--el-border-color-lighter);
  border-radius: 6px;
  background: var(--el-fill-color-light);
  font-family: var(--font-mono);
  font-size: 11.5px;
  color: var(--el-text-color-regular);
}
.sr-endpoints, .sr-params {
  display: flex;
  flex-direction: column;
  gap: 8px;
  margin: 0;
  padding: 0;
  list-style: none;
}
.sr-endpoint {
  display: flex;
  flex-direction: column;
  gap: 5px;
  padding: 8px 10px;
  border: 1px solid var(--el-border-color-lighter);
  border-radius: 8px;
  background: var(--el-fill-color-light);
  font-size: 12px;
}
.sr-endpoint-line { display: flex; align-items: baseline; gap: 8px; }
.sr-method {
  flex: none;
  font-size: 10.5px;
  font-weight: 600;
  padding: 1px 6px;
  border-radius: 4px;
}
.sr-method.is-get { background: var(--el-color-primary-light-9); color: var(--el-color-primary); }
.sr-method.is-post { background: var(--c-cyan-soft); color: var(--c-cyan); }
.sr-path { word-break: break-all; color: var(--el-text-color-primary); }
.sr-endpoint-desc {
  margin: 0;
  font-size: 12px;
  line-height: 1.5;
  color: var(--el-text-color-secondary);
}
.sr-param {
  display: flex;
  align-items: baseline;
  flex-wrap: wrap;
  gap: 6px;
  font-size: 12.5px;
  line-height: 1.6;
  color: var(--el-text-color-regular);
}
.sr-param-key {
  padding: 1px 6px;
  border-radius: 4px;
  background: var(--el-fill-color-light);
  font-family: var(--font-mono);
  font-size: 11.5px;
  color: var(--el-text-color-primary);
}
.sr-notes {
  padding: 12px 14px;
  border-radius: 8px;
  background: var(--el-fill-color-light);
  font-size: 12.5px;
  line-height: 1.7;
  color: var(--el-text-color-regular);
  white-space: pre-line;
}
.sr-empty-note,
.sr-muted {
  font-size: 12px;
  color: var(--el-text-color-secondary);
}
.sr-empty-note { margin: 0; }
.mono { font-family: var(--font-mono); }

/* ── 响应式 ───────────────────────────────────────── */
@media (max-width: 1080px) {
  .sr-tools { flex: 1 1 100%; }
  .sr-search { flex: 1 1 200px; width: auto; }
}
@media (max-width: 760px) {
  .sr-page { padding: 16px 14px 32px; }
  .sr-select { flex: 1 1 130px; width: auto; }
  .sr-card-top { flex-wrap: wrap; }
  .sr-kv { grid-template-columns: 1fr; }
  .sr-drawer-head { flex-wrap: wrap; }
  .sr-drawer :deep(.el-drawer__body) { padding: 14px; }
}
</style>
