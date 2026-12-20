<template>
  <div class="bl-log-panel">
    <div class="bl-log-toolbar">
      <span class="bl-log-toolbar-label">开启自动刷新</span>
      <el-switch v-model="autoRefresh" size="small" />
      <a
        class="bl-log-detail-link"
        :href="detailedLogsHref"
        target="_blank"
        rel="noopener"
        title="跳转到机器人详情的日志与会话监控"
      >
        <el-icon><Link /></el-icon>
        <span>查看详细日志</span>
      </a>
      <span class="bl-log-toolbar-label">日志级别</span>
      <el-popover trigger="click" width="180" placement="bottom-start">
        <template #reference>
          <el-button size="small" class="bl-log-filter">
            {{ levelLabel }}<el-icon><ArrowDown /></el-icon>
          </el-button>
        </template>
        <el-checkbox-group v-model="selectedLevels" class="bl-log-levels">
          <el-checkbox v-for="l in LOG_LEVELS" :key="l.value" :value="l.value" :label="l.value">
            {{ l.label }}
          </el-checkbox>
        </el-checkbox-group>
      </el-popover>
    </div>

    <div ref="listEl" class="bl-log-list" @scroll="onScroll">
      <div v-if="!filteredLogs.length" class="bl-log-empty">暂无日志</div>
      <div v-for="log in filteredLogs" :key="log.seq_id" class="bl-log-card">
        <div class="bl-log-card-head">
          <div class="bl-log-card-left">
            <el-tag size="small" :type="logLevelTagType(log.level)" effect="dark">
              {{ log.level.toUpperCase() }}
            </el-tag>
            <button
              v-if="log.message_session_id"
              type="button"
              class="bl-log-session"
              :class="{ 'bl-log-copied': copiedSeq === log.seq_id }"
              title="点击复制"
              @click="copySessionId(log.message_session_id, log.seq_id)"
            >
              <el-icon class="bl-log-copy-icon"><Check v-if="copiedSeq === log.seq_id" /><CopyDocument v-else /></el-icon>
              {{ log.message_session_id }}
            </button>
          </div>
          <div class="bl-log-card-right">
            <button
              v-if="needsLogExpand(log)"
              type="button"
              class="bl-log-detail-toggle"
              @click="toggleExpand(log.seq_id)"
            >
              {{ expanded[log.seq_id] ? '收起' : '详情' }}
            </button>
            <span class="bl-log-time">{{ formatLogTime(log.timestamp) }}</span>
          </div>
        </div>
        <div class="bl-log-text">{{ logCardText(log, !!expanded[log.seq_id]) }}</div>
        <div v-if="expanded[log.seq_id] && log.images.length" class="bl-log-images">
          <a
            v-for="img in log.images"
            :key="img"
            class="bl-log-image"
            :href="mediaImageUrl(img)"
            target="_blank"
            rel="noopener"
            :title="img"
          >
            <img :src="mediaImageUrl(img)" :alt="img" referrerpolicy="no-referrer" />
          </a>
        </div>
        <div v-if="!expanded[log.seq_id] && log.images.length" class="bl-log-image-hint">
          {{ log.images.length }} 张图片
        </div>
        <div v-if="expanded[log.seq_id] && logElements(log).length" class="bl-log-elements">
          <MessageContentRenderer :content="JSON.stringify(logElements(log))" />
        </div>
      </div>
    </div>
  </div>
</template>

<script setup>
import { computed, onMounted, onUnmounted, ref, watch } from 'vue';
import { ElMessage } from 'element-plus';
import { ArrowDown, Check, CopyDocument, Link } from '@element-plus/icons-vue';
import { fetchBotLogs } from './bot-api.js';
import { mediaImageUrl } from './bot-media.js';
import MessageContentRenderer from './MessageContentRenderer.vue';
import {
  DEFAULT_LOG_LEVELS, LOG_LEVELS, formatLogTime, logCardText, logLevelFilterLabel,
  logLevelTagType, needsLogExpand, normalizeBotLogs,
} from './log-levels.js';

const props = defineProps({
  botId: { type: String, default: '' },
});

const logs = ref([]);
const selectedLevels = ref([...DEFAULT_LOG_LEVELS]);
const autoRefresh = ref(true);
const expanded = ref({});
const copiedSeq = ref(null);
const listEl = ref(null);
let timer = null;
let scrollTimer = null;
let copiedTimer = null;

const levelLabel = computed(() => logLevelFilterLabel(selectedLevels.value));
// 本项目没有独立监控页，降级指向已有的机器人详情（日志 / 会话监控两个页签）。
const detailedLogsHref = computed(() => `/bot/bots?botId=${encodeURIComponent(props.botId)}`);
const filteredLogs = computed(() => {
  const picked = selectedLevels.value;
  if (!picked.length) return logs.value;
  return logs.value.filter((log) => picked.includes(log.level));
});

async function loadLatest(count = 10) {
  if (!props.botId) return;
  try {
    const r = await fetchBotLogs(props.botId, { from_index: -1, max_count: count });
    if (r?.ok === false) throw new Error(r.error || '加载日志失败');
    logs.value = normalizeBotLogs(r?.logs).reverse();
  } catch {
    logs.value = [];
  }
}

async function loadMore() {
  if (!props.botId || !logs.value.length) return;
  const oldest = logs.value[logs.value.length - 1]?.seq_id;
  if (!oldest || oldest <= 0) return;
  const r = await fetchBotLogs(props.botId, { from_index: oldest - 1, max_count: 10 });
  if (r?.ok === false) return;
  const older = normalizeBotLogs(r?.logs).reverse();
  if (older.length) logs.value = [...logs.value, ...older];
}

function startPolling() {
  stopPolling();
  timer = setInterval(() => {
    loadLatest(50).catch(() => {});
  }, 3000);
}

function stopPolling() {
  if (timer) clearInterval(timer);
  timer = null;
}

/**
 * 滚动位置联动自动刷新（对齐 LangBot 的 handleScroll + debounce 300ms）：
 * - 滚到底部：关闭自动刷新并加载更多；
 * - 回到顶部：恢复自动刷新；
 * - 停在中间：关闭自动刷新。
 */
function onScroll() {
  if (scrollTimer) clearTimeout(scrollTimer);
  scrollTimer = setTimeout(() => {
    const el = listEl.value;
    if (!el) return;
    const { scrollTop, scrollHeight, clientHeight } = el;
    const isBottom = scrollTop + clientHeight >= scrollHeight - 5;
    const isTop = scrollTop === 0;
    if (isBottom) {
      autoRefresh.value = false;
      void loadMore();
    }
    if (isTop) {
      autoRefresh.value = true;
    }
    if (!isTop && !isBottom) {
      autoRefresh.value = false;
    }
  }, 300);
}

function toggleExpand(seq) {
  expanded.value = { ...expanded.value, [seq]: !expanded.value[seq] };
}

/** 日志里的消息组件链（入站消息的原始形态），没有则空数组。 */
function logElements(log) {
  const elements = log?.metadata?.elements;
  return Array.isArray(elements) ? elements : [];
}

async function copySessionId(id, seq) {
  try {
    await navigator.clipboard.writeText(id);
    ElMessage.success('复制成功');
    copiedSeq.value = seq;
    if (copiedTimer) clearTimeout(copiedTimer);
    copiedTimer = setTimeout(() => { copiedSeq.value = null; }, 2000);
  } catch {
    ElMessage.error('复制失败');
  }
}

watch(autoRefresh, (on) => { if (on) startPolling(); else stopPolling(); });
watch(() => props.botId, () => {
  expanded.value = {};
  copiedSeq.value = null;
  void loadLatest().finally(() => { if (autoRefresh.value) startPolling(); });
});

onMounted(() => {
  void loadLatest().finally(() => { if (autoRefresh.value) startPolling(); });
});
onUnmounted(() => {
  stopPolling();
  if (scrollTimer) clearTimeout(scrollTimer);
  if (copiedTimer) clearTimeout(copiedTimer);
});
</script>

<style scoped>
.bl-log-panel { display: flex; flex-direction: column; gap: 8px; min-height: 320px; }
.bl-log-toolbar { display: flex; align-items: center; gap: 10px; flex-wrap: wrap; }
.bl-log-toolbar-label { font-size: 13px; color: var(--el-text-color-secondary); }
.bl-log-detail-link { display: inline-flex; align-items: center; gap: 4px; font-size: 12px; color: var(--el-color-primary); text-decoration: none; }
.bl-log-detail-link:hover { text-decoration: underline; }
.bl-log-filter { width: 160px; justify-content: space-between; }
.bl-log-levels { display: flex; flex-direction: column; gap: 6px; }
.bl-log-list { display: flex; flex-direction: column; gap: 8px; max-height: 480px; overflow-y: auto; padding-right: 2px; }
.bl-log-empty { padding: 48px 0; text-align: center; color: var(--el-text-color-placeholder); font-size: 13px; }
.bl-log-card { border: 1px solid var(--el-border-color-lighter); border-radius: 8px; padding: 10px 12px; background: var(--el-bg-color); }
.bl-log-card:hover { border-color: var(--el-border-color); }
.bl-log-card-head { display: flex; align-items: center; justify-content: space-between; gap: 8px; }
.bl-log-card-left, .bl-log-card-right { display: flex; align-items: center; gap: 8px; min-width: 0; }
.bl-log-session { display: inline-flex; align-items: center; gap: 4px; max-width: 220px; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; border: 0; border-radius: 4px; padding: 2px 6px; background: var(--el-fill-color-light); color: var(--el-text-color-secondary); font-family: var(--el-font-family-monospace, monospace); font-size: 11px; cursor: pointer; }
.bl-log-session:hover, .bl-log-copied { color: var(--el-color-primary); }
.bl-log-copy-icon { font-size: 12px; }
.bl-log-detail-toggle { border: 0; background: transparent; color: var(--el-text-color-secondary); font-size: 11px; cursor: pointer; }
.bl-log-time { color: var(--el-text-color-placeholder); font-size: 11px; font-variant-numeric: tabular-nums; }
.bl-log-text { margin-top: 8px; white-space: pre-wrap; word-break: break-word; font-size: 13px; line-height: 1.6; }
.bl-log-images { display: flex; flex-wrap: wrap; gap: 6px; margin-top: 8px; }
.bl-log-image { display: inline-block; line-height: 0; border-radius: 4px; overflow: hidden; border: 1px solid var(--el-border-color-lighter); }
.bl-log-image img { display: block; width: 80px; height: 80px; object-fit: cover; }
.bl-log-image:hover img { opacity: 0.85; }
.bl-log-elements { margin-top: 8px; padding: 6px 8px; border-radius: 4px; background: var(--el-fill-color-lighter); font-size: 13px; line-height: 1.6; }
.bl-log-image-hint { margin-top: 6px; color: var(--el-text-color-placeholder); font-size: 11px; }
</style>
