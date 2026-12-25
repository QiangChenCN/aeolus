import { RequirePerm } from '../../common/decorators/require-perm.decorator.js';
import { Body, Controller, Delete, Get, BadRequestException, HttpException, HttpStatus, Inject, Param, Post, Put, Query } from '@nestjs/common';
import { BotConfigService, SECRET_MASK } from './bot-config.service.js';
import { BotRegistryService } from './bot-registry.service.js';
import { BotManifestService } from './bot-manifest.service.js';
import { BotGatewayService } from './bot-gateway.service.js';
import { BotDiagnosticsService } from './bot-diagnostics.service.js';
import { aggregateRouteStatuses } from './bot-route-status.js';
import { BotPushDeliveryService, PUSH_TEST_TEXT } from './bot-push-delivery.service.js';
import { BotFeedbackService } from './bot-feedback.service.js';
import { BotToolCallService } from './bot-tool-call.service.js';
import { BotRunService } from './bot-run.service.js';
import { BotMonitoringStoreService, type BotLlmCallRecord } from './bot-monitoring-store.service.js';
import { BOTS, Bot } from './bot.interface.js';
import { channelManifest, listChannelManifests } from './channel-manifest.js';
import {
  BOT_EVENT_CATALOG, EVENT_NAMESPACES, MESSAGE_ELEMENT_TYPES,
  ROUTE_FILTER_FIELDS, ROUTE_FILTER_OPERATORS,
} from './bot-events.js';
import {
  SaveBotConfigDto, SaveCredentialsDto, UpdateBotDto, SaveBotPolicyDto,
  BotConsoleDto, BotConsoleSearchDto, BotLlmSettingsDto, BotLlmTestDto,
  UpdateBotDefinitionDto, RouteDryRunDto, CreateBotDto,
  StartQrLoginDto, CancelQrLoginDto, VerifyQrLoginDto, BotLogsQueryDto, MenuImportDto,
  PushWebhookCreateDto, PushWebhookEditDto, PushWebhookRotateDto, PushWebhookTestDto,
  ResetSessionContextDto, SessionMessagesQueryDto,
} from './bot.dto.js';
import { BotConsoleService, ConsoleOp, ConsoleSection } from './bot-console.service.js';
import { BotSessionService, policyDefault, policyMetadataConfigs } from './bot-policy.js';
import {
  POLICY_SCHEMA, POLICY_SECTIONS, neutralPolicy,
} from './bot-message-policy.js';
import { BotLoginService } from './bot-login.service.js';
import {
  type CustomMenu, menuPublishable, menuFromSelfmenu, normalizeCustomMenu, toWechatMenuBody,
  validateCustomMenu,
} from './bot-wxoa-menu.js';
import {
  buildCommandPlan, platformCommandCapability, platformCommandSyncState,
  setPlatformCommandSyncState,
} from './bot-platform-commands.js';
import { type SessionPushWebhook } from './bot-push-webhook.js';

/**
 * 机器人管理端点（前端「Bot 管理」调用）。
 * 控制面只依赖网关聚合器与配置服务，不感知具体渠道实现；
 * 入参由全局 ValidationPipe + DTO 白名单校验（见 main.ts）。
 */
@Controller('api')
export class BotController {
  constructor(
    private readonly cfg: BotConfigService,
    private readonly gateway: BotGatewayService,
    private readonly registry: BotRegistryService,
    private readonly manifest: BotManifestService,
    private readonly diag: BotDiagnosticsService,
    private readonly consoleSvc: BotConsoleService,
    private readonly sessions: BotSessionService,
    private readonly login: BotLoginService,
    private readonly pushDelivery: BotPushDeliveryService,
    private readonly feedback: BotFeedbackService,
    private readonly toolCalls: BotToolCallService,
    private readonly runs: BotRunService,
    private readonly monitorStore: BotMonitoringStoreService,
    @Inject(BOTS) private readonly bots: Bot[],
  ) {}

  /** 渠道清单：label / 能力 / 凭据字段 / 是否实现，前端据此动态渲染表单。 */
  @RequirePerm('admin:bot')
  @Get('bot/channels')
  channels() {
    return { ok: true, channels: listChannelManifests(), secretMask: SECRET_MASK };
  }

  /**
   * 事件目录与路由过滤字段目录（对齐 LangBot 的「支持的事件」弹窗与条件构建器）。
   *
   * 事件名来自各适配器 manifest 的 supported_events（见渠道清单的 supportedEvents），
   * 这里给出事件中文名、描述、命名空间分组，以及可用的过滤字段与操作符。
   */
  @RequirePerm('admin:bot')
  @Get('bot/events')
  events() {
    return {
      ok: true,
      events: BOT_EVENT_CATALOG.map((e) => ({
        key: e.key,
        label: e.label,
        description: e.description,
        namespace: e.namespace,
      })),
      namespaces: EVENT_NAMESPACES.map((n) => ({
        key: n.key,
        label: n.label,
        description: n.description,
      })),
      filterFields: ROUTE_FILTER_FIELDS.map((f) => ({
        key: f.key,
        label: f.label,
        valueType: f.valueType,
        defaultValue: f.defaultValue,
        operators: [...f.operators],
        options: 'options' in f ? f.options : undefined,
      })),
      filterOperators: ROUTE_FILTER_OPERATORS.map((o) => ({ key: o.key, label: o.label })),
      elementTypes: MESSAGE_ELEMENT_TYPES.map((e) => ({ key: e.key, label: e.label })),
    };
  }

  /**
   * 扫码登录（对齐 LangBot 的 qr-code-login 字段）：
   * start 拉起二维码 → 前端轮询 status → 成功后回填凭据。
   */
  @RequirePerm('admin:bot')
  @Post('bot/login/qr/start')
  async qrLoginStart(@Body() b: StartQrLoginDto) {
    try {
      return await this.login.start(b.platform);
    } catch (e) {
      return { ok: false, error: (e as Error).message };
    }
  }

  /** 扫码登录：轮询状态；verifyCode 为微信「手机显示数字」那一步的回传值。 */
  @RequirePerm('admin:bot')
  @Get('bot/login/qr/status')
  async qrLoginStatus(@Query('sessionId') sessionId: string, @Query('verifyCode') verifyCode?: string) {
    try {
      return await this.login.status(sessionId, verifyCode);
    } catch (e) {
      return { ok: false, error: (e as Error).message };
    }
  }

  /**
   * 扫码登录：提交手机上显示的数字（对齐 LangBot 的 POST /weixin/login/verify/<session_id>）。
   *
   * 只确认验证码并切到 verifying；真正查上游仍由下一次 status 轮询完成。
   */
  @RequirePerm('admin:bot')
  @Post('bot/login/qr/verify/:sessionId')
  qrLoginVerify(@Param('sessionId') sessionId: string, @Body() b: VerifyQrLoginDto) {
    return this.login.verify(sessionId, b.verify_code);
  }

  /** 扫码登录：放弃会话。 */
  @RequirePerm('admin:bot')
  @Post('bot/login/qr/cancel')
  qrLoginCancel(@Body() b: CancelQrLoginDto) {
    return this.login.cancel(b.sessionId);
  }

  /** 脱敏后的全局开关配置。 */
  @RequirePerm('admin:bot')
  @Get('bot/config')
  getConfig() {
    return { ok: true, config: this.cfg.getConfig() };
  }

  /** 实例清单 + 全渠道连接状态。 */
  @RequirePerm('admin:bot')
  @Get('bot/status')
  botStatus() {
    return {
      ok: true,
      gatewayConnected: this.gateway.isConnected(),
      botEnabled: this.cfg.isBotEnabled(),
      connections: this.gateway.listConnections(),
      bots: this.registry.listStatus(),
    };
  }

  /** 诊断快照：事件环形缓冲 + 计数 + 各实例 check/diag 结果。 */
  @RequirePerm('admin:bot')
  @Get('bot/diagnostics')
  async diagnostics() {
    const checks = await Promise.all(this.bots.map(async (bot) => {
      try {
        const r = await bot.check();
        return { botId: bot.botId, displayName: bot.displayName, ok: !!r.ok, detail: r.detail || '' };
      } catch (e) {
        return { botId: bot.botId, displayName: bot.displayName, ok: false, detail: (e as Error).message };
      }
    }));
    const details = await Promise.all(this.bots.map(async (bot) => {
      try {
        return { botId: bot.botId, data: await bot.diag() };
      } catch (e) {
        return { botId: bot.botId, data: { error: (e as Error).message } };
      }
    }));
    return { ok: true, ...this.diag.snapshot(), checks, diagnostics: details };
  }

  /** 消息策略（准入/安全/出口），保存后立即生效，无需重连。 */
  @RequirePerm('admin:bot')
  @Get('bot/policy')
  policy() {
    return { ok: true, policy: this.cfg.getPolicy() };
  }

  /**
   * 公众号自定义菜单（对齐 LangBot 的 menu.get）。
   *
   * 菜单存在 adapter_config.custom_menu 里；supported 按适配器是否声明
   * menu.publish 能力判断（与 LangBot 的「菜单页签显示条件」同口径）。
   */
  @RequirePerm('admin:bot')
  @Get('bot/bots/:id/menu')
  botMenu(@Param('id') id: string) {
    const bot = this.cfg.getBot(id);
    if (!bot) return { ok: false, error: '未知 botId: ' + id };
    const menu = this.menuOf(bot);
    return {
      ok: true,
      menu,
      supported: this.supportsMenu(bot.adapter),
      publishable: menuPublishable(menu),
      errors: validateCustomMenu(menu),
    };
  }

  /**
   * 发布公众号菜单（对齐 LangBot 的 menu.publish）。
   *
   * 本项目没有接入微信公众号 API，无法真正调用微信的 menu/create，
   * 因此这里如实返回原因，不伪造「发布成功」；微信请求体一并返回，
   * 等公众号适配器接入后即可直接发给微信。
   */
  @RequirePerm('admin:bot')
  @Post('bot/bots/:id/menu/publish')
  publishBotMenu(@Param('id') id: string) {
    const bot = this.cfg.getBot(id);
    if (!bot) return { ok: false, error: '未知 botId: ' + id };
    const menu = this.menuOf(bot);
    if (!this.supportsMenu(bot.adapter)) {
      return { ok: false, error: '当前适配器不支持自定义菜单（需要 menu.publish 能力）' };
    }
    if (!menuPublishable(menu)) {
      return { ok: false, error: '菜单未通过校验，请先修正标红的项' };
    }
    return {
      ok: false,
      error: '本项目未接入微信公众号适配器，无法把菜单发布到微信',
      payload: toWechatMenuBody(menu),
    };
  }

  /**
   * 从公众号导入自定义菜单（对齐 LangBot 的 menu.import_console）。
   *
   * LangBot 是调用微信的 get_current_selfmenu_info，把公众平台控制台里配的菜单拉回来。
   * 本项目未接入微信公众号适配器，没有可调的平台接口，因此：
   *  - 不带 selfmenu 时如实返回「无法从公众号拉取」，不伪造导入成功；
   *  - 带 selfmenu 时（把微信的菜单 JSON 粘贴进来）按同一套规则转换后返回。
   */
  @RequirePerm('admin:bot')
  @Post('bot/bots/:id/menu/import')
  importBotMenu(@Param('id') id: string, @Body() b: MenuImportDto) {
    const bot = this.cfg.getBot(id);
    if (!bot) return { ok: false, error: '未知 botId: ' + id };
    if (!this.supportsMenu(bot.adapter)) {
      return { ok: false, error: '当前适配器不支持自定义菜单（需要 menu.publish 能力）' };
    }
    if (!b.selfmenu) {
      return {
        ok: false,
        error: '本项目未接入微信公众号适配器，无法从公众号拉取菜单；可粘贴微信菜单 JSON 后再导入',
      };
    }
    const { menu, warnings } = menuFromSelfmenu(b.selfmenu);
    return {
      ok: true,
      menu,
      warnings,
      is_menu_open: b.selfmenu.is_menu_open !== false,
    };
  }

  /** 适配器是否声明了菜单发布能力（LangBot：platform_specific_apis 含 menu.publish）。 */
  private supportsMenu(adapter: string): boolean {
    const manifest = channelManifest(adapter);
    return (manifest?.platformSpecificApis || []).some((a) => a.action === 'menu.publish');
  }

  /**
   * 读取机器人保存的菜单。
   *
   * 两种键名都认：前端按 LangBot 口径写 custom_menu，本项目存储用 customMenu。
   */
  private menuOf(bot: { adapter_config?: { customMenu?: unknown; custom_menu?: unknown } }): CustomMenu {
    return normalizeCustomMenu(bot.adapter_config?.customMenu ?? bot.adapter_config?.custom_menu);
  }

  /** 推送 webhook 的展示形态（对齐 LangBot 的 present：带地址与密钥）。 */
  private presentPushHook(hook: SessionPushWebhook) {
    return {
      ...hook,
      url: `/open-apis/bot/v2/hook/${hook.token}`,
      credentials_visible: true,
    };
  }

  /**
   * 会话清单（对齐 LangBot GET /monitoring/sessions）。
   *
   * 按 bot、时间、用户、群和活跃状态过滤，并带 total/limit/offset 供分页。
   */
  @RequirePerm('admin:bot')
  @Get('bot/sessions')
  async sessionsList(
    @Query('botId') botId?: string,
    @Query('limit') limit?: string,
    @Query('offset') offset?: string,
    @Query('startTime') startTime?: string,
    @Query('endTime') endTime?: string,
    @Query('userQuery') userQuery?: string,
    @Query('launcherId') launcherId?: string,
    @Query('isActive') isActive?: string,
  ) {
    const n = Number(limit);
    const off = Number(offset);
    const bool = isActive === undefined || isActive === ''
      ? undefined
      : String(isActive).toLowerCase() === 'true';
    const result = await this.sessions.query({
      ...(botId ? { botId: String(botId) } : {}),
      limit: Number.isFinite(n) && n > 0 ? Math.min(200, Math.floor(n)) : 20,
      offset: Number.isFinite(off) && off >= 0 ? Math.floor(off) : 0,
      ...(startTime ? { startTime: String(startTime) } : {}),
      ...(endTime ? { endTime: String(endTime) } : {}),
      ...(userQuery ? { userQuery: String(userQuery) } : {}),
      ...(launcherId ? { launcherId: String(launcherId) } : {}),
      ...(typeof bool === 'boolean' ? { isActive: bool } : {}),
    });
    return { ok: true, ...result };
  }

  /** 结束会话：清掉该会话的上下文与轮次。 */
  @RequirePerm('admin:bot')
  @Delete('bot/sessions/:id')
  removeSession(@Param('id') id: string) {
    return { ok: this.sessions.remove(String(id || '')) };
  }

  /**
   * 重置会话上下文（对齐 LangBot POST /monitoring/sessions/reset-context）。
   *
   * 400 = 参数不合法；404 = 会话不存在；409 = 会话忙（该会话上还有任务在跑，
   * 清上下文会把正在用的上下文删掉）。只清模型上下文，会话本身与监控历史保留。
   *
   * 上游把 session id 放在 body 的 session_id 里，不参与路由分段；
   * 路径参数版保留兼容，新调用一律走 body。
   */
  @RequirePerm('admin:bot')
  @Post('bot/sessions/reset-context')
  async resetSessionContextByBody(@Body() b: ResetSessionContextDto) {
    const sid = String(b?.session_id || b?.sessionId || '').trim();
    if (!sid) throw new BadRequestException('缺少 session_id');
    return this.resetSessionContextById(sid, b);
  }

  /** 路径参数版（兼容旧调用；新代码走上面的 body 版）。 */
  @RequirePerm('admin:bot')
  @Post('bot/sessions/:id/reset-context')
  async resetSessionContext(@Param('id') id: string, @Body() b: ResetSessionContextDto) {
    return this.resetSessionContextById(String(id || ''), b);
  }

  private async resetSessionContextById(sid: string, b: ResetSessionContextDto) {
    // busy 检查：会话上还有在途执行时拒绝重置（对齐 LangBot 的 409 session_busy）。
    if (await this.runs.isBusy(sid)) {
      throw new HttpException(
        { status: 'session_busy', error: '会话正在执行任务，请等任务完成后重试' },
        HttpStatus.CONFLICT,
      );
    }
    const r = this.sessions.resetContext(sid, String(b?.bot_id || ''));
    return { ok: true, reset: r.reset, session_id: r.session_id, cleared: r.cleared };
  }

  /**
   * 会话分析（对齐 LangBot GET /monitoring/sessions/:id/analysis）。
   *
   * message_count 来自真实监控历史；tool_calls 来自真实的工具调用记录
   * （知识库检索 / 处理器执行）；feedback 取自真实的反馈记录
   * （平台卡片按钮回调上报的赞/踩）。
   */
  @RequirePerm('admin:bot')
  @Get('bot/sessions/:id/analysis')
  async sessionAnalysis(
    @Param('id') id: string,
    @Query('botId') botId?: string,
    @Query('startTime') startTime?: string,
    @Query('endTime') endTime?: string,
  ) {
    const sid = String(id || '');
    const base = await this.sessions.analysis(
      sid,
      botId ? String(botId) : undefined,
      startTime ? String(startTime) : undefined,
      endTime ? String(endTime) : undefined,
    );
    const feedback = base.found ? await this.feedback.forSession(sid) : [];
    const likes = feedback.filter((f) => f.feedback_type === 1).length;
    const dislikes = feedback.filter((f) => f.feedback_type === 2).length;
    // 工具调用：真实记录（知识库检索 / 处理器执行），按时间窗口过滤。
    const toolCalls = base.found
      ? (await this.toolCalls.forSession(sid)).filter((t) => inWindow(t.timestamp, startTime, endTime))
      : [];
    const toolStats = await this.toolCalls.stats({
      botId: botId ? String(botId) : undefined,
      sessionId: sid,
    });
    // 模型调用与错误：真实记录（对齐上游 monitoring_llm_calls / monitoring_errors）。
    const llmCalls = base.found
      ? (await this.monitorStore.listLlmCalls({ sessionId: sid })).filter((c) => inWindow(c.timestamp, startTime, endTime))
      : [];
    const errors = base.found
      ? (await this.monitorStore.listErrors({ sessionId: sid })).filter((e) => inWindow(e.timestamp, startTime, endTime))
      : [];
    const latestRun = await this.runs.latestFor(sid);
    return {
      ok: true,
      ...base,
      tool_calls: toolCalls,
      tool_stats: toolStats,
      llm_calls: llmCalls,
      llm_stats: llmStatsOf(llmCalls),
      errors,
      feedback,
      feedback_stats: {
        total_feedback: likes + dislikes,
        total_likes: likes,
        total_dislikes: dislikes,
        satisfaction_rate: likes + dislikes ? likes / (likes + dislikes) : 0,
      },
      // 在途执行：会话忙检查的结果（对齐 LangBot 的 busy 判定）。
      busy: latestRun ? ['created', 'queued', 'claimed', 'running'].includes(latestRun.status) : false,
      latest_run: latestRun,
    };
  }

  /**
   * 会话消息详情（对齐 LangBot GET /monitoring/messages）。
   *
   * 按时间升序返回该会话的监控历史（与模型上下文分离），供时间线使用。
   *
   * 上游把 session id 放在 query（?sessionId=…），不参与路由分段：
   * 钉钉 conversationId 是 base64 风格、可能含 '/'，放进路径段容易被中间层
   * 解码成两段而 404。路径参数版保留兼容，新调用一律走 query。
   */
  @RequirePerm('admin:bot')
  @Get('bot/sessions/messages')
  async sessionMessagesByQuery(@Query() q: SessionMessagesQueryDto) {
    const sid = String(q?.sessionId || q?.session_id || '').trim();
    if (!sid) throw new BadRequestException('缺少 sessionId');
    return this.sessionMessagesById(sid, q?.limit, q?.offset, q?.botId);
  }

  /** 路径参数版（兼容旧调用；新代码走上面的 query 版）。 */
  @RequirePerm('admin:bot')
  @Get('bot/sessions/:id/messages')
  async sessionMessages(
    @Param('id') id: string,
    @Query('limit') limit?: string,
    @Query('offset') offset?: string,
    @Query('botId') botId?: string,
  ) {
    return this.sessionMessagesById(String(id || ''), limit, offset, botId);
  }

  private async sessionMessagesById(id: string, limit?: string, offset?: string, botId?: string) {
    const n = Number(limit);
    const off = Number(offset);
    const r = await this.sessions.messages(
      id,
      Number.isFinite(n) && n > 0 ? Math.min(200, Math.floor(n)) : 50,
      Number.isFinite(off) && off >= 0 ? Math.floor(off) : 0,
      botId ? String(botId) : undefined,
    );
    return { ok: true, ...r };
  }

  /**
   * 消息策略元数据（对齐 LangBot 的 get_message_policy_metadata）。
   *
   * configs 是表单元数据（复用 POLICY_SCHEMA 生成），default 是新 bot 的初始策略，
   * neutral 是「什么都不拦、什么都不改」的基线；sections 保留给旧前端。
   */
  @RequirePerm('admin:bot')
  @Get('bot/policy/metadata')
  policyMetadata() {
    return {
      ok: true,
      configs: policyMetadataConfigs(),
      default: policyDefault(),
      neutral: neutralPolicy(),
      sections: POLICY_SECTIONS.map((section) => ({
        key: section,
        blocks: Object.entries(POLICY_SCHEMA[section]).map(([block, keys]) => ({
          key: block,
          fields: Object.entries(keys).map(([key, kind]) => ({ key, kind })),
        })),
      })),
    };
  }

  @RequirePerm('admin:bot')
  @Post('bot/policy')
  savePolicy(@Body() b: SaveBotPolicyDto) {
    const policy = this.cfg.savePolicy(b as unknown as Record<string, unknown>);
    this.diag.record('config', '消息策略已保存');
    return { ok: true, policy };
  }

  /** 控制台管理面：供应商/模型/知识库/扩展清单与系统命令。 */
  @RequirePerm('admin:bot')
  @Get('bot/console')
  consoleOverview() {
    return this.consoleSvc.overview();
  }

  @RequirePerm('admin:bot')
  @Post('bot/console')
  consoleMutate(@Body() b: BotConsoleDto) {
    try {
      return this.consoleSvc.mutate(b.section as ConsoleSection, b.op as ConsoleOp, b.payload);
    } catch (e) {
      return { ok: false, error: (e as Error).message };
    }
  }

  @RequirePerm('admin:bot')
  @Post('bot/console/search')
  consoleSearch(@Body() b: BotConsoleSearchDto) {
    return this.consoleSvc.search(b.q, b.base || '');
  }

  /** 仪表盘指标：执行统计 + 分钟级趋势（口径对齐原版 LangBot 仪表盘）。 */
  @RequirePerm('admin:bot')
  @Get('bot/console/metrics')
  consoleMetrics(@Query('range') range?: string) {
    const { metrics, timeseries } = this.diag.metrics(Number(range) || 1440);
    metrics.running = this.gateway.listConnections().filter((c) => c.connected).length;
    return { ok: true, metrics, timeseries, sessions: this.sessions.stats() };
  }

  /** LLM 回落与会话上下文设置（apiKey 不经过本端点）。 */
  @RequirePerm('admin:bot')
  @Post('bot/console/llm')
  saveLlmSettings(@Body() b: BotLlmSettingsDto) {
    try {
      return this.consoleSvc.saveLlmSettings(b as unknown as Record<string, unknown>);
    } catch (e) {
      return { ok: false, error: (e as Error).message };
    }
  }

  /** 真实调用一次模型，用于管理端验证连通性与密钥。 */
  @RequirePerm('admin:bot')
  @Post('bot/console/llm/test')
  async testLlm(@Body() b: BotLlmTestDto) {
    return this.consoleSvc.testModel(b.model || '', b.prompt || '');
  }

  /** 保存全局开关（凭据内容变化才需要全量重连）。 */
  @RequirePerm('admin:bot')
  @Post('bot/config')
  async saveConfig(@Body() b: SaveBotConfigDto) {
    const config = this.cfg.saveConfig({ botEnabled: b.botEnabled });
    const reload = await this.gateway.reload();
    this.diag.record('config', `总开关保存并重载（${reload.detail}）`);
    return { ok: true, config, reload };
  }

  /** 凭据分组列表（脱敏，secret 只回显占位符）。 */
  @RequirePerm('admin:bot')
  @Get('bot/credentials')
  getCredentials() {
    return { ok: true, groups: this.cfg.listGroups() };
  }

  /** 整体替换凭据分组；secret 留 ****** 表示沿用原值。凭据变化后全量重建连接。 */
  @RequirePerm('admin:bot')
  @Post('bot/credentials')
  async saveCredentials(@Body() b: SaveCredentialsDto) {
    try {
      const groups = this.cfg.saveGroups(b.groups as unknown as Array<Record<string, unknown>>);
      const reload = await this.gateway.reload();
      this.diag.record('config', `凭据分组已保存并重载（${groups.length} 组）`);
      return { ok: true, groups, reload };
    } catch (e) {
      return { ok: false, error: (e as Error).message };
    }
  }

  /** 全量重连（不动配置）。 */
  @RequirePerm('admin:bot')
  @Post('bot/reload')
  async reload() {
    const reload = await this.gateway.reload();
    this.diag.record('connection', `手动重连：${reload.detail}`);
    return { ok: true, reload };
  }

  /**
   * 实例补丁：启停 / 凭据绑定变化走增量同步，仅展示名与实例参数不触发重连。
   */
  @RequirePerm('admin:bot')
  @Post('bot/bots')
  async setBot(@Body() b: UpdateBotDto) {
    let needSync = false;
    if (typeof b.enabled === 'boolean') {
      if (!this.registry.setEnabled(b.botId, b.enabled)) {
        return { ok: false, error: '未知 botId: ' + b.botId };
      }
      needSync = true;
    }
    if (typeof b.credentialsRef === 'string') {
      const ref = b.credentialsRef.trim();
      if (ref) {
        if (!this.cfg.getGroup(ref)) return { ok: false, error: '凭据分组不存在: ' + ref };
        const bot = this.registry.get(b.botId);
        if (bot && this.registry.channelMismatch(bot, ref)) {
          return {
            ok: false,
            error: `渠道不匹配：实例为 ${bot.type}，凭据分组为 ${this.cfg.channelOfGroup(ref)}`,
          };
        }
      }
      if (!this.registry.setCredentialsRef(b.botId, ref)) {
        return { ok: false, error: '凭据绑定失败（botId 不存在）' };
      }
      needSync = true;
    }
    if (typeof b.displayName === 'string') {
      if (!this.manifest.setDisplayName(b.botId, b.displayName)) {
        return { ok: false, error: '展示名保存失败（botId 不存在）' };
      }
    }
    if (typeof b.queryTimeout === 'number') {
      if (!this.manifest.setQueryTimeout(b.botId, b.queryTimeout)) {
        return { ok: false, error: '查询超时设置失败（botId 不存在或数值非法）' };
      }
    }
    const sync = needSync ? await this.gateway.sync(this.registry.activeRefs()) : null;
    if (sync) this.diag.record('config', `实例 ${b.botId} 变更并同步连接（${sync.detail}）`);
    return { ok: true, bots: this.registry.listStatus(), reload: sync };
  }

  /**
   * Bot v3 列表（对齐 LangBot Bot 实体）：每个 bot 内嵌 adapter_config（secret 脱敏）。
   * connected 由网关真实连接态填充（按凭据 ref 判断），不是写死的装饰值。
   */
  /**
   * 新建 Bot（对齐 LangBot 侧栏 +）：返回脱敏定义，前端选中它继续配置凭据。
   * 默认 enable=false、默认路由指向已有处理器，未填凭据时网关不会建连。
   */
  @RequirePerm('admin:bot')
  @Post('bot/bots/create')
  createBot(@Body() b: CreateBotDto) {
    const bot = this.cfg.createBot(b);
    if (!bot) return { ok: false, error: '名称不能为空或渠道暂未支持' };
    this.diag.record('config', `新建 Bot ${bot.id}（${bot.name}）`, { botId: bot.id });
    return { ok: true, bot };
  }

  @RequirePerm('admin:bot')
  @Get('bot/bots')
  listBots() {
    const connections = this.gateway.listConnections();
    const bots = this.cfg.listBots().map((b) => {
      const ref = this.registry.refOf(b.id);
      const connected = !!ref && connections.some(
        (c) => c.connected && (c.ref === ref || (c as { credentialsRef?: string }).credentialsRef === ref),
      );
      return { ...b, connected };
    });
    return { ok: true, bots, commands: this.cfg.getBuiltinCommands?.() ?? [] };
  }

  /**
   * Bot v3 整包更新：enable/clientId/secret/策略等写回 bot 定义，
   * secret 用 ****** 占位时沿用原值。enable 变化触发增量连接同步。
   */
  @RequirePerm('admin:bot')
  @Put('bot/bots/:id')
  async updateBotDefinition(@Param('id') id: string, @Body() b: UpdateBotDefinitionDto) {
    const before = this.cfg.getBotRaw(id);
    if (!before) return { ok: false, error: '未知 botId: ' + id };
    const patch: Record<string, unknown> = { ...b };

    // 绑定流水线不再把它的 config 镜像进 bot.pipeline_config：
    // 运行时按 event_bindings 里的 target_type/target_uuid 实时查独立流水线实体，
    // 改流水线配置立即生效，无需重存机器人（对齐 LangBot 的绑定语义）。
    const updated = this.cfg.updateBot(id, patch as never);
    if (!updated) return { ok: false, error: '更新失败' };

    // enable 或凭据内容变化才需要同步连接；仅名称/描述/策略变化不重连。
    const enableChanged = typeof b.enable === 'boolean' && b.enable !== before.enable;
    const secretChanged = typeof b.secret === 'string' && b.secret && b.secret !== SECRET_MASK;
    const clientChanged = typeof b.adapter_config?.clientId === 'string';
    let reload = null;
    if (enableChanged || secretChanged || clientChanged) {
      reload = await this.gateway.sync(this.registry.activeRefs());
      this.diag.record('config', `Bot ${id} 配置变更并同步连接（${reload.detail}）`);
    }
    return { ok: true, bot: this.cfg.getBot(id), reload };
  }

  /** 路由干跑（对齐 LangBot dry_run_event_route）：不分发、不计数，只返回命中规则与逐步诊断。 */
  @RequirePerm('admin:bot')
  @Post('bot/bots/:id/route-dry-run')
  dryRunRoute(@Param('id') id: string, @Body() b: RouteDryRunDto) {
    return { ok: true, ...this.cfg.dryRunRoute(id, b) };
  }

  /** 最近路由匹配记录：从真实诊断事件流按规则统计命中，非编造数据。 */
  @RequirePerm('admin:bot')
  @Get('bot/bots/:id/route-matches')
  routeMatches(@Param('id') id: string) {
    const events = this.diag.snapshot(200).events;
    return { ok: true, matches: this.cfg.routeMatches(id, events) };
  }

  /**
   * 路由状态记录（对齐 LangBot GET /api/v1/platform/bots/{id}/event-routes/status）。
   *
   * 来源：消息运行时在路由决策点写入的 trace（内存日志，重启清空）；
   * 按当前 binding 骨架聚合成 routes / unmatched_events / stale_routes。
   */
  @RequirePerm('admin:bot')
  @Get('bot/bots/:id/event-routes/status')
  async eventRouteStatuses(@Param('id') id: string) {
    const def = this.cfg.getBotRaw(id);
    const bindings = (def?.event_bindings || []).map((b) => ({
      id: b.id,
      event_pattern: b.event_pattern,
      target_type: b.target_type,
      target_uuid: b.target_uuid,
      target_name: b.target_name,
      enabled: b.enabled,
      order: b.order,
      description: b.description,
    }));
    // 计数优先读 PG（重启后仍准），无 PG/失败回落内存桶。
    const counts = await this.diag.routeCountsForAsync(id);
    return {
      ok: true,
      ...aggregateRouteStatuses(this.diag.routeTracesFor(id), bindings, counts),
    };
  }

  /**
   * 机器人日志（对齐 LangBot 的 POST /api/v1/platform/bots/{id}/logs）。
   *
   * 平台事件调试弹窗按 from_index / max_count 轮询拉取；返回字段名与
   * LangBot 的 BotLog 一致（seq_id / timestamp / level / text / metadata）。
   */
  @RequirePerm('admin:bot')
  @Post('bot/bots/:id/logs')
  botLogs(@Param('id') id: string, @Body() b: BotLogsQueryDto) {
    const { logs, total_count } = this.diag.logsForBot(
      id,
      this.refsOfBot(id),
      b.from_index ?? -1,
      b.max_count ?? 10,
    );
    return { ok: true, logs, total_count };
  }

  /**
   * 平台命令注册计划（对齐 LangBot 的 build_command_plan + PlatformCommandRegistration）。
   *
   * 返回：平台能力（max_commands / name_pattern / description_max_length）、
   * 可注册的命令、被拒的命令与原因、以及上次同步状态。
   */
  @RequirePerm('admin:bot')
  @Get('bot/bots/:id/platform-commands')
  platformCommands(@Param('id') id: string) {
    const bot = this.cfg.getBot(id);
    if (!bot) return { ok: false, error: '未知 botId: ' + id };
    const capability = platformCommandCapability(bot.adapter);
    const plan = buildCommandPlan(this.cfg.commandSettingsForBot(id), capability);
    return { ok: true, ...plan, sync: platformCommandSyncState(id) };
  }

  /**
   * 同步平台命令（对齐 LangBot 的 sync_bot_platform_commands）。
   *
   * 本项目没有 Telegram / Discord 的适配器运行时，写不进平台的命令菜单，
   * 因此这里如实返回原因，同时把命令计划与被拒项算清楚给界面用。
   */
  @RequirePerm('admin:bot')
  @Post('bot/bots/:id/platform-commands/sync')
  syncPlatformCommands(@Param('id') id: string) {
    const bot = this.cfg.getBot(id);
    if (!bot) return { ok: false, error: '未知 botId: ' + id };
    const capability = platformCommandCapability(bot.adapter);
    const plan = buildCommandPlan(this.cfg.commandSettingsForBot(id), capability);
    const error = capability
      ? '本项目没有 Telegram / Discord 的适配器运行时，无法把命令写进平台'
      : '当前适配器不支持注册平台命令（Telegram / Discord 才可以）';
    setPlatformCommandSyncState(id, { error, rejected: plan.rejected });
    return { ok: false, error, ...plan, sync: platformCommandSyncState(id) };
  }

  /* ── 会话推送 webhook（对齐 LangBot 的 push-webhooks 管理端点） ──────────────── */

  /** 推送 webhook 列表（可按 session_id 过滤）。 */
  @RequirePerm('admin:bot')
  @Get('bot/bots/:id/push-webhooks')
  listPushWebhooks(@Param('id') id: string, @Query('session_id') sessionId?: string) {
    const items = this.cfg
      .listPushWebhooks(id)
      .filter((h) => !sessionId || h.session_id === sessionId)
      .map((h) => this.presentPushHook(h));
    return { ok: true, items };
  }

  /** 创建推送 webhook。 */
  @RequirePerm('admin:bot')
  @Post('bot/bots/:id/push-webhooks')
  createPushWebhook(@Param('id') id: string, @Body() b: PushWebhookCreateDto) {
    if (!this.cfg.getBot(id)) return { ok: false, error: '未知 botId: ' + id };
    const hook = this.cfg.createPushWebhook(id, b);
    if (!hook) return { ok: false, error: '创建推送 webhook 失败' };
    return { ok: true, item: this.presentPushHook(hook) };
  }

  /** 修改推送 webhook。 */
  @RequirePerm('admin:bot')
  @Put('bot/bots/:id/push-webhooks/:uuid')
  updatePushWebhook(@Param('id') id: string, @Param('uuid') uuid: string, @Body() b: PushWebhookEditDto) {
    const hook = this.cfg.updatePushWebhook(id, uuid, b);
    if (!hook) return { ok: false, error: '推送 webhook 不存在' };
    return { ok: true, item: this.presentPushHook(hook) };
  }

  /** 轮换 token（可选同时重置签名密钥）。 */
  @RequirePerm('admin:bot')
  @Post('bot/bots/:id/push-webhooks/:uuid/rotate')
  rotatePushWebhook(@Param('id') id: string, @Param('uuid') uuid: string, @Body() b: PushWebhookRotateDto) {
    const hook = this.cfg.rotatePushWebhook(id, uuid, !!b.reset_secret);
    if (!hook) return { ok: false, error: '推送 webhook 不存在' };
    return { ok: true, item: this.presentPushHook(hook) };
  }

  /**
   * 测试推送 webhook（对齐 LangBot POST /<hook_uuid>/test）。
   *
   * 用固定测试文案走与真实投递相同的管线，验证目标人/群能否收到；
   * 不依赖外部 HTTP 或微信凭据。成功即代表真实投递链路可用。
   */
  @RequirePerm('admin:bot')
  @Post('bot/bots/:id/push-webhooks/:uuid/test')
  async testPushWebhook(@Param('id') id: string, @Param('uuid') uuid: string, @Body() b: PushWebhookTestDto) {
    const hook = this.cfg.getPushWebhook(id, uuid);
    if (!hook) return { ok: false, error: '推送 webhook 不存在' };
    if (!hook.enabled) return { ok: false, error: 'Webhook disabled' };
    try {
      const result = await this.pushDelivery.deliver(id, hook, this.pushDelivery.testMessage(b?.text || PUSH_TEST_TEXT));
      this.cfg.recordPushAttempt(id, hook.uuid, '');
      this.diag.record('message_in', `推送 webhook 测试 ${hook.name}`, {
        channel: 'push', ref: hook.target_id, botId: id,
        sessionId: hook.session_id || hook.target_id,
        detail: { test: true },
      });
      return { ok: true, reply: result.reply };
    } catch (e) {
      const message = (e as Error).message;
      this.cfg.recordPushAttempt(id, hook.uuid, message);
      return { ok: false, error: message };
    }
  }

  /** 删除推送 webhook。 */
  @RequirePerm('admin:bot')
  @Delete('bot/bots/:id/push-webhooks/:uuid')
  deletePushWebhook(@Param('id') id: string, @Param('uuid') uuid: string) {
    if (!this.cfg.deletePushWebhook(id, uuid)) return { ok: false, error: '推送 webhook 不存在' };
    return { ok: true };
  }

  /** 删除 bot 定义并从网关移除其运行时连接。 */
  @RequirePerm('admin:bot')
  @Delete('bot/bots/:id')
  async deleteBot(@Param('id') id: string) {
    if (!this.cfg.deleteBot(id)) return { ok: false, error: '未知 botId: ' + id };
    const reload = await this.gateway.sync(this.registry.activeRefs());
    this.diag.record('config', `Bot ${id} 已删除并同步连接（${reload.detail}）`);
    return { ok: true, reload };
  }

  /**
   * 机器人绑定的凭据分组。
   *
   * 平台适配器原始事件发生在路由之前、还不知道命中哪个处理器，
   * 只能按「机器人绑定的凭据分组」归属；编译期实例与 v3 定义都可能持有绑定，
   * 两个来源都取。
   */
  private refsOfBot(id: string): string[] {
    const refs = new Set<string>();
    const fromManifest = this.manifest.getCredentialsRef(id);
    if (fromManifest) refs.add(fromManifest);
    const fromDefinition = this.cfg.credentialsRefOf(id);
    if (fromDefinition) refs.add(fromDefinition);
    return [...refs];
  }
}

/** 时间点是否落在 [startTime, endTime] 窗口内（未给边界则不限制）。 */
function inWindow(timestamp: string, startTime?: string, endTime?: string): boolean {
  const ts = Date.parse(timestamp);
  if (!Number.isFinite(ts)) return true;
  if (startTime) {
    const start = Date.parse(startTime);
    if (Number.isFinite(start) && ts < start) return false;
  }
  if (endTime) {
    const end = Date.parse(endTime);
    if (Number.isFinite(end) && ts > end) return false;
  }
  return true;
}

/**
 * 模型调用统计（口径对齐 LangBot 的 llm_stats）。
 *
 * 只统计真实记录：没有模型调用时全是 0，不伪造。
 */
function llmStatsOf(calls: BotLlmCallRecord[]): {
  total_calls: number;
  success_calls: number;
  error_calls: number;
  total_input_tokens: number;
  total_output_tokens: number;
  total_tokens: number;
  average_duration_ms: number;
} {
  const totalCalls = calls.length;
  const totalDuration = calls.reduce((sum, c) => sum + (c.duration || 0), 0);
  return {
    total_calls: totalCalls,
    success_calls: calls.filter((c) => c.status === 'success').length,
    error_calls: calls.filter((c) => c.status === 'error').length,
    total_input_tokens: calls.reduce((sum, c) => sum + (c.input_tokens || 0), 0),
    total_output_tokens: calls.reduce((sum, c) => sum + (c.output_tokens || 0), 0),
    total_tokens: calls.reduce((sum, c) => sum + (c.total_tokens || 0), 0),
    average_duration_ms: totalCalls ? Math.round(totalDuration / totalCalls) : 0,
  };
}
