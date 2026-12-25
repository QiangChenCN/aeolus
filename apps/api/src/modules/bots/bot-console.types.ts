/**
 * Bot 控制台数据类型（无依赖，供配置仓库、消息管线与控制面共用）。
 *
 * 对应 LangBot 的 Message Policy / Provider+Model / Knowledge Base / Extension 概念，
 * 但只保留本项目 Nest 单进程内可落地的配置层，不引入 Python 插件运行时或向量库。
 */

import { type MessagePolicy } from './bot-message-policy.js';
import { type CustomMenu } from './bot-wxoa-menu.js';
import { type SessionPushWebhook } from './bot-push-webhook.js';
import { type PipelineConfig } from './bot-pipeline-config.js';

export type { MessagePolicy, PipelineConfig };

/**
 * 消息策略：入口准入 → 安全 → 出口处理，默认全关以保持既有行为。
 *
 * 这是「运行时视图」：BotPolicyMiddleware 直接消费这些扁平字段。
 * 存储与界面用的是 LangBot 原生的三段结构（MessagePolicy，见
 * bot-message-policy.ts），两者通过 bot-policy-legacy.ts 双向转换。
 */
export interface BotPolicy {
  enabled: boolean;
  commandsEnabled: boolean;
  /** 群响应规则：仅 @ 机器人的消息才响应 */
  requireAt: boolean;
  /** 触发前缀，留空表示不限制 */
  prefixes: string[];
  /** 访问控制（发送者 ID），白名单非空时只允许名单内 */
  allowList: string[];
  denyList: string[];
  /** 命中即静默忽略 */
  ignoreWords: string[];
  /** 命中即拦截并回复提示 */
  contentFilter: string[];
  /** 每会话每分钟允许的消息数，0 = 不限 */
  rateLimit: number;
  /** 出口强制延迟（毫秒），有限非负数 */
  delayMs: number;
  atSender: boolean;
  quoteOriginal: boolean;
}

export const DEFAULT_BOT_POLICY: BotPolicy = {
  enabled: false,
  commandsEnabled: true,
  requireAt: false,
  prefixes: [],
  allowList: [],
  denyList: [],
  ignoreWords: [],
  contentFilter: [],
  rateLimit: 0,
  delayMs: 0,
  atSender: false,
  quoteOriginal: false,
};

/**
 * 系统命令：对齐 LangBot 真实内置命令（pkg/command/catalog.py 的 DESCRIPTIONS）。
 * 分组与权限同样对齐 permissions.py 的 BUILTIN_GROUPS / builtin_settings。
 * reset 是 new 的别名，不单列。
 */
export type CommandGroup = 'session' | 'info' | 'admin';
export type CommandPermission = 'everyone' | 'admins';

export interface BuiltinCommand {
  name: string;
  group: CommandGroup;
  aliases: string[];
  description: string;
  defaultEnabled: boolean;
  defaultPermission: CommandPermission;
}

const CMD = (
  name: string,
  group: CommandGroup,
  description: string,
  opts: Partial<Pick<BuiltinCommand, 'aliases' | 'defaultEnabled' | 'defaultPermission'>> = {},
): BuiltinCommand => ({
  name, group, description,
  aliases: opts.aliases || [],
  defaultEnabled: opts.defaultEnabled ?? true,
  defaultPermission: opts.defaultPermission ?? (group === 'admin' ? 'admins' : 'everyone'),
});

/** 13 个内置命令，与 LangBot catalog.py:5 一一对应。 */
export const BUILTIN_COMMANDS: BuiltinCommand[] = [
  CMD('help', 'session', '列出可用命令'),
  CMD('new', 'session', '开启新会话', { aliases: ['reset'] }),
  CMD('stop', 'session', '停止当前回复'),
  CMD('retry', 'session', '重新生成上一条回复'),
  CMD('undo', 'session', '移除上一轮'),
  CMD('remind', 'session', '列出或取消本会话提醒'),
  CMD('whoami', 'info', '显示发送者与会话 ID'),
  CMD('status', 'info', '显示会话状态'),
  CMD('usage', 'info', '显示会话用量与 Token'),
  CMD('model', 'admin', '查看或切换会话模型', { defaultEnabled: false }),
  CMD('tools', 'admin', '列出可用工具'),
  CMD('plugins', 'admin', '列出已启用插件'),
  CMD('version', 'admin', '显示版本'),
];

/** 兼容旧调用：只取命令名数组（不再包含臆想的 commands，reset 仍是别名故保留）。 */
export const SYSTEM_COMMANDS = ['help', 'new', 'reset', 'stop', 'retry', 'undo', 'remind', 'whoami', 'status', 'usage', 'model', 'tools', 'plugins', 'version'];

/** 请求协议（LangBot requester 概念），统一由 BotLlmService 构造与解析。 */
export const LLM_REQUESTERS = [
  'openai-chat-completions', 'anthropic-messages', 'gemini-generate-content',
] as const;
export type LlmRequester = (typeof LLM_REQUESTERS)[number];
export const DEFAULT_REQUESTER: LlmRequester = 'openai-chat-completions';

/** 供应商：一个可复用的模型请求后端（含明文 apiKey，仅内部使用，对外脱敏）。 */
export interface ConsoleProvider {
  name: string;
  baseUrl?: string;
  requester?: LlmRequester;
  apiKey?: string;
  timeoutMs?: number;
}

export interface ConsoleModel {
  /** 配置名，llm.defaultModel 引用它 */
  name: string;
  /** 关联 ConsoleProvider.name */
  provider?: string;
  /** 实际传给供应商的模型标识，缺省用 name */
  modelId?: string;
  systemPrompt?: string;
  temperature?: number;
  maxTokens?: number;
  abilities?: string[];
}

/** LLM 回落与会话上下文设置。enabled 默认 false，不改变既有处理器行为。 */
export interface LlmSettings {
  enabled: boolean;
  defaultModel: string;
  /** 每会话保留的历史轮数（一轮 = user + assistant） */
  maxHistory: number;
  /** 历史有效期（分钟） */
  historyTtlMin: number;
  systemPrompt: string;
  /** 规则处理器返回用法提示 / 错误态时是否回落到模型 */
  fallbackOnHint: boolean;
  fallbackOnError: boolean;
  timeoutMs: number;
  /** 回落前检索知识库并把命中片段注入上下文 */
  ragEnabled: boolean;
  /** 最多注入几条知识库命中 */
  ragTopK: number;
}

export const DEFAULT_LLM_SETTINGS: LlmSettings = {
  enabled: false,
  defaultModel: '',
  maxHistory: 5,
  historyTtlMin: 60,
  systemPrompt: '你是企业内部的智能助手，请用简洁中文回答；不确定时如实说明。',
  fallbackOnHint: true,
  fallbackOnError: false,
  timeoutMs: 20000,
  ragEnabled: true,
  ragTopK: 3,
};

export interface ConsoleDocument {
  title: string;
  content: string;
}

export interface ConsoleKnowledge {
  name: string;
  engine?: string;
  documents: ConsoleDocument[];
}

export interface ConsoleExtension {
  name: string;
  kind?: string;
  endpoint?: string;
}

/** 控制台管理面清单，落在 bot_config.json 的 console 字段。 */
export interface BotConsoleData {
  providers: ConsoleProvider[];
  models: ConsoleModel[];
  knowledge: ConsoleKnowledge[];
  extensions: ConsoleExtension[];
  llm: LlmSettings;
}

export const EMPTY_BOT_CONSOLE: BotConsoleData = {
  providers: [], models: [], knowledge: [], extensions: [],
  llm: { ...DEFAULT_LLM_SETTINGS },
};

/** 传给模型服务的消息（与具体 requester 无关）。 */
export interface LlmMessage {
  role: 'system' | 'user' | 'assistant';
  content: string;
}

/**
 * Bot v3 定义：对齐 LangBot 的 Bot 实体（pkg/entity/persistence/bot.py:39）。
 * event_bindings 的私聊/群聊@两条规则真实驱动 message_policy.requireAt，
 * 不是空壳；plugin_processors / platform_command_sync 在本项目无对应实体，不引入。
 *
 * secret 按 LangBot 约定内嵌在 adapter_config（不再依赖独立的凭据分组作为真相源）；
 * credentials 分组保留为兼容视图，供网关按 ref 读取时回退。
 */
export interface BotAdapterConfig {
  /** 钉钉 AppKey / 企微 BotID 等，对齐凭据分组的 clientId。 */
  clientId: string;
  /** 钉钉 AppSecret / 企微 Secret；回显时以 SECRET_MASK 占位。 */
  secret: string;
  /** 渠道类型（dingtalk / wecom ...）。 */
  type: string;
  /** 查询超时（秒）。 */
  queryTimeout?: number;
  /** 是否启用 AI 卡片打字效果（仅 stream 渠道）。 */
  aiCardTyping?: boolean;
  /** 其他渠道参数，原样保留。 */
  extra?: Record<string, string>;
  /** 微信公众号自定义菜单（LangBot 存在 adapter_config.custom_menu）。 */
  customMenu?: CustomMenu;
  /** 同一个菜单的 LangBot 原键名（读取时兼容）。 */
  custom_menu?: CustomMenu;
}

/** command_settings：对齐 LangBot Bot.command_settings（permissions.py）。 */
export interface BotCommandSettings {
  enabled: boolean;
  prefixes: string[];
  groupBypassRespondRules?: boolean;
  /** 每个内置命令的启用与权限覆盖（只写要改的项）。 */
  builtin?: Record<string, { enabled?: boolean; permission?: CommandPermission }>;
  /** 插件命令权限：键为 author/plugin/command，值为 everyone / admins。 */
  plugin_permissions?: Record<string, CommandPermission>;
  /** 无权限时的行为：silent 不回复 / notice 回一句提示。 */
  denied_reply?: 'silent' | 'notice';
  /** 机器人管理员（聊天用户 id）：只有他们能用「仅管理员」命令。 */
  admins?: string[];
  /** 注册到平台（仅 Telegram / Discord 支持同步）。 */
  platform_commands?: { enabled: boolean; selected: string[] };
}

/** 事件路由规则：结构对齐 LangBot event_bindings（bot.py:223-244）。 */
export interface EventBinding {
  id: string;
  event_pattern: string;
  /**
   * 目标类型：processor 是本项目自有处理器；其余对齐 LangBot
   * （pipeline / agent / workflow / discard）。pipeline 指向独立流水线实体 id。
   */
  target_type: 'processor' | 'pipeline' | 'agent' | 'workflow' | 'discard';
  target_uuid: string;
  target_name: string;
  /** 过滤条件：chat_type=person/group、is_at_bot=true，对齐 LangBot 默认规则。 */
  filters: Array<{ field: string; operator: string; value: string | boolean }>;
  priority: number;
  enabled: boolean;
  description: string;
  order: number;
  /**
   * 路由级消息策略覆盖（对齐 LangBot EventBinding.policy）。
   * undefined / null = 继承机器人默认策略；
   * 对象 = 只含「显式改过的键」的部分覆盖，运行期在机器人默认策略之上逐键合并。
   */
  policy?: Partial<import('./bot-message-policy.js').MessagePolicy> | null;
}

/** LangBot 默认两条路由规则：私聊直答 + 群聊@（对齐 bot.py:659-687）。 */
export function defaultEventBindings(targetUuid = 'std-achievement', targetName = '运力达成查询'): EventBinding[] {
  return [
    {
      id: 'route-private', event_pattern: 'message.received', target_type: 'processor',
      target_uuid: targetUuid, target_name: targetName,
      filters: [{ field: 'chat_type', operator: 'eq', value: 'person' }],
      priority: 0, enabled: true, order: 0,
      description: 'Private chat: respond directly',
    },
    {
      id: 'route-group-at', event_pattern: 'message.received', target_type: 'processor',
      target_uuid: targetUuid, target_name: targetName,
      filters: [
        { field: 'chat_type', operator: 'eq', value: 'group' },
        { field: 'is_at_bot', operator: 'eq', value: true },
      ],
      priority: 0, enabled: true, order: 1,
      description: 'Group chat: respond only when the bot is @mentioned',
    },
  ];
}

/** 单个 Bot：字段对齐 LangBot Bot 实体中本项目可落地的部分。 */
export interface BotDefinition {
  /** 对齐 LangBot uuid；本项目沿用稳定 botId（如 std-achievement）。 */
  id: string;
  name: string;
  description: string;
  /** 平台适配器标识。 */
  adapter: string;
  enable: boolean;
  /** 适配器配置（含 secret，LangBot 约定）。 */
  adapter_config: BotAdapterConfig;
  /** 命令设置。 */
  command_settings: BotCommandSettings;
  /** 事件路由规则（真实驱动 requireAt）。 */
  event_bindings: EventBinding[];
  /**
   * 消息策略（per-bot）：LangBot 原生三段结构
   * （trigger / safety / output，另有可选 plugins 选择）。
   */
  message_policy: MessagePolicy;
  /**
   * 敏感词表（本项目扩展）：LangBot 把词库放在全局文件里，
   * 本项目沿用内联词表；由 safety.content-filter 的开关决定是否启用。
   */
  sensitive_words: string[];
  /**
   * 流水线配置（对齐 LangBot 的 pipeline config）。
   *
   * 目前落地 ai.runner.group-context（群聊上下文按成员独立还是整群共享）。
   */
  pipeline_config?: PipelineConfig;
  /**
   * 会话推送 webhook（对齐 LangBot 的 session_push_webhooks）。
   *
   * 含 token / secret，不能随机器人视图一起对外暴露，只在管理端点里返回。
   */
  push_webhooks?: SessionPushWebhook[];
}

/** 对外展示的 Bot 视图（secret 脱敏）。 */
export interface BotDefinitionView extends Omit<BotDefinition, 'adapter_config' | 'push_webhooks'> {
  adapter_config: Omit<BotAdapterConfig, 'secret'> & { secretMask: string; hasSecret: boolean };
  connected?: boolean;
}

export const DEFAULT_COMMAND_SETTINGS: BotCommandSettings = {
  enabled: true,
  prefixes: ['/'],
  groupBypassRespondRules: true,
  builtin: {},
};
