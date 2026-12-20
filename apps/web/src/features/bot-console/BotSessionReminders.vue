<template>
  <div class="bsr">
    <div class="bsr-desc">
      到点时机器人会按平时的路由处理这条提醒，并把回复发回这个会话。
    </div>

    <div v-if="loading" class="bsr-hint">加载中...</div>
    <div v-else-if="!reminders.length" class="bsr-empty">这个会话还没有提醒。</div>
    <ul v-else class="bsr-list">
      <li v-for="item in reminders" :key="item.id" class="bsr-item">
        <div class="bsr-item-main">
          <span class="bsr-item-name">{{ item.name }}</span>
          <span class="bsr-item-desc">
            {{ describe(item) }}
            <template v-if="item.status === 'paused'"> · 已暂停</template>
            <template v-else-if="item.next_run_at"> · {{ formatTime(item.next_run_at) }}</template>
          </span>
          <span v-if="item.last_run_status" class="bsr-item-last">
            上次执行：{{ lastRunLabel(item.last_run_status) }}
            <template v-if="item.last_run_detail">（{{ item.last_run_detail }}）</template>
          </span>
        </div>
        <div class="bsr-item-actions">
          <button type="button" class="bsr-btn" :disabled="runningId === item.id" @click="runNow(item)">
            立即执行
          </button>
          <button
            type="button"
            class="bsr-btn danger"
            :disabled="cancellingId === item.id"
            title="取消提醒"
            @click="cancel(item)"
          >
            取消提醒
          </button>
        </div>
      </li>
    </ul>

    <!-- 新建提醒 -->
    <div class="bsr-create">
      <div class="bsr-create-title">新建提醒</div>
      <label class="bsr-label">名称</label>
      <el-input v-model="form.name" size="small" placeholder="例如：早间新闻摘要" />

      <label class="bsr-label">提醒内容</label>
      <el-input
        v-model="form.message"
        type="textarea"
        :rows="2"
        size="small"
        placeholder="例如：周会 10 分钟后开始。"
      />

      <label class="bsr-label">频率</label>
      <el-select v-model="form.frequency" size="small">
        <el-option label="仅一次" value="once" />
        <el-option label="每天" value="daily" />
        <el-option label="每周" value="weekly" />
        <el-option label="间隔重复" value="interval" />
        <el-option label="Cron" value="cron" />
      </el-select>

      <template v-if="form.frequency === 'once'">
        <label class="bsr-label">运行时间</label>
        <el-date-picker
          v-model="form.runAt"
          type="datetime"
          size="small"
          placeholder="选择一个未来的时间"
          :disabled-date="disabledPast"
        />
      </template>

      <template v-else-if="form.frequency === 'daily' || form.frequency === 'weekly'">
        <label class="bsr-label">时间</label>
        <el-time-picker v-model="form.time" size="small" format="HH:mm" value-format="HH:mm" />
        <template v-if="form.frequency === 'weekly'">
          <label class="bsr-label">星期</label>
          <el-select v-model="form.weekday" size="small">
            <el-option v-for="d in weekdayOptions" :key="d.value" :label="d.label" :value="d.value" />
          </el-select>
        </template>
      </template>

      <template v-else-if="form.frequency === 'interval'">
        <label class="bsr-label">每隔</label>
        <el-input-number v-model="form.intervalValue" :min="1" :max="1440" size="small" />
        <el-select v-model="form.intervalUnit" size="small" class="bsr-unit">
          <el-option label="分钟" value="minutes" />
          <el-option label="小时" value="hours" />
        </el-select>
      </template>

      <template v-else>
        <label class="bsr-label">Cron 表达式</label>
        <el-input v-model="form.cron" size="small" placeholder="分 时 日 月 星期，例如 0 9 * * 1-5" />
        <div class="bsr-hint">分 时 日 月 星期，例如 0 9 * * 1-5</div>
      </template>

      <div class="bsr-create-actions">
        <el-button size="small" @click="resetForm">重置</el-button>
        <el-button size="small" type="primary" :loading="creating" @click="create">创建</el-button>
      </div>
      <div v-if="error" class="bsr-error">{{ error }}</div>
    </div>
  </div>
</template>

<script setup>
import { computed, onMounted, ref, watch } from 'vue';
import { ElMessage } from 'element-plus';
import {
  cancelBotReminder, createBotReminder, fetchBotReminders, runBotReminder,
} from './bot-api.js';
import { formatMessageTime } from './session-monitor.js';

/**
 * 会话提醒（对齐 LangBot 的 ChatReminders + schedules 编辑器）。
 *
 * 上游的会话监控页只读展示提醒并可取消，创建在独立的调度页；
 * 本项目没有调度页，故这里把「列表 / 新建 / 取消 / 立即执行」放在一个弹窗里，
 * 走的仍是后端真实的提醒链路（到点 → 机器人处理 → 渠道主动发送）。
 */
const props = defineProps({
  /** 机器人 id。 */
  botId: { type: String, default: '' },
  /** 提醒归属的会话。 */
  sessionId: { type: String, default: '' },
});

const reminders = ref([]);
const loading = ref(false);
const creating = ref(false);
const cancellingId = ref('');
const runningId = ref('');
const error = ref('');

const weekdayOptions = [
  { label: '周一', value: 1 }, { label: '周二', value: 2 }, { label: '周三', value: 3 },
  { label: '周四', value: 4 }, { label: '周五', value: 5 }, { label: '周六', value: 6 },
  { label: '周日', value: 0 },
];

const emptyForm = () => ({
  name: '',
  message: '',
  frequency: 'once',
  runAt: '',
  time: '09:00',
  weekday: 1,
  intervalValue: 30,
  intervalUnit: 'minutes',
  cron: '0 9 * * 1-5',
});
const form = ref(emptyForm());

const disabledPast = (date) => date.getTime() < Date.now() - 60_000;

/** 频率 → 一句话说明（对齐上游 schedules.when 的口径）。 */
function describe(item) {
  if (item.schedule_type === 'once') return '仅一次';
  if (item.schedule_type === 'interval') {
    const seconds = Number(item.interval_seconds || 0);
    if (seconds % 3600 === 0) return `每隔 ${seconds / 3600} 小时`;
    return `每隔 ${Math.round(seconds / 60)} 分钟`;
  }
  return `Cron ${item.cron_expression || ''}${item.timezone ? `（${item.timezone}）` : ''}`;
}

function lastRunLabel(status) {
  if (status === 'sent') return '已送达';
  if (status === 'processed') return '已处理（渠道不支持主动发送）';
  return '失败';
}

function formatTime(value) {
  return formatMessageTime(value) || String(value || '');
}

async function load() {
  if (!props.botId || !props.sessionId) {
    reminders.value = [];
    return;
  }
  loading.value = true;
  try {
    const r = await fetchBotReminders(props.botId, props.sessionId);
    reminders.value = Array.isArray(r?.reminders) ? r.reminders : [];
  } catch (e) {
    reminders.value = [];
    ElMessage.error(e.message || '加载提醒失败');
  } finally {
    loading.value = false;
  }
}

function resetForm() {
  form.value = emptyForm();
  error.value = '';
}

/**
 * 浏览器所在时区。
 *
 * cron 提醒按这个时区的「墙上时间」触发（例如每天 09:00 指当地 09:00），
 * 免得服务器时区不同导致每天提前/延后触发。
 */
function browserTimeZone() {
  try {
    return Intl.DateTimeFormat().resolvedOptions().timeZone || 'Asia/Shanghai';
  } catch {
    return 'Asia/Shanghai';
  }
}

/** 频率 → 后端参数（每天/每周转换成 cron 表达式）。 */
function toPayload() {
  const base = {
    session_id: props.sessionId,
    name: form.value.name.trim(),
    message: form.value.message.trim(),
    timezone: browserTimeZone(),
  };
  if (form.value.frequency === 'once') {
    return {
      ...base,
      schedule_type: 'once',
      run_at: form.value.runAt ? new Date(form.value.runAt).toISOString() : '',
    };
  }
  if (form.value.frequency === 'interval') {
    const seconds = form.value.intervalUnit === 'hours'
      ? form.value.intervalValue * 3600
      : form.value.intervalValue * 60;
    return { ...base, schedule_type: 'interval', interval_seconds: seconds };
  }
  if (form.value.frequency === 'daily') {
    const [hour, minute] = String(form.value.time || '09:00').split(':');
    return { ...base, schedule_type: 'cron', cron_expression: `${Number(minute)} ${Number(hour)} * * *` };
  }
  if (form.value.frequency === 'weekly') {
    const [hour, minute] = String(form.value.time || '09:00').split(':');
    return {
      ...base,
      schedule_type: 'cron',
      cron_expression: `${Number(minute)} ${Number(hour)} * * ${form.value.weekday}`,
    };
  }
  return { ...base, schedule_type: 'cron', cron_expression: form.value.cron.trim() };
}

async function create() {
  error.value = '';
  if (!form.value.name.trim()) {
    error.value = '请填写名称。';
    return;
  }
  if (!form.value.message.trim()) {
    error.value = '请填写提醒内容。';
    return;
  }
  creating.value = true;
  try {
    const r = await createBotReminder(props.botId, toPayload());
    if (r?.ok === false) throw new Error(r.error || '创建失败');
    ElMessage.success('提醒已创建');
    resetForm();
    await load();
  } catch (e) {
    error.value = e.message || '创建失败';
    ElMessage.error(error.value);
  } finally {
    creating.value = false;
  }
}

async function cancel(item) {
  cancellingId.value = item.id;
  try {
    const r = await cancelBotReminder(props.botId, item.id);
    if (r?.ok === false) throw new Error(r.error || '取消失败');
    ElMessage.success('提醒已取消');
    await load();
  } catch (e) {
    ElMessage.error(e.message || '取消失败');
  } finally {
    cancellingId.value = '';
  }
}

async function runNow(item) {
  runningId.value = item.id;
  try {
    const r = await runBotReminder(props.botId, item.id);
    if (r?.ok === false) throw new Error(r.detail || r.error || '执行失败');
    ElMessage.success(r.status === 'sent' ? '提醒已送达' : `提醒已执行（${r.detail || r.status}）`);
    await load();
  } catch (e) {
    ElMessage.error(e.message || '执行失败');
  } finally {
    runningId.value = '';
  }
}

defineExpose({ reload: load });

// 切换会话时重新拉取（弹窗里的组件不会随会话切换重建）。
watch(() => props.sessionId, () => {
  resetForm();
  void load();
});

onMounted(load);
</script>

<style scoped>
.bsr { display: flex; flex-direction: column; gap: 12px; }
.bsr-desc { font-size: 13px; line-height: 1.6; color: var(--el-text-color-regular); }
.bsr-hint { font-size: 12px; color: var(--el-text-color-secondary); }
.bsr-empty { font-size: 13px; color: var(--el-text-color-secondary); padding: 12px 0; text-align: center; }
.bsr-list { list-style: none; margin: 0; padding: 0; max-height: 240px; overflow-y: auto; }
.bsr-item { display: flex; align-items: flex-start; gap: 10px; padding: 8px 0; border-bottom: 1px solid var(--el-border-color-lighter); }
.bsr-item-main { flex: 1; min-width: 0; display: flex; flex-direction: column; gap: 2px; }
.bsr-item-name { font-size: 13px; font-weight: 600; }
.bsr-item-desc, .bsr-item-last { font-size: 12px; color: var(--el-text-color-secondary); }
.bsr-item-actions { display: flex; gap: 6px; flex-shrink: 0; }
.bsr-btn { border: 1px solid var(--el-border-color); border-radius: 4px; background: transparent; color: var(--el-text-color-regular); font-size: 12px; padding: 3px 8px; cursor: pointer; }
.bsr-btn:hover { color: var(--el-color-primary); border-color: var(--el-color-primary); }
.bsr-btn.danger:hover { color: var(--el-color-danger); border-color: var(--el-color-danger); }
.bsr-btn:disabled { opacity: .5; cursor: not-allowed; }
.bsr-create { border-top: 1px solid var(--el-border-color-lighter); padding-top: 12px; display: flex; flex-direction: column; gap: 6px; }
.bsr-create-title { font-size: 13px; font-weight: 600; }
.bsr-label { font-size: 12px; color: var(--el-text-color-secondary); margin-top: 4px; }
.bsr-unit { width: 96px; }
.bsr-create-actions { display: flex; justify-content: flex-end; gap: 8px; margin-top: 8px; }
.bsr-error { font-size: 12px; color: var(--el-color-danger); }
</style>
