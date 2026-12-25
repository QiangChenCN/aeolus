import { Body, Controller, Get, Post, Query } from '@nestjs/common';
import { RequirePerm } from '../../common/decorators/require-perm.decorator.js';
import { WecomCliService } from './wecom-cli.service.js';
import { WecomConfigService } from './wecom-config.service.js';

/**
 * 企业微信 CLI 集成（系统设置 → 三方集成 → 企业微信）。
 * 全部端点限 admin:bot（与钉钉设置同权限，不新增权限点，不影响现有角色配置）。
 *
 * 命令能力：CLI 的服务目录与工具 schema 在线下发，故只暴露通用代理（service/method/json），
 * 不写死任何业务方法名——CLI 升级后无需改本项目代码。
 */
@Controller('api/wecom')
export class WecomController {
  constructor(
    private readonly cfg: WecomConfigService,
    private readonly cli: WecomCliService,
  ) {}

  @RequirePerm('admin:bot')
  @Get('config')
  config() {
    return this.cfg.masked();
  }

  @RequirePerm('admin:bot')
  @Post('config')
  saveConfig(@Body() b: Record<string, unknown>) {
    return this.cfg.save(b || {});
  }

  /** 授权状态：未安装 CLI 时把原始错误（含 ENOENT 提示）回传，不伪装成「未授权」。 */
  @RequirePerm('admin:bot')
  @Get('status')
  status() {
    return this.cli.status();
  }

  @RequirePerm('admin:bot')
  @Get('version')
  version() {
    return this.cli.version();
  }

  /** 检查更新：只读查询 npm 最新版本，不修改环境。 */
  @RequirePerm('admin:bot')
  @Get('update/check')
  checkUpdate() {
    return this.cli.checkUpdate();
  }

  @RequirePerm('admin:bot')
  @Get('update/status')
  updateStatus() {
    return this.cli.getUpgradeProgress();
  }

  /** 启动异步升级（npm install -g @wecom/cli@latest），立即返回进度快照。 */
  @RequirePerm('admin:bot')
  @Post('update/start')
  startUpdate() {
    return this.cli.startUpgrade();
  }

  /** 首次安装 CLI（npm install -g @wecom/cli）；进度沿用 update/status 轮询。 */
  @RequirePerm('admin:bot')
  @Post('install')
  install() {
    return this.cli.startInstall();
  }

  /** schema?name=service.resource.method；不传 name 则列出全部服务。 */
  @RequirePerm('admin:bot')
  @Get('schema')
  schema(@Query('name') name: string) {
    return this.cli.schema(name);
  }

  /** 通用调用：{service, method, json?}；原样回传 stdout/stderr/exitCode。 */
  @RequirePerm('admin:bot')
  @Post('invoke')
  invoke(@Body() b: Record<string, unknown>) {
    return this.cli.invoke(b || {});
  }

  @RequirePerm('admin:bot')
  @Post('auth/init')
  authInit() {
    return this.cli.authInit();
  }

  @RequirePerm('admin:bot')
  @Get('auth/qrcode')
  qrcode() {
    return this.cli.qrcode();
  }

  @RequirePerm('admin:bot')
  @Get('auth/log')
  authLog() {
    return this.cli.authLog();
  }

  @RequirePerm('admin:bot')
  @Post('auth/cancel')
  authCancel() {
    return this.cli.authCancel();
  }
}
