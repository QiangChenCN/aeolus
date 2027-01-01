// 看板 / 业务模块接口封装。取代原原生 app 各视图里散落的 fetch 调用。
import { request } from './request.js';

const enc = encodeURIComponent;
const j = (body) => ({
  method: 'POST',
  headers: { 'Content-Type': 'application/json' },
  body: JSON.stringify(body),
});

/* ============ 运行记录 ============ */
export function fetchHistory() { return request('/history'); }

/* ============ 自动任务（Cron） ============ */
export function fetchCron() { return request('/cron'); }
export function postCronList(op, payload = {}) {
  return request('/cron/lists', j(Object.assign({ op }, payload)));
}
export function postCronItem(op, payload = {}) {
  return request('/cron/items', j(Object.assign({ op }, payload)));
}
export function triggerCronItem(itemId) {
  return request('/cron/trigger', j({ item_id: itemId }));
}
/** 全局「自动执行」总开关：paused=true 暂停全部自动任务的点火与重试。 */
export function setCronAutoPaused(paused) {
  return request('/cron/auto-paused', j({ paused }));
}
export function importCron(lists, items) {
  return request('/cron/import', j({ lists, items }));
}
export function fetchCronRuns(itemId, limit = 20) {
  return request('/cron/runs?item_id=' + enc(itemId) + '&limit=' + limit);
}
/* ============ 后台固定周期同步 ============ */
export function fetchBackgroundSync() { return request('/background-sync'); }
export function runBackgroundSync(jobKey) { return request('/background-sync/run', j({ job_key: jobKey })); }
/** intervalSec 传 null 恢复默认周期。 */
export function saveBackgroundSyncInterval(jobKey, intervalSec) {
  return request('/background-sync/interval', j({ job_key: jobKey, intervalSec }));
}
/** startTime 为北京时间 HH:MM，传 null 恢复默认开始时间。 */
export function saveBackgroundSyncStartTime(jobKey, startTime) {
  return request('/background-sync/start-time', j({ job_key: jobKey, startTime }));
}

/* 自动任务页：调度触发的运行记录 + 今日统计 + 下次执行 */
export function fetchCronAutoRuns(status = '', limit = 100) {
  const p = [];
  if (status) p.push('status=' + enc(status));
  p.push('limit=' + limit);
  return request('/cron/auto-runs?' + p.join('&'));
}

/* ============ 群组 ============ */
export function fetchGroups(q) {
  return request('/groups' + (q != null && q !== '' ? '?q=' + enc(q) : ''));
}
export function markGroupUsed(id, title) {
  return request('/groups/used', j({ id, title }));
}
export function forgetGroup(id) {
  return request('/groups/forget', j({ id }));
}

/* ============ 站点目录 ============ */
/* 站点目录的唯一来源是 `GET /api/teams`（数据来自 Nest 落盘的 apps/api/runtime/teams.json，
   由风神真实站点目录写入）。成功时 `teams` 为真实站点列表、`fallback` 为空；
   风神不可达时 `teams` 为空、`fallback` 回落落盘文件。前端合并两者，优先 teams，空则回落 fallback。 */
export async function fetchTeams() {
  const t = await request('/teams');
  const arr = (t && (Array.isArray(t.teams) && t.teams.length ? t.teams : t.fallback)) || [];
  return { teams: arr };
}

/* ============ 标准达成 ============ */
export function fetchStandardAchievement({ team, start, end } = {}) {
  const p = [];
  if (team) p.push('team=' + enc(team));
  if (start) p.push('start=' + enc(start));
  if (end) p.push('end=' + enc(end));
  return request('/standard/achievement' + (p.length ? '?' + p.join('&') : ''));
}
export function fetchStandardStationReport({ team, start, end, month } = {}) {
  const p = [];
  if (team) p.push('team=' + enc(team));
  if (start) p.push('start=' + enc(start));
  if (end) p.push('end=' + enc(end));
  if (month) p.push('month=' + enc(month));
  return request('/standard/station-report' + (p.length ? '?' + p.join('&') : ''));
}
export function fetchStandardRiders({ team, start, end, month } = {}) {
  const p = [];
  if (team) p.push('team=' + enc(team));
  if (start) p.push('start=' + enc(start));
  if (end) p.push('end=' + enc(end));
  if (month) p.push('month=' + enc(month));
  return request('/standard/riders' + (p.length ? '?' + p.join('&') : ''));
}

/* 「标准达成设置」（按月份 × 站点：默认模板 + 该月各站点档位），看板与机器人共用 */
export function fetchStandardGradeGlobal(month) {
  const q = month ? '?month=' + encodeURIComponent(month) : '';
  return request('/standard/grade-global' + q);
}
export function saveStandardGradeGlobal(body = {}) {
  return request('/standard/grade-global', j(body));
}
export function refreshStandard(body = {}) {
  return request('/standard/refresh-all', j(body));
}
export function fetchRefreshStatus() {
  return request('/standard/refresh-all-status');
}

/* ============ 服务质量考核设置（考核项 × 周中/周末 × 天气，按月份） ============ */
export function fetchServiceQualityTargets(month) {
  const q = month ? '?month=' + encodeURIComponent(month) : '';
  return request('/service-quality/targets' + q);
}
export function saveServiceQualityTargets(body = {}) {
  return request('/service-quality/targets', j(body));
}
/* 天气设置（考核设置 → 天气设置）：天气标签判定等级列表 {name,metric,cmp,value}[] +
   独立的天气等级标签库（gradeTags: string[]），按月份独立配置 */
export function fetchWeatherLayering(month) {
  const q = month ? '?month=' + encodeURIComponent(month) : '';
  return request('/service-quality/weather' + q);
}
export function saveWeatherLayering(month, tiers, gradeTags = [], tags = []) {
  return request('/service-quality/weather', j({ month, tiers, grade_tags: gradeTags, tags }));
}

/* ============ 时段设置（考核设置 → 时段设置，按月份整表覆盖） ============ */
/* GET 返回 {ok, month, configured, editable, updated_at, updated_by, periods}；未保存月份 periods 为空 */
export function fetchPeriodConfig(month) {
  const q = month ? '?month=' + encodeURIComponent(month) : '';
  return request('/attend-period/config' + q);
}
export function savePeriodConfig(body = {}) {
  return request('/attend-period/config', j(body));
}
/* 已落盘配置的月份列表（降序）+ 当前月，供「复制其他月份配置」选择 */
export function fetchPeriodMonths() {
  return request('/attend-period/months');
}

/* ============ 时段出勤 ============ */
export function fetchAttendValid({ team, date, refresh } = {}) {
  const p = [];
  if (team) p.push('team=' + enc(team));
  if (date) p.push('start=' + enc(date)); // 后端该端点按 start 字段读取日期
  if (refresh) p.push('refresh=1');        // 必须显式传 refresh 才会真正拉取实时数据
  // 实时计算逐站逐时段拉取风神考勤，首次约 30~40s；放宽超时避免误报"请求超时"。
  return request('/attend-period/valid' + (p.length ? '?' + p.join('&') : ''), { timeout: 30000 });
}
export function fetchAttendDataset({ team, date, refresh } = {}) {
  const p = [];
  if (team) p.push('team=' + enc(team));
  if (date) p.push('start=' + enc(date));
  if (refresh) p.push('refresh=1');
  // 实时计算逐站拼装骑手×时段明细，首次约 30~40s；放宽超时避免误报「请求超时」。
  return request('/attend-period/dataset' + (p.length ? '?' + p.join('&') : ''), { timeout: 120000 });
}
/* 时段未达标原因反馈：按日期整表拉取，前端按站点+骑手+时段对齐看板行 */
export function fetchAttendFeedback({ date } = {}) {
  const q = date ? '?date=' + enc(date) : '';
  return request('/attend-period-feedback' + q);
}
/* 时段未达标原因反馈：UPSERT（同一日期+站点+骑手+时段覆盖写） */
export function saveAttendFeedback(body = {}) {
  return request('/attend-period-feedback', j(body));
}
/* 预排班：排班统计 xlsx 导出 → 各时段排班满足率（触发导出+下载+解析，放宽超时） */
export function fetchPreSchedule({ teamIds, start, end } = {}) {
  return request('/fetch/sched-export', j({ team_ids: teamIds, start, end }), { timeout: 120000 });
}

/* ============ 总览 ============ */
export function fetchOverviewSiteOrders({ start, end } = {}) {
  const p = [];
  if (start) p.push('start=' + enc(start));
  if (end) p.push('end=' + enc(end));
  return request('/overview/site-orders' + (p.length ? '?' + p.join('&') : ''));
}
export function fetchOverviewStandard({ start, end } = {}) {
  const p = [];
  if (start) p.push('start=' + enc(start));
  if (end) p.push('end=' + enc(end));
  return request('/overview/standard' + (p.length ? '?' + p.join('&') : ''));
}
export function fetchOverviewAssessment({ date } = {}) {
  const p = [];
  if (date) p.push('date=' + enc(date));
  return request('/overview/assessment' + (p.length ? '?' + p.join('&') : ''));
}

/* ============ 考核看板 ============ */
/** 读取服务端自动取数配置（enabled / intervalSec，多端共享）：前端「自动/手动」与间隔选择以此为准。 */
export function fetchAssessmentAutoConfig() {
  return request('/assessment-fetch/auto');
}
/** 写入服务端自动取数配置：enabled=自动开关，intervalSec=取数间隔（秒）。 */
export function saveAssessmentAutoConfig({ enabled, intervalSec } = {}) {
  return request('/assessment-fetch/auto', j({ enabled, intervalSec }));
}
export function fetchAssessmentStation({ team, teams, start, end, groupBy } = {}) {
  const p = [];
  if (team) p.push('team=' + enc(team));
  // 批量：teams 为站点 id 数组，拼成逗号分隔一次性取回（替代前端逐站 N 次请求）。
  if (teams && teams.length) p.push('teams=' + enc(teams.join(',')));
  if (start) p.push('start=' + enc(start));
  if (end) p.push('end=' + enc(end));
  // 历史看板分组：month=自然月、day=逐日、layer=日期类型×天气；缺省为原「一站一行」。
  if (groupBy) p.push('group_by=' + enc(groupBy));
  // 首刷后全站 cache miss 会触发整批重算（9 站一次），耗时明显，故设 30s 超时避免被误判「请求超时」。
  return request('/assessment/station' + (p.length ? '?' + p.join('&') : ''), { timeout: 30000 });
}
/* 考核看板「展示站点」配置（/assessment/teams）：GET 返回
   {teams: 已配置展示站点id, all: 全部可选站点{id,name}}；POST 保存展示站点。
   未配置任何站点时回落全部站点。仅控制前端展示，不影响考核计算（计算仍按 team 全量可用）。 */
export function fetchAssessmentTeams() {
  return request('/assessment/teams');
}
export function saveAssessmentTeams(teams) {
  return request('/assessment/teams', j({ teams }));
}

/* 注：配送超时看板的接口已迁到 api/delivery-timeout.js（2026-10-21，看板独立）。 */

/* 考核看板统一刷新：违规 + 运单两路一次请求，后端单次冷却/失效/SSE 广播（看板主用）。 */
export function fetchAssessmentRefresh({ teams = [], date, manual = false } = {}) {
  // 后端运单异步导出最长 180s（两路并行总耗时实测约 182s），前端超时必须更长，
  // 否则前端先 abort、后端随后写冷却，按钮读秒与后端冷却脱节。
  return request('/assessment-fetch/refresh', { ...j({ teams, date, manual }), timeout: 210000 });
}
/* 考核看板自有刷新：复用「违规处罚明细导出」连接器取数入库（与标准达成取数解耦，见 Nest AssessmentRefreshCoordinatorService） */
export function refreshAssessment({ teams = [], date, manual = false } = {}) {
  return request('/assessment-fetch/violation', j({ teams, date, manual }));
}
/* 考核看板刷新时一并拉取运单明细（看板主指标推配送/完成/T8 依赖 PG 表 delivery_realtime，
   由考核刷新协调器复用「运单明细导出」连接器入库）。 */
export function refreshAssessmentDelivery(body = {}) {
  // 风神导出运单较慢，放宽超时到 120s；manual 由调用方传入，不再强制写 true。
  return request('/assessment-fetch/delivery', { ...j(body), timeout: 120000 });
}
/** 查询手动刷新冷却剩余（页面加载恢复读秒用）。 */
export function fetchRefreshCooldown() {
  return request('/assessment-fetch/refresh-cooldown');
}
/** 主动写入一次冷却时间戳（如从自动切回手动时默认 1 分钟冷却）。不触发取数。 */
export function markRefreshCooldown() {
  return request('/assessment-fetch/refresh-cooldown', j({}));
}
/* 配送超时看板的刷新与站点配置接口见 api/delivery-timeout.js（已迁出本共享文件）。 */

/* IM 电联看板的接口已迁到 api/im-contact.js（2026-10-21，看板独立）。 */

/* ============ 系统设置（Admin） ============ */
export function fetchUsers() { return request('/admin/users'); }
export function createUser({ username, password, role, name, phone, email }) {
  return request('/admin/user', j({ username, password, role, name, phone, email }));
}
export function updateUser(payload) { return request('/admin/user/update', j(payload)); }
export function resetUserPw({ username, password }) {
  return request('/admin/user/reset-pw', j({ username, password }));
}
export function deleteUser(username) { return request('/admin/user/delete', j({ username })); }

export function fetchRoles() { return request('/admin/roles'); }
/** 菜单目录（带层级），供角色管理弹窗渲染勾选树。 */
export function fetchMenuCatalog() { return request('/admin/menus'); }
export function saveRole(op, payload = {}) {
  return request('/admin/role' + (op === 'update' ? '/update' : op === 'delete' ? '/delete' : ''),
    j(Object.assign({ op }, payload)));
}
export function fetchPolicy() { return request('/policy'); }
export function savePolicy(patch) { return request('/policy', j(patch)); }
/** 在线会话列表（安全设置）。 */
export function fetchSessions() { return request('/admin/sessions'); }
/** 强制下线：按会话指纹吊销。 */
export function revokeSession(fp) { return request('/admin/session/revoke', j({ fp })); }
/** 登录 / 账号安全审计（安全设置）。 */
export function fetchLoginAudit(params = {}) {
  const q = Object.entries(params)
    .filter(([, v]) => v !== undefined && v !== null && v !== '')
    .map(([k, v]) => `${encodeURIComponent(k)}=${encodeURIComponent(String(v))}`)
    .join('&');
  return request('/admin/login-audit' + (q ? `?${q}` : ''));
}
export function changePw({ old_password, new_password }) {
  return request('/account/change-pw', j({ old_password, new_password }));
}
/** 密码输入规则（自助改密场景，self 权限即可读取）。 */
export function fetchPasswordRules() { return request('/account/password-rules'); }

/* ============ 数据权限（权限管理 → 数据权限） ============ */
/** 规则 + 站点/城市/业务线字典一次拉全（前端本地筛选，避免逐账号请求）。 */
export function fetchDataPerms() { return request('/data-perms'); }
/** 保存某账号的数据权限规则。 */
export function saveDataPerm(payload) { return request('/data-perms', j(payload)); }
/** 清除某账号的数据权限规则（回落为「全部站点」）。 */
export function deleteDataPerm(username) { return request('/data-perms/delete', j({ username })); }

/* ============ 钉钉机器人配置（Admin） ============ */
export function fetchBotConfig() { return request('/bot/config'); }
export function saveBotConfig(patch = {}) { return request('/bot/config', j(patch)); }
export function reloadBot() { return request('/bot/reload', j({})); }
export function fetchBotStatus() { return request('/bot/status'); }
/** Bot v3 列表（对齐 LangBot Bot 实体，adapter_config 内嵌且 secret 脱敏） */
export function fetchBots() { return request('/bot/bots'); }
const jPut = (body) => ({
  method: 'PUT',
  headers: { 'Content-Type': 'application/json' },
  body: JSON.stringify(body),
});
/** 新建 Bot（name/adapter 必填；默认停用并指向已有处理器） */
export function createBotDefinition(payload = {}) { return request('/bot/bots/create', j(payload)); }
/** Bot v3 整包更新；secret 传 ****** 表示沿用原值 */
export function updateBotDefinition(id, patch = {}) { return request(`/bot/bots/${enc(id)}`, jPut(patch)); }
/** 路由干跑：{ chatType, isAtBot, text } → { matched, rule, steps } */
export function dryRunBotRoute(id, input = {}) { return request(`/bot/bots/${enc(id)}/route-dry-run`, j(input)); }
/** 最近路由匹配计数（来自诊断事件流） */
export function fetchBotRouteMatches(id) { return request(`/bot/bots/${enc(id)}/route-matches`); }
/** 路由状态记录（对齐 LangBot event-routes/status：内存 trace 聚合，重启清空） */
export function fetchBotEventRouteStatuses(id) { return request(`/bot/bots/${enc(id)}/event-routes/status`); }
/** 删除 bot 定义并移除运行时连接 */
export function deleteBotDefinition(id) { return request(`/bot/bots/${enc(id)}`, { method: 'DELETE' }); }
export function setBotEnabled(botId, enabled) { return request('/bot/bots', j({ botId, enabled })); }
export function setBotCredentialsRef(botId, ref) { return request('/bot/bots', j({ botId, credentialsRef: ref })); }
/** 通用实例补丁：可同时/分别传 enabled / credentialsRef / displayName。 */
export function patchBot(botId, patch = {}) { return request('/bot/bots', j(Object.assign({ botId }, patch))); }
export function fetchBotCredentials() { return request('/bot/credentials'); }
export function saveBotCredentials(groups) { return request('/bot/credentials', j({ groups })); }
/** 渠道清单（label / 能力 / 凭据字段 / 是否实现），由后端 Manifest 驱动表单 */
export function fetchBotChannels() { return request('/bot/channels'); }
/**
 * 事件目录与路由过滤字段目录（对齐 LangBot 的「支持的事件」弹窗与条件构建器）：
 * 事件中文名/描述、命名空间分组、可用的过滤字段与操作符。
 */
export function fetchBotEvents() { return request('/bot/events'); }
/* ============ 扫码登录（对齐 LangBot 的 qr-code-login 字段） ============ */
/** 拉起扫码：返回 sessionId 与二维码内容 URL（前端本地渲染成图片） */
export function startBotQrLogin(platform) { return request('/bot/login/qr/start', j({ platform })); }
/**
 * 轮询扫码状态；verifyCode 用于微信「手机显示数字」那一步。
 * 超时放宽到 20s：上游（微信）是长轮询，后端会阻塞到上游返回或自身超时（12s）。
 */
export function fetchBotQrLoginStatus(sessionId, verifyCode) {
  const q = verifyCode ? `?sessionId=${encodeURIComponent(sessionId)}&verifyCode=${encodeURIComponent(verifyCode)}` : `?sessionId=${encodeURIComponent(sessionId)}`;
  return request(`/bot/login/qr/status${q}`, { timeout: 20000 });
}
/** 放弃扫码会话 */
export function cancelBotQrLogin(sessionId) { return request('/bot/login/qr/cancel', j({ sessionId })); }
/** 诊断快照：事件、计数、实例自检结果 */
export function fetchBotDiagnostics() { return request('/bot/diagnostics'); }
/** 控制台管理面：供应商/模型/知识库/扩展/系统命令清单 */
export function fetchBotConsole() { return request('/bot/console'); }
/** 控制台清单变更：section=providers|models|knowledge|extensions，op=add|remove|update */
export function saveBotConsole(section, op, payload = {}) {
  return request('/bot/console', j({ section, op, payload }));
}
/** 知识库全文检索测试 */
export function searchBotConsole(q, base = '') { return request('/bot/console/search', j({ q, base })); }
/** 仪表盘执行指标（原版口径）+ 分钟级趋势 */
export function fetchBotConsoleMetrics(range = 1440) { return request(`/bot/console/metrics?range=${range}`); }
/** 模型回落与会话上下文设置 */
export function saveBotLlmSettings(patch) { return request('/bot/console/llm', j(patch)); }
/** 真实调用一次模型（管理端连通性测试） */
export function testBotModel(model, prompt = '') { return request('/bot/console/llm/test', j({ model, prompt })); }
/** 消息策略（黑白名单、忽略规则、限速、内容过滤、出口处理） */
export function fetchBotPolicy() { return request('/bot/policy'); }
export function saveBotPolicy(patch) { return request('/bot/policy', j(patch)); }
/**
 * 消息策略元数据（对齐 LangBot 的 get_message_policy_metadata）：
 * { ok, neutral, sections:[{ key, blocks:[{ key, fields:[{ key, kind }] }] }] }。
 * neutral 是中性策略基线，sections 给出三段十二块的字段清单。
 */
export function fetchBotPolicyMetadata() { return request('/bot/policy/metadata'); }
/**
 * 会话清单（对齐 LangBot 会话监控）：真实进程内会话表。
 * { ok, sessions:[{ id, type, userId, turns, contextTurns, createdAt, lastActiveAt, active }] }
 */
export function fetchBotSessions() { return request('/bot/sessions'); }
/** 结束会话：清掉该会话的上下文与轮次。 */
export function removeBotSession(id) { return request(`/bot/sessions/${enc(id)}`, { method: 'DELETE' }); }
/** 发布公众号自定义菜单（对齐 LangBot 的 menu.publish）。 */
export function publishBotMenu(id) { return request(`/bot/bots/${enc(id)}/menu/publish`, { method: 'POST' }); }

/* ============ 钉钉授权（设备流 WebUI） ============ */
export function dingAuthStart() { return request('/ding/auth/device-login', { ...j({}), timeout: 30000 }); }
export function dingAuthStatus() { return request('/ding/auth/status'); }
export function dingAuthLogout() { return request('/ding/auth/logout', j({})); }

/* ============ 钉钉 CLI 配置（WebUI 设置） ============ */
export function dingConfig() { return request('/ding/config'); }
export function saveDingConfig(patch = {}) { return request('/ding/config', j({ patch })); }
export function dingVersion() { return request('/ding/version'); }
export function dingUpgradeCheck() { return request('/ding/upgrade/check', { timeout: 60000 }); }
export function dingUpgrade() { return request('/ding/upgrade', { ...j({}), timeout: 60000 }); }
export function dingUpgradeStatus() { return request('/ding/upgrade/status'); }
export function getDingSendSettings() { return request('/ding/send-settings'); }
export function saveDingSendSettings(patch = {}) { return request('/ding/send-settings', j(patch)); }

// 钉钉 SSO（免登 / OAuth2 扫码）配置：前端可持久化，无需改 .env
export function getSsoConfig() { return request('/auth/dingtalk/sso-config'); }
export function saveSsoConfig(patch = {}) { return request('/auth/dingtalk/sso-config', j(patch)); }

/* ============ 风神账号配置（WebUI 系统设置） ============ */
export function fetchAeolusCreds() { return request('/fetch/settings/aeolus'); }
export function saveAeolusCreds({ account, password } = {}) {
  return request('/fetch/settings/aeolus', j({ account, password }));
}
export function logoutAeolus() { return request('/fetch/settings/aeolus/logout', j({})); }
// 凭据验证：跑一遍完整 SSO 登录并探活 cookie。不传参=用已保存凭据（通过则落盘 cookie）；
// 传 {account,password} = 试登验证，不落盘。
export function testAeolusCreds({ account, password } = {}) {
  return request('/fetch/settings/aeolus/test', j({ account, password }));
}
// MFA 二次验证：need_mfa 时弹窗点「获取验证码」发送短信，再输入验证码由后端完成交接。
export function sendAeolusMfaCode({ sessionId, authnType } = {}) {
  return request('/fetch/settings/aeolus/mfa/send-code', j({ sessionId, authnType }));
}
export function verifyAeolusMfa({ sessionId, authnType, verifyCode } = {}) {
  return request('/fetch/settings/aeolus/mfa/verify', j({ sessionId, authnType, verifyCode }));
}

/* ============ MinIO 图床设置 ============ */
export function fetchMinioConfig() { return request('/media/minio'); }
// 保存：secret_key 留空 = 沿用原值；access_key 留空同理
export function saveMinioConfig(payload = {}) { return request('/media/minio', j(payload)); }
// 连通性验证：真实连一次 MinIO，确认 bucket 可访问并应用 public-read 策略
export function testMinioConfig() { return request('/media/minio/test', j({})); }

/* ============ 和风天气凭证（WebUI 系统设置） ============ */
export function fetchQweatherConfig() { return request('/weather-forecast/settings'); }
// Key 留空 = 沿用已保存值 / env 兜底；保存后立即清缓存热生效
export function saveQweatherConfig(payload = {}) { return request('/weather-forecast/settings', j(payload)); }
// 用已保存配置真实调用一次城市搜索，不回传 Key
export function testQweatherConfig() { return request('/weather-forecast/settings/test', j({})); }

/* ============ 站点负责人设置（任务播报按站点 @） ============ */
export function fetchStationManagers() { return request('/notify/station-managers'); }
// 整体覆盖保存：{ stations: [{ station_id, station_name, name, address, managers }] }
export function saveStationManagers(payload = {}) { return request('/notify/station-managers', j(payload)); }
