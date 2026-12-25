import { Body, Controller, Delete, Get, HttpException, HttpStatus, Param, Post, Put, Query } from '@nestjs/common';
import { RequirePerm } from '../../common/decorators/require-perm.decorator.js';
import { BotPluginService } from './bot-plugin.service.js';

/**
 * 插件市场端点。
 *
 * 市场目录只列本部署真实注册的处理器（见 bot-plugin.service 的说明）；
 * 安装/卸载/启停直接改机器人的路由规则，因此改动立刻影响真实分发。
 */
@Controller('api/bot/plugins')
export class BotPluginController {
  constructor(private readonly plugins: BotPluginService) {}

  /** 市场目录（带当前机器人的安装状态）。 */
  @RequirePerm('admin:bot')
  @Get()
  list(@Query('botId') botId?: string) {
    return { ok: true, plugins: this.plugins.list(botId || undefined) };
  }

  /** 安装：把处理器接到该机器人的路由规则末尾（兜底规则）。 */
  @RequirePerm('admin:bot')
  @Post(':pluginId/install')
  install(@Param('pluginId') pluginId: string, @Body() body: { botId?: string }) {
    const botId = String(body?.botId || '').trim();
    if (!botId) throw new HttpException('缺少 botId', HttpStatus.BAD_REQUEST);
    try {
      return { ok: true, plugin: this.plugins.install(botId, pluginId) };
    } catch (e) {
      throw new HttpException((e as Error).message, HttpStatus.BAD_REQUEST);
    }
  }

  /** 卸载：移除该机器人在这个插件上的路由规则。 */
  @RequirePerm('admin:bot')
  @Delete(':pluginId')
  uninstall(@Param('pluginId') pluginId: string, @Query('botId') botId?: string) {
    if (!botId) throw new HttpException('缺少 botId', HttpStatus.BAD_REQUEST);
    try {
      return { ok: true, ...this.plugins.uninstall(botId, pluginId) };
    } catch (e) {
      throw new HttpException((e as Error).message, HttpStatus.BAD_REQUEST);
    }
  }

  /** 启停：切换该机器人在这个插件上的路由规则是否生效。 */
  @RequirePerm('admin:bot')
  @Put(':pluginId/enabled')
  setEnabled(
    @Param('pluginId') pluginId: string,
    @Body() body: { botId?: string; enabled?: boolean },
  ) {
    const botId = String(body?.botId || '').trim();
    if (!botId) throw new HttpException('缺少 botId', HttpStatus.BAD_REQUEST);
    if (typeof body?.enabled !== 'boolean') {
      throw new HttpException('缺少 enabled', HttpStatus.BAD_REQUEST);
    }
    try {
      return { ok: true, plugin: this.plugins.setEnabled(botId, pluginId, body.enabled) };
    } catch (e) {
      throw new HttpException((e as Error).message, HttpStatus.BAD_REQUEST);
    }
  }
}
