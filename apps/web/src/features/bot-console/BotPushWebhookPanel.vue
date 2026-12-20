<template>
  <div v-if="target" class="bl-pw">
    <!-- 新建推送链接（对齐 LangBot 的 sessionPush.create；仅管理员可见） -->
    <el-button v-if="canManage" class="bl-pw-create" size="small" @click="openCreate">
      <el-icon><Plus /></el-icon>新建推送链接
    </el-button>

    <el-table
      v-loading="loading"
      :data="hooks"
      stripe
      border
      size="small"
      empty-text="这个会话还没有推送链接。"
      max-height="300"
      class="bl-pw-table"
    >
      <el-table-column prop="name" label="名称" min-width="120" />
      <el-table-column label="关键词" min-width="140">
        <template #default="{ row }">
          <span v-if="row.keywords?.length">{{ row.keywords.join('、') }}</span>
          <span v-else class="bl-pw-muted">未设置</span>
        </template>
      </el-table-column>
      <el-table-column label="状态" width="90">
        <template #default="{ row }">
          <el-tag size="small" :type="row.enabled ? 'success' : 'info'">{{ row.enabled ? '已启用' : '已停用' }}</el-tag>
        </template>
      </el-table-column>
      <el-table-column label="最近使用" width="170">
        <template #default="{ row }">{{ row.last_used_at ? formatTime(row.last_used_at) : '—' }}</template>
      </el-table-column>
      <el-table-column label="操作" width="380">
        <template #default="{ row }">
          <el-button v-if="canManage" size="small" text :loading="testingUuid === row.uuid" @click="test(row)">发送测试</el-button>
          <el-button v-if="canManage" size="small" text @click="toggle(row)">{{ row.enabled ? '停用' : '启用' }}</el-button>
          <el-button v-if="canManage" size="small" text @click="openEdit(row)">编辑</el-button>
          <el-button v-if="canManage" size="small" text @click="rotateDialog(row)">重置链接</el-button>
          <el-button v-if="canManage" size="small" text @click="copyUrl(row)">复制链接</el-button>
          <el-button v-if="canManage" size="small" text type="danger" @click="remove(row)">删除</el-button>
        </template>
      </el-table-column>
      <el-table-column type="expand">
        <template #default="{ row }">
          <div class="bl-pw-detail">
            <!-- 入站地址是凭证：非管理员看不到（对齐 LangBot 的 sessionPush.credentialsHidden） -->
            <div v-if="canManage">
              入站地址：<code>{{ absoluteUrl(row) }}</code>
            </div>
            <div v-else class="bl-pw-muted">仅管理员可以查看和复制链接。</div>
            <div>
              签名校验：
              <template v-if="row.secret">
                <code v-if="canManage">{{ showSecrets[row.uuid] ? row.secret : '••••••••' }}</code>
                <span v-else class="bl-pw-muted">—</span>
                <template v-if="canManage">
                  <el-button size="small" text @click="toggleSecret(row.uuid)">
                    {{ showSecrets[row.uuid] ? '隐藏密钥' : '显示密钥' }}
                  </el-button>
                  <el-button size="small" text @click="copySecret(row)">复制密钥</el-button>
                </template>
              </template>
              <span v-else class="bl-pw-muted">{{ canManage ? '未开启' : '—' }}</span>
            </div>
            <div v-if="row.last_error" class="bl-pw-error">最近错误：{{ row.last_error }}</div>
          </div>
        </template>
      </el-table-column>
    </el-table>

    <!-- 新建 / 编辑：表单只有 name / keywords / 签名（对齐 LangBot 的 WebhookForm） -->
    <el-dialog v-model="formVisible" :title="editing ? '编辑推送链接' : '新建推送链接'" width="520px">
      <div class="bl-pw-field">
        <label class="bl-pw-label">名称</label>
        <el-input v-model="form.name" placeholder="例如：告警推送" />
      </div>
      <div class="bl-pw-field">
        <label class="bl-pw-label">关键词（可选）</label>
        <el-input v-model="keywordText" placeholder="多个关键词用逗号分隔" />
        <div class="bl-hint">消息里有任一关键词才会发送。</div>
      </div>
      <div class="bl-pw-field">
        <label class="bl-pw-label">签名校验</label>
        <el-switch v-model="form.secret_enabled" />
        <div class="bl-hint">开启后，外部系统需按飞书方式签名。</div>
      </div>
      <template #footer>
        <el-button @click="formVisible = false">取消</el-button>
        <el-button type="primary" :loading="saving" @click="save">
          {{ editing ? '保存' : '创建' }}
        </el-button>
      </template>
    </el-dialog>

    <!-- 重置链接：可同时重置签名密钥（对齐 LangBot 的 rotate(resetSecret)） -->
    <el-dialog v-model="rotateVisible" title="重置推送链接？" width="420px" append-to-body>
      <p class="bl-pw-hint">会生成新的链接，旧链接立即失效，需要在外部系统里换成新链接。</p>
      <el-checkbox v-model="resetSecret">同时重置签名密钥</el-checkbox>
      <template #footer>
        <el-button @click="rotateVisible = false">取消</el-button>
        <el-button type="primary" :loading="rotating" @click="confirmRotate">重置链接</el-button>
      </template>
    </el-dialog>
  </div>
</template>

<script setup>
import { computed, onMounted, ref } from 'vue';
import { ElMessage, ElMessageBox } from 'element-plus';
import { Plus } from '@element-plus/icons-vue';
import {
  createPushWebhook, deletePushWebhook, fetchPushWebhooks, rotatePushWebhook, updatePushWebhook,
  testPushWebhook,
} from './bot-api.js';
import { sessionTarget } from './session-monitor.js';

/**
 * 会话推送链接管理（对齐 LangBot 的 session_push + SessionPushWebhooks）。
 *
 * 外部系统 POST 到 /open-apis/bot/v2/hook/{token}，机器人把内容投到指定会话。
 * 本项目没有主动发消息的通道，投递走「入站 → 管线 → 处理器 → 网关回复」，
 * 因此推送的内容会被机器人当成用户发来的消息处理。
 *
 * 文案与交互口径逐字对齐 LangBot 的 web/src/i18n/locales/session-push/zh-Hans.ts：
 *  - 术语一律叫「推送链接」（push link），不叫「webhook」；
 *  - 目标由会话推导（sessionTarget），表单里不手填；
 *  - 链接与签名密钥是凭证，仅管理员可见（对齐上游 canManage / credentialsHidden）。
 */
const props = defineProps({
  /** 机器人 id。 */
  botId: { type: String, default: '' },
  /** 所属会话 id（推送链接按会话维度管理）。 */
  sessionId: { type: String, default: '' },
  /** 是否可管理（对齐 LangBot 的 canManage：链接与密钥只对管理员可见）。 */
  canManage: { type: Boolean, default: true },
});
const emit = defineEmits(['changed']);

const hooks = ref([]);
const loading = ref(false);
const formVisible = ref(false);
const saving = ref(false);
const editing = ref(null);
const form = ref(emptyForm());
const keywordText = ref('');
/** 密钥显示/隐藏（对齐 LangBot 的 showSecret）。 */
const showSecrets = ref({});
const rotateVisible = ref(false);
const rotateTarget = ref(null);
const resetSecret = ref(false);
const rotating = ref(false);
/** 正在测试的推送链接 uuid（按钮 loading）。 */
const testingUuid = ref('');

/** 投递目标（对齐 LangBot 的 sessionTarget）：群成员会话的目标是整群。 */
const target = computed(() => sessionTarget(props.sessionId));

function emptyForm() {
  return {
    name: '',
    keywords: [],
    secret_enabled: false,
  };
}

const keywordList = computed(() => keywordText.value.split(/[,，\n]/).map((x) => x.trim()).filter(Boolean));

/** 入站地址（绝对地址，便于直接复制给外部系统）。 */
function absoluteUrl(row) {
  const origin = typeof window !== 'undefined' ? window.location.origin : '';
  return `${origin}${row.url}`;
}

async function load() {
  if (!props.botId) return;
  loading.value = true;
  try {
    const r = await fetchPushWebhooks(props.botId, props.sessionId);
    hooks.value = Array.isArray(r?.items) ? r.items : [];
  } catch (e) {
    hooks.value = [];
    ElMessage.error(e.message || '加载推送链接失败');
  } finally {
    loading.value = false;
  }
}

function openCreate() {
  editing.value = null;
  form.value = emptyForm();
  keywordText.value = '';
  formVisible.value = true;
}

/** 编辑已有推送链接（对齐 LangBot 的 Pencil 入口：只改名称、关键词与签名）。 */
function openEdit(row) {
  editing.value = row;
  form.value = {
    name: row.name || '',
    keywords: Array.isArray(row.keywords) ? [...row.keywords] : [],
    secret_enabled: !!row.secret,
  };
  keywordText.value = (row.keywords || []).join(', ');
  formVisible.value = true;
}

async function save() {
  if (!props.botId) return;
  const name = String(form.value.name || '').trim() || '告警推送';
  saving.value = true;
  try {
    if (editing.value) {
      // 对齐上游的 update：只带名称、关键词与签名开关。
      const r = await updatePushWebhook(props.botId, editing.value.uuid, {
        name,
        keywords: keywordList.value,
        secret_enabled: !!form.value.secret_enabled,
      });
      if (r?.ok === false) throw new Error(r.error || '保存失败');
      ElMessage.success('已保存');
    } else {
      // 对齐上游的 create：目标由会话推导，不手填。
      if (!target.value) {
        ElMessage.warning('当前会话无法解析推送目标');
        return;
      }
      const r = await createPushWebhook(props.botId, {
        name,
        target_type: target.value.target_type,
        target_id: target.value.target_id,
        session_id: props.sessionId,
        keywords: keywordList.value,
        secret_enabled: !!form.value.secret_enabled,
      });
      if (r?.ok === false) throw new Error(r.error || '保存失败');
      ElMessage.success('推送链接已创建');
    }
    formVisible.value = false;
    await load();
    emit('changed');
  } catch (e) {
    ElMessage.error(e.message || '保存失败');
  } finally {
    saving.value = false;
  }
}

async function toggle(row) {
  try {
    const r = await updatePushWebhook(props.botId, row.uuid, { enabled: !row.enabled });
    if (r?.ok === false) throw new Error(r.error || '保存失败');
    await load();
  } catch (e) {
    ElMessage.error(e.message || '保存失败');
  }
}

/**
 * 测试推送：往这条推送链接的目标会话发一条测试消息，
 * 走的是真实的「入站 → 管线 → 处理器 → 网关回复」链路（对齐 LangBot 的 webhook 测试）。
 */
async function test(row) {
  if (!props.botId || !row?.uuid) return;
  testingUuid.value = row.uuid;
  try {
    const r = await testPushWebhook(props.botId, row.uuid);
    if (r?.ok === false) throw new Error(r.error || '测试发送失败');
    ElMessage.success(r?.reply ? `测试消息已发送，机器人回复：${r.reply}` : '测试消息已发送');
  } catch (e) {
    ElMessage.error(e.message || '测试发送失败');
  } finally {
    testingUuid.value = '';
  }
}

function rotateDialog(row) {
  rotateTarget.value = row;
  resetSecret.value = false;
  rotateVisible.value = true;
}

async function confirmRotate() {
  if (!rotateTarget.value) return;
  rotating.value = true;
  try {
    const r = await rotatePushWebhook(props.botId, rotateTarget.value.uuid, resetSecret.value);
    if (r?.ok === false) throw new Error(r.error || '保存失败');
    rotateVisible.value = false;
    showSecrets.value = { ...showSecrets.value, [rotateTarget.value.uuid]: false };
    ElMessage.success('链接已重置');
    await load();
    emit('changed');
  } catch (e) {
    ElMessage.error(e.message || '保存失败');
  } finally {
    rotating.value = false;
  }
}

function toggleSecret(uuid) {
  showSecrets.value = { ...showSecrets.value, [uuid]: !showSecrets.value[uuid] };
}

async function copySecret(row) {
  try {
    await navigator.clipboard.writeText(row.secret || '');
    ElMessage.success('密钥已复制');
  } catch {
    ElMessage.warning('复制失败，请手动复制：' + (row.secret || ''));
  }
}

async function remove(row) {
  try {
    await ElMessageBox.confirm(
      `删除「${row.name}」后，使用这个链接的推送会立即失败。`,
      '删除推送链接？',
      { type: 'warning' },
    );
  } catch {
    return;
  }
  try {
    const r = await deletePushWebhook(props.botId, row.uuid);
    if (r?.ok === false) throw new Error(r.error || '删除失败');
    ElMessage.success('推送链接已删除');
    await load();
    emit('changed');
  } catch (e) {
    ElMessage.error(e.message || '删除失败');
  }
}

async function copyUrl(row) {
  const url = absoluteUrl(row);
  try {
    await navigator.clipboard.writeText(url);
    ElMessage.success('链接已复制');
  } catch {
    ElMessage.warning('复制失败，请手动复制：' + url);
  }
}

function formatTime(value) {
  if (!value) return '—';
  const d = new Date(value);
  const pad = (n) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())} ${pad(d.getHours())}:${pad(d.getMinutes())}`;
}

onMounted(load);
</script>

<style scoped>
.bl-pw { margin-top: 12px; }
.bl-pw-create { margin-bottom: 8px; }
.bl-pw-hint { font-size: 12px; color: var(--el-text-color-secondary); margin: 0 0 8px; }
.bl-pw-muted { color: var(--el-text-color-placeholder); }
.bl-pw-detail { font-size: 12px; color: var(--el-text-color-secondary); display: flex; flex-direction: column; gap: 4px; }
.bl-pw-detail code { font-family: var(--el-font-family-monospace, monospace); word-break: break-all; }
.bl-pw-error { color: var(--el-color-danger); }
.bl-pw-field { display: flex; flex-direction: column; gap: 4px; margin-bottom: 12px; }
.bl-pw-label { font-size: 12px; color: var(--el-text-color-regular); }
</style>
