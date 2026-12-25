import { Inject, Injectable } from '@nestjs/common';
import { BOTS, Bot } from './bot.interface.js';
import { BotConfigService } from './bot-config.service.js';
import { EventBinding } from './bot-console.types.js';

/**
 * 插件市场与插件运行时（本项目口径）。
 *
 * 与 LangBot 的差异（必须如实说明，不能照搬）：
 *  - LangBot 的市场是**远程目录**（space.langbot.app 上的插件包），安装＝下载并加载
 *    第三方代码。本项目没有插件进程、没有第三方代码加载能力，也不做远程目录——
 *    市场里列出的是**本部署真实注册的处理器**（BOTS 工厂里的实例）。
 *  - LangBot 的插件安装到系统；本项目的处理器是编译期实例，运行时唯一能做的事
 *    是把它**接到某个机器人的路由规则上**。故：
 *      安装   = 在该机器人的路由规则里新增一条指向该处理器的兜底规则；
 *      卸载   = 删掉这条规则；
 *      启停   = 切换这条规则的 enabled（真正影响分发）。
 *
 * 这样「市场」里没有编造的条目，安装/卸载/启停都立刻改变真实行为，
 * 不会出现「装了却没反应」或「列表里有但装不上」的空壳功能。
 */

/** 插件市场里的一项（对齐 LangBot PluginMarketCardVO 的字段名子集）。 */
export interface BotPluginView {
  /** 插件 id（本项目即处理器 id）。 */
  id: string;
  /** 显示名。 */
  name: string;
  /** 作者（内置处理器统一署本项目名）。 */
  author: string;
  /** 版本（处理器没声明版本时显示「内置」）。 */
  version: string;
  /** 说明。 */
  description: string;
  /** 扩展类型：本项目只有 plugin。 */
  type: 'plugin';
  /** 能力标签。 */
  tags: string[];
  /** 落在哪些流水线阶段（本项目对 LangBot「插件组件」的落地）。 */
  stages: string[];
  /** 当前机器人是否已安装（已接入路由）。 */
  installed: boolean;
  /** 已安装时，这条路由规则是否启用；未安装为 false。 */
  enabled: boolean;
  /** 已安装时的路由规则 id。 */
  binding_id: string;
  /** 安装后的路由规则摘要（未安装为空串）。 */
  binding_summary: string;
}

/** 处理器所属的流水线阶段（与 bot-pipeline-config 的阶段表同口径）。 */
const PLUGIN_STAGES = ['process'];

/** 兜底规则的优先级：低于任何用户规则，保证不抢已有路由的行为。 */
const FALLBACK_PRIORITY = -1;

/**
 * 插件服务：市场目录 + 安装/卸载/启停。
 *
 * 目录来源只有一处——BOTS 工厂里真实注册的实例；清单（bots.manifest.ts）里的
 * botId 若没有对应实例，不会出现在市场里（避免列出装不上的东西）。
 */
@Injectable()
export class BotPluginService {
  constructor(
    @Inject(BOTS) private readonly bots: Bot[],
    private readonly cfg: BotConfigService,
  ) {}

  /**
   * 市场目录（含当前机器人的安装状态）。
   *
   * @param botId 当前机器人；为空时只列目录，不带安装状态。
   */
  list(botId?: string): BotPluginView[] {
    const def = botId ? this.cfg.getBot(botId) : null;
    const bindings = def?.event_bindings || [];
    return this.bots.map((bot) => {
      const binding = bindings.find(
        (b) => b.target_type === 'processor' && b.target_uuid === bot.botId,
      );
      return {
        id: bot.botId,
        name: bot.displayName || bot.botId,
        author: 'aeolus',
        version: bot.version || '内置',
        description: bot.description || '',
        type: 'plugin',
        tags: bot.tags || [],
        stages: PLUGIN_STAGES,
        installed: !!binding,
        enabled: binding ? binding.enabled !== false : false,
        binding_id: binding?.id || '',
        binding_summary: binding ? summarizeBinding(binding) : '',
      };
    });
  }

  /**
   * 安装：把处理器接到该机器人的路由规则末尾。
   *
   * 新增的是一条**兜底规则**：priority 低于所有已有规则、条件为空，
   * 因此只有其它规则都没命中时才会落到它——不会悄悄改变现有机器人的行为。
   * 幂等：已经装过就不再重复添加。
   */
  install(botId: string, pluginId: string): BotPluginView {
    const plugin = this.requirePlugin(pluginId);
    const def = this.cfg.getBot(botId);
    if (!def) throw new Error('机器人不存在');
    const bindings = def.event_bindings || [];
    if (bindings.some((b) => b.target_type === 'processor' && b.target_uuid === pluginId)) {
      return this.viewOf(plugin, botId);
    }
    const next: EventBinding[] = [
      ...bindings,
      {
        id: `plugin-${pluginId}-${Date.now().toString(36)}`,
        event_pattern: 'message.received',
        target_type: 'processor',
        target_uuid: pluginId,
        target_name: plugin.displayName || pluginId,
        filters: [],
        priority: FALLBACK_PRIORITY,
        enabled: true,
        description: `插件市场安装：${plugin.displayName || pluginId}`,
        order: bindings.length,
      },
    ];
    this.cfg.updateBot(botId, { event_bindings: next });
    return this.viewOf(plugin, botId);
  }

  /** 卸载：删掉该机器人在这个插件上的路由规则。 */
  uninstall(botId: string, pluginId: string): { removed: number } {
    const def = this.cfg.getBot(botId);
    if (!def) throw new Error('机器人不存在');
    const next = (def.event_bindings || []).filter(
      (b) => !(b.target_type === 'processor' && b.target_uuid === pluginId),
    );
    const removed = (def.event_bindings || []).length - next.length;
    if (removed) this.cfg.updateBot(botId, { event_bindings: next });
    return { removed };
  }

  /** 启停：切换该机器人在这个插件上的路由规则是否生效。 */
  setEnabled(botId: string, pluginId: string, enabled: boolean): BotPluginView {
    const def = this.cfg.getBot(botId);
    if (!def) throw new Error('机器人不存在');
    // 先确认插件真的注册过：未注册的插件报「不存在」，别让人以为是安装状态问题。
    const plugin = this.requirePlugin(pluginId);
    const bindings = def.event_bindings || [];
    let hit = false;
    const next = bindings.map((b) => {
      if (b.target_type !== 'processor' || b.target_uuid !== pluginId) return b;
      hit = true;
      return { ...b, enabled: enabled };
    });
    if (!hit) throw new Error('插件未安装');
    this.cfg.updateBot(botId, { event_bindings: next });
    return this.viewOf(plugin, botId);
  }

  /** 取真实注册的处理器；没注册就是不存在。 */
  private requirePlugin(pluginId: string): Bot {
    const plugin = this.bots.find((b) => b.botId === pluginId);
    if (!plugin) throw new Error('插件不存在');
    return plugin;
  }

  /** 组装某插件在某机器人上的视图。 */
  private viewOf(plugin: Bot, botId: string): BotPluginView {
    const hit = this.list(botId).find((p) => p.id === plugin.botId);
    if (!hit) throw new Error('插件不存在');
    return hit;
  }
}

/** 路由规则摘要（给前端展示这条规则长什么样）。 */
function summarizeBinding(binding: EventBinding): string {
  const conditions = (binding.filters || []).map(
    (f) => `${f.field} ${f.operator} ${String(f.value)}`,
  );
  const where = conditions.length ? conditions.join('，') : '无条件';
  return `${binding.event_pattern} · ${where} · 优先级 ${binding.priority}`;
}
