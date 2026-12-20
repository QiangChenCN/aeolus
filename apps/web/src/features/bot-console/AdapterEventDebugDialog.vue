<template>
  <el-button
    size="small"
    :disabled="!botId"
    :title="botId ? '' : '请先保存机器人后再监听平台事件。'"
    @click="open = true"
  >
    <svg class="bl-ae-svg" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
      <path d="M4.9 19.1c-1.3-1.3-2-3-2-4.9s.7-3.6 2-4.9" />
      <path d="M19.1 4.9c1.3 1.3 2 3 2 4.9s-.7 3.6-2 4.9" />
      <path d="M12 19v-7" />
      <path d="m16 16-4-4-4 4" />
      <circle cx="12" cy="6" r="2" />
    </svg>
    测试监听
  </el-button>

  <el-dialog v-model="open" width="720px">
    <template #header>
      <div class="bl-ae-header">
        <div class="bl-ae-header-row">
          <span class="bl-ae-dialog-title">平台事件调试</span>
          <span class="bl-ae-status">
            <span class="bl-ae-dot" :class="statusDotClass"></span>
            {{ statusText }}
          </span>
        </div>
        <div class="bl-ae-desc">在 {{ platformName }} 中触发事件，适配器收到后会显示在这里。</div>
      </div>
    </template>

    <div class="bl-ae-notice">
      <svg class="bl-ae-svg" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
        <path d="M22 12h-4l-3 9L9 3l-3 9H2" />
      </svg>
      <span>此窗口只负责观察；收到的事件仍会按当前路由正常处理。</span>
    </div>

    <div v-if="listenerState === 'error'" class="bl-ae-error">
      <svg class="bl-ae-svg" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
        <circle cx="12" cy="12" r="10" />
        <path d="M12 8v4" />
        <path d="M12 16h.01" />
      </svg>
      <span>无法读取平台事件。请确认机器人正在运行，然后稍后重试。</span>
    </div>

    <div class="bl-ae-toolbar">
      <span class="bl-ae-count">已收到 {{ events.length }} 个事件</span>
      <el-button size="small" text :disabled="!events.length" @click="events = []">
        <svg class="bl-ae-svg" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
          <path d="M3 6h18" />
          <path d="M19 6v14c0 1-1 2-2 2H7c-1 0-2-1-2-2V6" />
          <path d="M8 6V4c0-1 1-2 2-2h4c1 0 2 1 2 2v2" />
          <path d="M10 11v6" />
          <path d="M14 11v6" />
        </svg>
        清空
      </el-button>
    </div>

    <div class="bl-ae-list">
      <div v-if="!events.length" class="bl-ae-empty">
        <svg class="bl-ae-svg bl-ae-empty-icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
          <path d="M4.9 19.1c-1.3-1.3-2-3-2-4.9s.7-3.6 2-4.9" />
          <path d="M19.1 4.9c1.3 1.3 2 3 2 4.9s-.7 3.6-2 4.9" />
          <path d="M12 19v-7" />
          <path d="m16 16-4-4-4 4" />
          <circle cx="12" cy="6" r="2" />
        </svg>
        <div class="bl-ae-empty-title">等待平台事件</div>
        <div class="bl-ae-empty-desc">请在 {{ platformName }} 中发送消息或触发事件。</div>
      </div>

      <div v-for="event in events" :key="event.seqId" class="bl-ae-item">
        <div class="bl-ae-item-head">
          <div class="bl-ae-item-main">
            <div class="bl-ae-item-title">{{ eventPatternLabel(event.eventType) }}</div>
            <code class="bl-ae-item-raw">{{ event.eventType }}</code>
          </div>
          <time class="bl-ae-item-time">{{ formatTime(event.timestamp) }}</time>
        </div>
        <div class="bl-ae-item-desc">{{ findEventPreview(event.eventData) || eventPatternDescription(event.eventType) }}</div>
        <el-collapse class="bl-ae-collapse">
          <el-collapse-item title="查看事件数据" name="data">
            <pre class="bl-ae-json">{{ JSON.stringify(event.eventData, null, 2) }}</pre>
          </el-collapse-item>
        </el-collapse>
      </div>
    </div>

    <template #footer>
      <el-button @click="open = false">关闭</el-button>
    </template>
  </el-dialog>
</template>

<script setup>
import { computed, onBeforeUnmount, ref, watch } from 'vue';
import { fetchBotLogs } from './bot-api.js';
import {
  POLL_INTERVAL_MS,
  eventPatternDescription,
  eventPatternLabel,
  findEventPreview,
  latestSeqId,
  mergeObservedEvents,
  selectNewAdapterEvents,
} from './adapter-event-debug.js';

/**
 * 平台事件调试弹窗（对齐 LangBot 的 AdapterEventDebugDialog）。
 *
 * 与上游同口径：轮询 { from_index: -1, max_count: 100 }，首轮记基线，
 * 之后只取 seq_id 更大的日志里 metadata.kind === 'adapter_event_received' 的那些，
 * 最多保留 50 条并按 seq_id 降序展示。弹窗仅观察，不影响事件原本的路由处理。
 */
const props = defineProps({
  /** 机器人 id；未保存时没有可观测的实例。 */
  botId: { type: String, default: '' },
  /** 当前适配器的显示名。 */
  adapterLabel: { type: String, default: '' },
});

const open = ref(false);
/** preparing / listening / error */
const listenerState = ref('preparing');
const events = ref([]);
/** 首轮记下的基线序号；null 表示还没建立基线。 */
const baselineSeq = ref(null);
let timer = null;
let inFlight = false;

const platformName = computed(() => props.adapterLabel || '当前平台');

const statusText = computed(() => {
  if (listenerState.value === 'error') return '监听已中断';
  if (listenerState.value === 'listening') return '正在监听';
  return '准备中';
});

const statusDotClass = computed(() => {
  if (listenerState.value === 'error') return 'bl-ae-dot-error';
  if (listenerState.value === 'listening') return 'bl-ae-dot-listening';
  return 'bl-ae-dot-preparing';
});

function stopTimer() {
  if (timer) {
    clearInterval(timer);
    timer = null;
  }
}

async function poll() {
  if (!props.botId || inFlight) return;
  inFlight = true;
  try {
    const r = await fetchBotLogs(props.botId, { from_index: -1, max_count: 100 });
    const logs = Array.isArray(r?.logs) ? r.logs : [];
    const latest = latestSeqId(logs);
    if (baselineSeq.value === null) {
      // 首轮只建立基线，不把既有事件算作「新收到」。
      baselineSeq.value = latest;
      listenerState.value = 'listening';
      return;
    }
    const newly = selectNewAdapterEvents(logs, baselineSeq.value);
    if (newly.length) events.value = mergeObservedEvents(events.value, newly);
    baselineSeq.value = Math.max(baselineSeq.value, latest);
    listenerState.value = 'listening';
  } catch {
    listenerState.value = 'error';
  } finally {
    inFlight = false;
  }
}

watch(open, (v) => {
  stopTimer();
  if (!v || !props.botId) return;
  baselineSeq.value = null;
  events.value = [];
  listenerState.value = 'preparing';
  // 对齐 reference 的 pollInFlightRef.current = false，打开时清掉上次遗留的在途标记。
  inFlight = false;
  void poll();
  timer = setInterval(() => void poll(), POLL_INTERVAL_MS);
});

onBeforeUnmount(stopTimer);

function formatTime(timestamp) {
  if (!timestamp) return '—';
  const d = new Date(timestamp * 1000);
  const pad = (n) => String(n).padStart(2, '0');
  return `${pad(d.getHours())}:${pad(d.getMinutes())}:${pad(d.getSeconds())}`;
}
</script>

<style scoped>
.bl-ae-svg { width: 14px; height: 14px; flex-shrink: 0; display: inline-block; vertical-align: -2px; }
.bl-ae-header { width: 100%; }
.bl-ae-header-row { display: flex; align-items: center; gap: 8px; padding-right: 8px; }
.bl-ae-dialog-title { font-size: var(--el-font-size-medium); font-weight: 600; color: var(--el-text-color-primary); }
.bl-ae-status { display: inline-flex; align-items: center; gap: 6px; font-size: var(--el-font-size-extra-small); color: var(--el-text-color-secondary); }
.bl-ae-dot { width: 8px; height: 8px; border-radius: 50%; display: inline-block; }
.bl-ae-dot-preparing { background: #f59e0b; }
.bl-ae-dot-listening { background: #10b981; }
.bl-ae-dot-error { background: #ef4444; }
.bl-ae-desc { margin-top: 6px; color: var(--el-text-color-secondary); font-size: var(--el-font-size-small); line-height: 1.6; }
.bl-ae-notice, .bl-ae-error { display: flex; align-items: flex-start; gap: 8px; padding: 8px 10px; border-radius: var(--r-sm); font-size: var(--el-font-size-small); line-height: 1.6; background: var(--el-fill-color-light); color: var(--el-text-color-regular); margin-bottom: 10px; }
.bl-ae-error { background: var(--el-color-danger-light-9); color: var(--el-color-danger); }
.bl-ae-toolbar { display: flex; align-items: center; justify-content: space-between; margin-bottom: 8px; }
.bl-ae-toolbar .el-button { display: inline-flex; align-items: center; gap: 4px; }
.bl-ae-count { font-size: var(--el-font-size-small); font-weight: 600; color: var(--el-text-color-primary); }
.bl-ae-list { max-height: 420px; overflow: auto; border: 1px solid var(--el-border-color-lighter); border-radius: var(--r-md); padding: 8px; }
.bl-ae-empty { display: flex; flex-direction: column; align-items: center; justify-content: center; padding: 28px 12px; text-align: center; }
.bl-ae-empty-icon { width: 30px; height: 30px; color: var(--el-text-color-placeholder); margin-bottom: 8px; }
.bl-ae-empty-title { font-weight: 600; color: var(--el-text-color-primary); }
.bl-ae-empty-desc { margin-top: 4px; max-width: 420px; font-size: var(--el-font-size-small); color: var(--el-text-color-secondary); line-height: 1.6; }
.bl-ae-item { padding: 10px; border: 1px solid var(--el-border-color-lighter); border-radius: var(--r-md); margin-bottom: 8px; background: var(--el-fill-color-blank); }
.bl-ae-item-head { display: flex; align-items: flex-start; justify-content: space-between; gap: 12px; }
.bl-ae-item-main { min-width: 0; }
.bl-ae-item-title { font-size: var(--el-font-size-small); font-weight: 600; color: var(--el-text-color-primary); }
.bl-ae-item-raw { display: block; margin-top: 2px; font-family: var(--el-font-family-monospace, monospace); font-size: var(--el-font-size-extra-small); color: var(--el-text-color-placeholder); }
.bl-ae-item-time { flex-shrink: 0; font-size: var(--el-font-size-extra-small); color: var(--el-text-color-secondary); }
.bl-ae-item-desc { margin-top: 6px; font-size: var(--el-font-size-small); color: var(--el-text-color-secondary); line-height: 1.6; }
.bl-ae-collapse { margin-top: 6px; }
.bl-ae-json { max-height: 240px; overflow: auto; margin: 0; padding: 10px; border-radius: var(--r-sm); background: var(--el-fill-color-light); font-size: var(--el-font-size-extra-small); line-height: 1.6; }
</style>
