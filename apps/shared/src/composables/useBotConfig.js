import { reactive, ref } from 'vue';

import {
  fetchBotConfig, saveBotConfig, reloadBot, fetchBotStatus,
  fetchBotCredentials, saveBotCredentials, patchBot,
  fetchBotChannels, fetchBotDiagnostics,
} from '../api/dashboards.js';
import { coerceExtra, isDisplayField, serializeFieldValue } from '../utils/dynamic-form.js';

/** 与后端 BotConfigService.SECRET_MASK 保持一致。 */
export const SECRET_MASK = '******';

/** 静态兜底：后端 /bot/channels 未返回时的最小元数据；真实来源以 Manifest 为准。 */
export const CHANNEL_META = {
  dingtalk: {
    label: '钉钉',
    clientIdLabel: 'AppKey',
    secretLabel: 'AppSecret',
    secretHint: '钉钉应用 AppKey / AppSecret',
    extra: [],
    capabilities: ['text', 'markdown', 'card', 'stream'],
    supported: true,
  },
  wecom: {
    label: '企业微信',
    clientIdLabel: 'BotID',
    secretLabel: 'Secret',
    secretHint: '企微智能机器人长连接 BotID / 专用 Secret',
    extra: [],
    capabilities: ['text', 'markdown'],
    supported: true,
  },
  feishu: {
    label: '飞书',
    clientIdLabel: 'AppID',
    secretLabel: 'AppSecret',
    secretHint: '网关实现中，暂不可配置',
    extra: [{ key: 'encryptKey', label: 'Encrypt Key', placeholder: '事件加密密钥（可选）' }],
    capabilities: [],
    supported: false,
  },
};

/* 模块级共享状态：Bot 管理各页签共用同一份数据与连接轮询 */
const bot = reactive({ botEnabled: true });
const savingBot = ref(false);
const reloadingBot = ref(false);

const status = reactive({ gatewayConnected: null, botEnabled: true, bots: [], connections: [], detail: '' });
const lastUpdated = ref('');

/** 渠道 Manifest（来自后端），驱动凭据表单与能力说明。 */
const channels = ref([]);
/** 诊断快照：事件流、计数、实例自检。 */
const diagnostics = reactive({ events: [], stats: {}, checks: [], details: [] });

const creds = ref([]);
const credsLoading = ref(false);

const credDialog = ref(false);
const credEditing = ref(false);
const savingCred = ref(false);
const credForm = reactive({ id: '', label: '', clientId: '', secret: '', enabled: true, hasSecret: false, type: 'dingtalk', extra: {}, aiCardTyping: true });

let pollTimer = null;
let consumerCount = 0;

/** 优先用后端清单，兜底静态元数据（避免接口异常时整页空白）。 */
export function channelMeta(t) {
  const item = channels.value.find((c) => c.type === t || c.aliases?.includes(t));
  if (item) {
    const clientField = item.credentialFields?.find((f) => f.key === 'clientId');
    const secretField = item.credentialFields?.find((f) => f.secret);
    return {
      ...item,
      clientIdLabel: clientField?.label || '应用ID',
      secretLabel: secretField?.label || 'Secret',
      secretHint: item.description || '',
      // 只留可填写的凭据字段：内置槽位与展示型字段（扫码入口 / 只读系统项）不是凭据。
      extra: (item.credentialFields || [])
        .filter((f) => f.key !== 'clientId' && f.key !== 'secret' && !isDisplayField(f))
        .map((f) => ({ ...f, key: f.key.startsWith('extra.') ? f.key.slice(6) : f.key })),
    };
  }
  return { type: t, ...(CHANNEL_META[t] || CHANNEL_META.dingtalk) };
}

export function channelLabel(t) {
  return channelMeta(t).label;
}

export function isChannelSupported(t) {
  return channelMeta(t).supported !== false;
}

/** 渠道清单能力门控：只有具备 stream 能力的渠道才可配置/提交 AI 卡片打字效果。 */
export function canCardTyping(t) {
  return (channelMeta(t).capabilities || []).includes('stream');
}

export function useBotConfig() {

  /* ── 加载 ─────────────────────────────────────────── */
  async function loadBot() {
    try {
      const r = await fetchBotConfig();
      const c = (r && r.config) || {};
      bot.botEnabled = c.botEnabled !== false;
    } catch (e) { ElMessage.error(e.message || '加载机器人配置失败'); }
  }
  async function loadStatus() {
    try {
      const r = await fetchBotStatus();
      status.gatewayConnected = !!r.gatewayConnected;
      status.botEnabled = !!r.botEnabled;
      status.bots = Array.isArray(r.bots) ? r.bots : [];
      status.connections = Array.isArray(r.connections) ? r.connections : [];
      lastUpdated.value = new Date().toLocaleTimeString();
    } catch (e) { ElMessage.error(e.message || '加载机器人状态失败'); }
  }
  async function loadCredentials() {
    credsLoading.value = true;
    try {
      const r = await fetchBotCredentials();
      creds.value = Array.isArray(r.groups) ? r.groups : [];
    } catch (e) { ElMessage.error(e.message || '加载凭据分组失败'); }
    finally { credsLoading.value = false; }
  }
  async function loadChannels() {
    try {
      const r = await fetchBotChannels();
      channels.value = Array.isArray(r?.channels) ? r.channels : [];
    } catch (e) { ElMessage.error(e.message || '加载渠道清单失败'); }
  }
  async function loadDiagnostics() {
    try {
      const r = await fetchBotDiagnostics();
      Object.assign(diagnostics, {
        events: Array.isArray(r?.events) ? r.events : [],
        stats: r?.stats || {},
        checks: Array.isArray(r?.checks) ? r.checks : [],
        details: Array.isArray(r?.diagnostics) ? r.diagnostics : [],
      });
    } catch (e) {
      // 诊断是辅助能力，轮询失败不打扰用户；手动打开诊断页时仍会重新拉取。
    }
  }
  async function loadAll() {
    await Promise.all([loadBot(), loadStatus(), loadCredentials(), loadChannels(), loadDiagnostics()]);
  }

  /* ── 全局开关（开关即保存，并触发连接重建） ──────── */
  async function saveBot(v) {
    if (typeof v === 'boolean') bot.botEnabled = v;
    savingBot.value = true;
    try {
      const r = await saveBotConfig({ botEnabled: bot.botEnabled });
      if (r.reload) status.detail = r.reload.detail;
      ElMessage.success('总开关已更新' + (r.reload && r.reload.detail ? '（' + r.reload.detail + '）' : ''));
      await loadStatus();
    } catch (e) { ElMessage.error(e.message || '保存失败'); }
    finally { savingBot.value = false; }
  }
  async function doReload() {
    reloadingBot.value = true;
    try {
      const r = await reloadBot();
      if (r.reload) status.detail = r.reload.detail;
      ElMessage.success((r.reload && r.reload.detail) ? r.reload.detail : '已重新连接');
      await loadStatus();
    } catch (e) { ElMessage.error(e.message || '重连失败'); }
    finally { reloadingBot.value = false; }
  }

  /* ── 机器人与实例绑定 / 启停 ──────────────────────── */
  async function toggleBot(row, v) {
    row._saving = true;
    try {
      const r = await patchBot(row.botId, { enabled: v });
      if (!r.ok) ElMessage.error(r.error || '操作失败');
      else ElMessage.success((v ? '已启用 ' : '已停用 ') + row.displayName);
    } catch (e) { ElMessage.error(e.message || '操作失败'); }
    finally { row._saving = false; await loadStatus(); }
  }
  async function bindBot(row, v) {
    row._binding = true;
    try {
      const r = await patchBot(row.botId, { credentialsRef: v });
      if (!r.ok) ElMessage.error(r.error || '绑定失败');
      else ElMessage.success('已绑定 ' + row.displayName + ' → ' + (v || '未绑定'));
    } catch (e) { ElMessage.error(e.message || '绑定失败'); }
    finally { row._binding = false; await loadStatus(); }
  }
  async function renameInstance(row, name) {
    const n = (name || '').trim();
    if (!n) { ElMessage.error('名称不能为空'); return; }
    row._saving = true;
    try {
      const r = await patchBot(row.botId, { displayName: n });
      if (!r.ok) ElMessage.error(r.error || '重命名失败');
      else ElMessage.success('已更新实例名称');
    } catch (e) { ElMessage.error(e.message || '操作失败'); }
    finally { row._saving = false; await loadStatus(); }
  }
  async function setBotTimeout(row, v) {
    const n = Number(v);
    if (!Number.isFinite(n) || n < 5 || n > 600) { ElMessage.error('查询超时需在 5~600 秒之间'); return; }
    row._saving = true;
    try {
      const r = await patchBot(row.botId, { queryTimeout: n });
      if (!r.ok) ElMessage.error(r.error || '操作失败');
      else ElMessage.success('已更新查询超时');
    } catch (e) { ElMessage.error(e.message || '操作失败'); }
    finally { row._saving = false; await loadStatus(); }
  }

  function refConnected(ref) {
    return !!status.connections.find((c) => c.ref === ref && c.connected);
  }
  function connOf(ref) {
    return status.connections.find((c) => c.ref === ref) || null;
  }
  function findCred(id) { return creds.value.find((c) => c.id === id); }
  function credExists(id) { return !!findCred(id); }
  function credEnabled(id) { const c = findCred(id); return !!c && c.enabled !== false; }
  function credHasSecret(id) { const c = findCred(id); return !!c && !!c.hasSecret; }
  function channelMismatch(row) {
    if (!row.credentialsRef) return false;
    const c = findCred(row.credentialsRef);
    if (!c) return false;
    return (c.type || 'dingtalk') !== (row.type || 'dingtalk');
  }

  /* ── 凭据分组 CRUD ────────────────────────────────── */
  function openCredAdd() {
    Object.assign(credForm, { id: '', label: '', clientId: '', secret: '', enabled: true, hasSecret: false, type: 'dingtalk', extra: {}, aiCardTyping: true });
    credEditing.value = false;
    credDialog.value = true;
  }
  function openCredEdit(row) {
    Object.assign(credForm, {
      id: row.id, label: row.label, clientId: row.clientId,
      secret: row.hasSecret ? SECRET_MASK : '',
      enabled: row.enabled, hasSecret: !!row.hasSecret,
      type: row.type || 'dingtalk',
      // 后端把 extra 存成字符串，按字段类型还原（布尔开关否则会被当成真值）。
      extra: coerceExtra(row.extra || {}, channelMeta(row.type || 'dingtalk').extra),
      aiCardTyping: row.aiCardTyping !== false,
    });
    credEditing.value = true;
    credDialog.value = true;
  }
  /** 只提交 DTO 白名单字段；secret 传 ****** 时后端恢复原值，打字开关按渠道能力门控。 */
  function credToPayload(c) {
    const base = {
      id: c.id, label: c.label || c.id, clientId: c.clientId, secret: c.secret || '',
      enabled: c.enabled !== false, type: c.type || 'dingtalk', extra: serializeExtra(c),
    };
    return canCardTyping(base.type) ? { ...base, aiCardTyping: c.aiCardTyping !== false } : base;
  }
  /** 动态字段按清单类型转成字符串：后端只接受字符串形式的 extra。 */
  function serializeExtra(c) {
    const fields = channelMeta(c.type || 'dingtalk').extra || [];
    const out = {};
    for (const [k, v] of Object.entries(c.extra || {})) {
      const f = fields.find((x) => x.key === k);
      out[k] = f ? serializeFieldValue(f, v) : String(v ?? '');
    }
    return out;
  }
  function typeLabel(t) {
    return channelLabel(t);
  }
  async function saveCred() {
    if (!credForm.id.trim()) { ElMessage.error('凭证ID不能为空'); return; }
    if (!credForm.clientId.trim()) { ElMessage.error('Client ID不能为空'); return; }
    if (!isChannelSupported(credForm.type)) {
      ElMessage.error(channelLabel(credForm.type) + '渠道暂未实现，无法保存');
      return;
    }
    if (!credEditing.value && (!credForm.secret.trim() || credForm.secret === SECRET_MASK)) {
      ElMessage.error('新增凭据必须填写 Secret');
      return;
    }
    const next = credEditing.value
      ? creds.value.map((c) => (c.id === credForm.id ? credToPayload(credForm) : credToPayload(c)))
      : [...creds.value.map(credToPayload), credToPayload(credForm)];
    savingCred.value = true;
    try {
      const r = await saveBotCredentials(next);
      if (!r.ok) { ElMessage.error(r.error || '保存失败'); return; }
      creds.value = r.groups || [];
      credDialog.value = false;
      ElMessage.success('凭据已保存');
      await loadStatus();
    } catch (e) { ElMessage.error(e.message || '保存失败'); }
    finally { savingCred.value = false; }
  }
  async function deleteCred(row) {
    if (status.bots.some((b) => b.credentialsRef === row.id)) {
      ElMessage.error('该凭据正被机器人实例引用，请先在实例中解绑');
      return;
    }
    const next = creds.value.filter((c) => c.id !== row.id).map(credToPayload);
    try {
      const r = await saveBotCredentials(next);
      if (!r.ok) { ElMessage.error(r.error || '删除失败'); return; }
      creds.value = r.groups || [];
      ElMessage.success('凭据已删除');
      await loadStatus();
    } catch (e) { ElMessage.error(e.message || '删除失败'); }
  }

  /* ── 轮询（按引用计数，仅最后一个页签卸载时停） ───── */
  function activate() {
    consumerCount++;
    if (!pollTimer) {
      pollTimer = setInterval(() => { void loadStatus(); void loadDiagnostics(); }, 15000);
    }
  }
  function deactivate() {
    consumerCount = Math.max(0, consumerCount - 1);
    if (consumerCount === 0 && pollTimer) { clearInterval(pollTimer); pollTimer = null; }
  }

  return {
    bot, savingBot, reloadingBot, status, lastUpdated, creds, credsLoading,
    credDialog, credEditing, savingCred, credForm, channels, diagnostics,
    loadAll, loadStatus, loadChannels, loadDiagnostics, saveBot, doReload,
    toggleBot, bindBot, renameInstance, setBotTimeout,
    refConnected, connOf, findCred, credExists, credEnabled, credHasSecret, channelMismatch,
    openCredAdd, openCredEdit, saveCred, deleteCred, credToPayload, typeLabel,
    channelMeta, channelLabel, isChannelSupported, canCardTyping,
    activate, deactivate,
  };
}
