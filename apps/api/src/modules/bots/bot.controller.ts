import { RequirePerm } from '../../common/decorators/require-perm.decorator';
import { Body, Controller, Get, Inject, Post } from '@nestjs/common';
import { BotConfigService, SECRET_MASK } from './bot-config.service';
import { BotRegistryService } from './bot-registry.service';
import { BotManifestService } from './bot-manifest.service';
import { BotGatewayService } from './bot-gateway.service';
import { BotDiagnosticsService } from './bot-diagnostics.service';
import { BOTS, Bot } from './bot.interface';
import { listChannelManifests } from './channel-manifest';
import { SaveBotConfigDto, SaveCredentialsDto, UpdateBotDto } from './bot.dto';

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
    @Inject(BOTS) private readonly bots: Bot[],
  ) {}

  /** 渠道清单：label / 能力 / 凭据字段 / 是否实现，前端据此动态渲染表单。 */
  @RequirePerm('admin:bot')
  @Get('bot/channels')
  channels() {
    return { ok: true, channels: listChannelManifests(), secretMask: SECRET_MASK };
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
}
