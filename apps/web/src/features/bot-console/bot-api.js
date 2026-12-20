/**
 * 机器人控制台的新增接口（会话重置/详情、推送链接、平台命令同步、事件调试）。
 *
 * 为什么单独放这里：共享的 dashboards.js 已经放了一部分机器人接口，
 * 但本次新增的能力都只属于机器人模块，放在 feature 内可以让改动范围
 * 收敛在 bots 模块里，不必再动共享层。
 */
import { request } from '@shared/api/request.js';

const enc = encodeURIComponent;
const j = (body) => ({
  method: 'POST',
  headers: { 'Content-Type': 'application/json' },
  body: JSON.stringify(body || {}),
});

/**
 * 提交微信手机上显示的数字（对齐 LangBot 的 POST /weixin/login/verify/<session_id>）。
 * 只确认验证码，结果由下一次扫码状态轮询返回。
 */
export function verifyBotQrLogin(sessionId, verifyCode) {
  return request(`/bot/login/qr/verify/${enc(sessionId)}`, j({ verify_code: verifyCode }));
}

/**
 * 重置会话上下文：只清模型上下文，会话本身与监控历史保留。
 *
 * 对齐上游 LangBot POST /monitoring/sessions/reset-context：session id 放在 body 里，
 * 不进路由分段 —— 钉钉 conversationId 含 '/' 时不会被中间层拆成两段。
 */
export function resetSessionContext(botId, sessionId) {
  return request('/bot/sessions/reset-context', j({ bot_id: botId || '', session_id: String(sessionId || '') }));
}

/** 会话清单（对齐 LangBot GET /api/v1/monitoring/sessions）。 */
export function fetchBotSessionsForMonitor(botId, options = {}) {
  const q = new URLSearchParams();
  q.set('botId', String(botId || ''));
  q.set('limit', String(options.limit ?? 20));
  q.set('offset', String(options.offset ?? 0));
  if (options.startTime) q.set('startTime', options.startTime);
  if (options.endTime) q.set('endTime', options.endTime);
  if (options.userQuery) q.set('userQuery', options.userQuery);
  if (options.launcherId) q.set('launcherId', options.launcherId);
  if (typeof options.isActive === 'boolean') q.set('isActive', String(options.isActive));
  return request(`/bot/sessions?${q.toString()}`);
}

/**
 * 会话消息详情（对齐 LangBot GET /api/v1/monitoring/messages）。
 *
 * 上游把 session id 放在 query（?sessionId=…），不参与路由分段：
 * 群聊 session_id 形如 groupmember_<len>_<base64 conversationId>_<userId>，
 * base64 里可能含 '/'，放进路径段会被中间层解码成两段而 404。
 */
export function fetchSessionMessages(sessionId, limit = 50, offset = 0, botId = '') {
  const q = new URLSearchParams();
  q.set('sessionId', String(sessionId || ''));
  q.set('limit', String(limit));
  q.set('offset', String(offset));
  if (botId) q.set('botId', String(botId));
  return request(`/bot/sessions/messages?${q.toString()}`);
}

/** 会话分析（对齐 LangBot GET /api/v1/monitoring/sessions/:id/analysis）。 */
export function fetchSessionAnalysis(botId, sessionId, startTime = '', endTime = '') {
  const q = new URLSearchParams();
  q.set('botId', String(botId || ''));
  if (startTime) q.set('startTime', startTime);
  if (endTime) q.set('endTime', endTime);
  return request(`/bot/sessions/${enc(sessionId)}/analysis?${q.toString()}`);
}

/* ── 会话提醒（对齐 LangBot 的 conversation 调度任务 + ChatReminders） ── */

/** 某会话的提醒列表。 */
export function fetchBotReminders(botId, sessionId) {
  const q = new URLSearchParams();
  if (sessionId) q.set('session_id', String(sessionId));
  return request(`/bot/bots/${enc(botId)}/reminders?${q.toString()}`);
}

/** 新建一条会话提醒。 */
export function createBotReminder(botId, payload) {
  return request(`/bot/bots/${enc(botId)}/reminders`, j(payload));
}

/** 取消（归档）一条提醒。 */
export function cancelBotReminder(botId, uuid) {
  return request(`/bot/bots/${enc(botId)}/reminders/${enc(uuid)}`, { method: 'DELETE' });
}

/** 立即执行一次提醒（验证链路是否真的通）。 */
export function runBotReminder(botId, uuid) {
  return request(`/bot/bots/${enc(botId)}/reminders/${enc(uuid)}/run`, j({}));
}

/** 反馈列表（对齐 LangBot GET /api/v1/monitoring/feedback）。 */
export function fetchBotFeedback(botId, { sessionId = '', limit = 50, offset = 0 } = {}) {
  const q = new URLSearchParams();
  if (botId) q.set('botId', String(botId));
  if (sessionId) q.set('sessionId', String(sessionId));
  q.set('limit', String(limit));
  q.set('offset', String(offset));
  return request(`/bot/feedback?${q.toString()}`);
}

/** 反馈统计（对齐 LangBot GET /api/v1/monitoring/feedback/stats）。 */
export function fetchBotFeedbackStats(botId) {
  const q = new URLSearchParams();
  if (botId) q.set('botId', String(botId));
  return request(`/bot/feedback/stats?${q.toString()}`);
}

/**
 * 机器人日志（对齐 LangBot 的 POST /api/v1/platform/bots/{id}/logs）。
 *
 * from_index=-1 表示取到最新；max_count 限制单次条数。
 */
export function fetchBotLogs(botId, { from_index: fromIndex = -1, max_count: maxCount = 100 } = {}) {
  return request(`/bot/bots/${enc(botId)}/logs`, j({ from_index: fromIndex, max_count: maxCount }));
}

/**
 * 从公众号导入自定义菜单（对齐 LangBot 的 menu.import_console）。
 *
 * 不传 selfmenu 表示「从平台拉取」；传了表示用户把微信的菜单响应粘贴了进来。
 */
export function importBotMenu(botId, selfmenu) {
  return request(`/bot/bots/${enc(botId)}/menu/import`, j(selfmenu ? { selfmenu } : {}));
}

/** 平台命令注册计划（对齐 LangBot 的 build_command_plan）。 */
export function fetchPlatformCommands(botId) {
  return request(`/bot/bots/${enc(botId)}/platform-commands`);
}

/** 同步平台命令（对齐 LangBot 的 sync_bot_platform_commands）。 */
export function syncPlatformCommands(botId) {
  return request(`/bot/bots/${enc(botId)}/platform-commands/sync`, j({}));
}

/** 推送 webhook 列表（对齐 LangBot 的 push-webhooks 列表）。 */
export function fetchPushWebhooks(botId, sessionId) {
  const q = sessionId ? `?session_id=${enc(sessionId)}` : '';
  return request(`/bot/bots/${enc(botId)}/push-webhooks${q}`);
}

/** 创建推送 webhook。 */
export function createPushWebhook(botId, payload) {
  return request(`/bot/bots/${enc(botId)}/push-webhooks`, j(payload));
}

/** 修改推送 webhook。 */
export function updatePushWebhook(botId, uuid, payload) {
  return request(`/bot/bots/${enc(botId)}/push-webhooks/${enc(uuid)}`, {
    method: 'PUT',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(payload || {}),
  });
}

/** 删除推送 webhook。 */
export function deletePushWebhook(botId, uuid) {
  return request(`/bot/bots/${enc(botId)}/push-webhooks/${enc(uuid)}`, { method: 'DELETE' });
}

/** 轮换推送 webhook 的 token（可选同时重置签名密钥）。 */
export function rotatePushWebhook(botId, uuid, resetSecret = false) {
  return request(`/bot/bots/${enc(botId)}/push-webhooks/${enc(uuid)}/rotate`, j({ reset_secret: resetSecret }));
}

/**
 * 测试推送 webhook（对齐 LangBot POST /<hook_uuid>/test）。
 * 用固定测试文案走真实投递链路，返回目标是否收到。
 */
export function testPushWebhook(botId, uuid, text) {
  return request(`/bot/bots/${enc(botId)}/push-webhooks/${enc(uuid)}/test`, j({ text }));
}

/**
 * 插件市场目录（本部署真实注册的处理器 + 当前机器人的安装状态）。
 *
 * 与 LangBot 的远程插件商店不同：这里没有远程目录，只有本机注册好的处理器。
 */
export function fetchBotPlugins(botId) {
  const q = new URLSearchParams();
  if (botId) q.set('botId', String(botId));
  return request(`/bot/plugins?${q.toString()}`);
}

/** 安装插件：把处理器接到该机器人的路由规则末尾（兜底规则）。 */
export function installBotPlugin(pluginId, botId) {
  return request(`/bot/plugins/${enc(pluginId)}/install`, j({ botId }));
}

/** 卸载插件：移除该机器人在这个插件上的路由规则。 */
export function uninstallBotPlugin(pluginId, botId) {
  return request(`/bot/plugins/${enc(pluginId)}?botId=${enc(botId)}`, { method: 'DELETE' });
}

/** 启用/停用插件：切换该路由规则是否生效。 */
export function setBotPluginEnabled(pluginId, botId, enabled) {
  return request(`/bot/plugins/${enc(pluginId)}/enabled`, {
    method: 'PUT',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ botId, enabled: !!enabled }),
  });
}

/* ---- 独立流水线（对齐 LangBot /api/v1/pipelines 的 CRUD + copy） ---- */

const jPut = (body) => ({
  method: 'PUT',
  headers: { 'Content-Type': 'application/json' },
  body: JSON.stringify(body || {}),
});

export function fetchPipelines() { return request('/bot/pipelines'); }
export function fetchPipeline(id) { return request(`/bot/pipelines/${enc(id)}`); }
/** 流水线运行日志（命中/投递/失败与耗时，对齐 LangBot PipelineMonitoringTab）。 */
export function fetchPipelineRuns(id, limit = 50) { return request(`/bot/pipelines/${enc(id)}/runs?limit=${limit}`); }
export function createPipeline(payload) { return request('/bot/pipelines', j(payload)); }
export function updatePipeline(id, payload) { return request(`/bot/pipelines/${enc(id)}`, jPut(payload)); }
export function copyPipeline(id) { return request(`/bot/pipelines/${enc(id)}/copy`, j({})); }
export function deletePipeline(id) { return request(`/bot/pipelines/${enc(id)}`, { method: 'DELETE' }); }
