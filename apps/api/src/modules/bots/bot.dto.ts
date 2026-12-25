import { Type } from 'class-transformer';
import {
  IsArray, IsBoolean, IsIn, IsNumber, IsObject, IsOptional, IsString,
  Length, Matches, Max, MaxLength, Min, ValidateBy, ValidateIf, ValidateNested,
  ValidationOptions,
} from 'class-validator';
import { CHANNEL_TYPES } from './channel-manifest.js';

/**
 * 值必须是字符串或布尔值。
 *
 * 路由条件的 value 随字段类型变化：布尔字段（是否 @ 本机器人）用 true/false，
 * 其余用字符串。class-validator 没有内置的「二者之一」装饰器，
 * 用 @ValidateIf 组合两条规则在不同版本下顺序不稳定，这里自写一条更明确。
 */
export const IsBooleanOrString = (validationOptions?: ValidationOptions) =>
  ValidateBy(
    {
      name: 'isBooleanOrString',
      validator: {
        validate: (value: unknown) => typeof value === 'boolean' || typeof value === 'string',
        defaultMessage: () => '值必须是字符串或布尔值',
      },
    },
    validationOptions,
  );

/** 全局开关：沿用历史字段名，避免前端改动。 */
export class SaveBotConfigDto {
  @IsOptional()
  @IsBoolean()
  botEnabled?: boolean;
}

/** 扫码登录：拉起二维码（平台标识来自渠道清单的 loginPlatform）。 */
export class StartQrLoginDto {
  @IsString()
  @Length(1, 32)
  platform!: string;
}

/** 扫码登录：提交微信手机上显示的数字（对齐 LangBot 的 weixin_verify）。 */
export class VerifyQrLoginDto {
  @IsString()
  @Matches(/^\d{1,12}$/, { message: 'invalid_verify_code' })
  verify_code!: string;
}

/** 扫码登录：放弃当前会话。 */
export class CancelQrLoginDto {
  @IsString()
  @Length(1, 64)
  sessionId!: string;
}

/** 单组凭据；secret 传 ****** 表示「保留原值」（LangBot 的占位恢复思路）。 */
export class CredentialGroupDto {
  @IsString()
  @Length(1, 128)
  id!: string;

  @IsOptional()
  @IsString()
  @Length(0, 128)
  label?: string;

  @IsString()
  @Length(0, 512)
  clientId!: string;

  @IsOptional()
  @IsString()
  secret?: string;

  @IsOptional()
  @IsBoolean()
  enabled?: boolean;

  @IsOptional()
  @IsIn(CHANNEL_TYPES)
  type?: string;

  @IsOptional()
  @IsObject()
  extra?: Record<string, string>;

  /** 钉钉 AI 卡片逐字动画；仅具备 stream 能力的渠道生效，后端按渠道能力门控。 */
  @IsOptional()
  @IsBoolean()
  aiCardTyping?: boolean;
}

export class SaveCredentialsDto {
  @IsArray()
  @ValidateNested({ each: true })
  @Type(() => CredentialGroupDto)
  groups!: CredentialGroupDto[];
}

/** 实例补丁：字段可选，未传即不修改。 */
export class UpdateBotDto {
  @IsString()
  @Length(1, 128)
  botId!: string;

  @IsOptional()
  @IsBoolean()
  enabled?: boolean;

  @IsOptional()
  @IsString()
  @Length(0, 128)
  credentialsRef?: string;

  @IsOptional()
  @IsString()
  @Length(0, 128)
  displayName?: string;

  @IsOptional()
  @IsNumber()
  @Min(5)
  @Max(600)
  queryTimeout?: number;
}

/**
 * 消息策略（LangBot 原生三段结构）。
 *
 * 每一段、每一块、每一个键都有对应的 DTO：Nest 原生校验在这里做第一道闸，
 * 归一化与默认值补齐在 BotConfigService（normalizeMessagePolicy）。
 *
 * 旧的扁平结构（enabled / requireAt / prefixes / ...）由服务端自动识别并升级，
 * 前端可以只提交三段结构。
 */

/** 名单条目 + 备注（LangBot 的 array[access-note]）。 */
export class AccessNoteDto {
  @IsString() @Length(1, 256) entry!: string;
  @IsString() @Length(0, 512) note!: string;
}

/** trigger.group-respond-rules：群聊回复条件。 */
export class GroupRespondRulesDto {
  @IsOptional() @IsBoolean() enabled?: boolean;
  @IsOptional() @IsBoolean() at?: boolean;
  @IsOptional() @IsArray() @IsString({ each: true }) prefix?: string[];
  @IsOptional() @IsArray() @IsString({ each: true }) regexp?: string[];
  @IsOptional() @IsNumber() @Min(0) @Max(1) random?: number;
}

/** trigger.access-control：允许谁使用。 */
export class AccessControlDto {
  @IsOptional() @IsIn(['blacklist', 'whitelist']) mode?: string;
  @IsOptional() @IsArray() @IsString({ each: true }) blacklist?: string[];
  @IsOptional() @IsArray() @IsString({ each: true }) whitelist?: string[];
  @IsOptional()
  @IsArray() @ValidateNested({ each: true }) @Type(() => AccessNoteDto)
  'blacklist-notes'?: AccessNoteDto[];
  @IsOptional()
  @IsArray() @ValidateNested({ each: true }) @Type(() => AccessNoteDto)
  'whitelist-notes'?: AccessNoteDto[];
}

/** trigger.ignore-rules：忽略的消息。 */
export class IgnoreRulesDto {
  @IsOptional() @IsArray() @IsString({ each: true }) prefix?: string[];
  @IsOptional() @IsArray() @IsString({ each: true }) regexp?: string[];
}

/** trigger.message-aggregation：合并连续消息。 */
export class MessageAggregationDto {
  @IsOptional() @IsBoolean() enabled?: boolean;
  @IsOptional() @IsNumber() @Min(1) @Max(10) delay?: number;
}

/** trigger.misc：带上引用内容。 */
export class TriggerMiscDto {
  @IsOptional() @IsBoolean() 'combine-quote-message'?: boolean;
}

/** trigger 段：谁能触发回复 + 怎么读取消息。 */
export class TriggerPolicyDto {
  @IsOptional()
  @ValidateNested() @Type(() => GroupRespondRulesDto)
  'group-respond-rules'?: GroupRespondRulesDto;

  @IsOptional()
  @ValidateNested() @Type(() => AccessControlDto)
  'access-control'?: AccessControlDto;

  @IsOptional()
  @ValidateNested() @Type(() => IgnoreRulesDto)
  'ignore-rules'?: IgnoreRulesDto;

  @IsOptional()
  @ValidateNested() @Type(() => MessageAggregationDto)
  'message-aggregation'?: MessageAggregationDto;

  @IsOptional()
  @ValidateNested() @Type(() => TriggerMiscDto)
  misc?: TriggerMiscDto;
}

/** safety.content-filter：敏感词过滤。 */
export class ContentFilterDto {
  @IsOptional() @IsIn(['all', 'income-msg', 'output-msg']) scope?: string;
  @IsOptional() @IsBoolean() 'check-sensitive-words'?: boolean;
}

/** safety.rate-limit：发送频率限制。 */
export class RateLimitDto {
  @IsOptional() @IsBoolean() enabled?: boolean;
  @IsOptional() @IsNumber() @Min(1) @Max(3600) 'window-length'?: number;
  @IsOptional() @IsNumber() @Min(0) @Max(100000) limitation?: number;
  @IsOptional() @IsIn(['drop', 'wait']) strategy?: string;
}

/** safety 段：安全与限流。 */
export class SafetyPolicyDto {
  @IsOptional()
  @ValidateNested() @Type(() => ContentFilterDto)
  'content-filter'?: ContentFilterDto;

  @IsOptional()
  @ValidateNested() @Type(() => RateLimitDto)
  'rate-limit'?: RateLimitDto;
}

/** output.message-conversion：长文本处理。 */
export class MessageConversionDto {
  @IsOptional() @IsNumber() @Min(0) @Max(100000) threshold?: number;
  @IsOptional() @IsIn(['none', 'image', 'html', 'forward']) strategy?: string;
  @IsOptional() @IsString() @Length(0, 20000) template?: string;
  @IsOptional() @IsString() @Length(0, 1024) 'font-path'?: string;
}

/** output.force-delay：强制延迟。 */
export class ForceDelayDto {
  @IsOptional() @IsNumber() @Min(0) @Max(600) min?: number;
  @IsOptional() @IsNumber() @Min(0) @Max(600) max?: number;
}

/** output.misc：@ 与引用、异常处理。 */
export class OutputMiscDto {
  @IsOptional() @IsIn(['show-error', 'show-hint', 'hide']) 'exception-handling'?: string;
  @IsOptional() @IsString() @Length(0, 1000) 'failure-hint'?: string;
  @IsOptional() @IsString() @Length(0, 1000) 'rate-limit-hint'?: string;
  @IsOptional() @IsString() @Length(0, 1000) 'content-filter-hint'?: string;
  @IsOptional() @IsString() @Length(0, 1000) 'content-filter-error-hint'?: string;
  @IsOptional() @IsBoolean() 'at-sender'?: boolean;
  @IsOptional() @IsBoolean() 'quote-origin'?: boolean;
}

/** output 段：怎么回复 + 错误怎么处理。 */
export class OutputPolicyDto {
  @IsOptional()
  @ValidateNested() @Type(() => MessageConversionDto)
  'message-conversion'?: MessageConversionDto;

  @IsOptional()
  @ValidateNested() @Type(() => ForceDelayDto)
  'force-delay'?: ForceDelayDto;

  @IsOptional()
  @ValidateNested() @Type(() => OutputMiscDto)
  misc?: OutputMiscDto;
}

/** 插件启用选择（LangBot 的 policy.plugins）。 */
export class PluginSelectionEntryDto {
  @IsString() @Length(1, 128) author!: string;
  @IsString() @Length(1, 128) name!: string;
}

export class PluginSelectionDto {
  @IsOptional() @IsBoolean() enable_all?: boolean;
  @IsOptional()
  @IsArray() @ValidateNested({ each: true }) @Type(() => PluginSelectionEntryDto)
  plugins?: PluginSelectionEntryDto[];
}

/**
 * 消息策略：全部字段可选，未传即沿用现有值。
 *
 * 同时接受旧的扁平结构（服务端自动识别并升级），便于存量客户端平滑迁移。
 */
export class SaveBotPolicyDto {
  @IsOptional()
  @ValidateNested() @Type(() => TriggerPolicyDto)
  trigger?: TriggerPolicyDto;

  @IsOptional()
  @ValidateNested() @Type(() => SafetyPolicyDto)
  safety?: SafetyPolicyDto;

  @IsOptional()
  @ValidateNested() @Type(() => OutputPolicyDto)
  output?: OutputPolicyDto;

  @IsOptional()
  @ValidateNested() @Type(() => PluginSelectionDto)
  plugins?: PluginSelectionDto;

  /* ── 旧扁平结构（兼容存量客户端，服务端会升级为三段） ── */

  @IsOptional() @IsBoolean() enabled?: boolean;
  @IsOptional() @IsBoolean() commandsEnabled?: boolean;
  @IsOptional() @IsBoolean() requireAt?: boolean;
  @IsOptional() @IsArray() @IsString({ each: true }) prefixes?: string[];
  @IsOptional() @IsArray() @IsString({ each: true }) allowList?: string[];
  @IsOptional() @IsArray() @IsString({ each: true }) denyList?: string[];
  @IsOptional() @IsArray() @IsString({ each: true }) ignoreWords?: string[];
  @IsOptional() @IsArray() @IsString({ each: true }) contentFilter?: string[];
  @IsOptional() @IsNumber() @Min(0) @Max(600) rateLimit?: number;
  @IsOptional() @IsNumber() @Min(0) @Max(5000) delayMs?: number;
  @IsOptional() @IsBoolean() atSender?: boolean;
  @IsOptional() @IsBoolean() quoteOriginal?: boolean;
}

/** 控制台清单变更：section + op + payload，与项目既有 /admin/role 的 op 风格一致。 */
export class BotConsoleDto {
  @IsIn(['providers', 'models', 'knowledge', 'extensions'])
  section!: string;

  @IsIn(['add', 'remove', 'update'])
  op!: string;

  @IsObject()
  payload!: Record<string, unknown>;
}

export class BotConsoleSearchDto {
  @IsString()
  @Length(1, 200)
  q!: string;

  @IsOptional()
  @IsString()
  @Length(0, 128)
  base?: string;
}

/** LLM 回落设置：未传字段沿用现有值，归一化在 normalizeConsole 完成。 */
export class BotLlmSettingsDto {
  @IsOptional() @IsBoolean() enabled?: boolean;
  @IsOptional() @IsString() @Length(0, 128) defaultModel?: string;
  @IsOptional() @IsNumber() @Min(0) @Max(20) maxHistory?: number;
  @IsOptional() @IsNumber() @Min(1) @Max(1440) historyTtlMin?: number;
  @IsOptional() @IsString() @Length(0, 4000) systemPrompt?: string;
  @IsOptional() @IsBoolean() fallbackOnHint?: boolean;
  @IsOptional() @IsBoolean() fallbackOnError?: boolean;
  @IsOptional() @IsNumber() @Min(1000) @Max(60000) timeoutMs?: number;
  @IsOptional() @IsBoolean() ragEnabled?: boolean;
  @IsOptional() @IsNumber() @Min(0) @Max(10) ragTopK?: number;
}

/** 管理端模型连通性测试 */
export class BotLlmTestDto {
  @IsOptional() @IsString() @Length(0, 128) model?: string;
  @IsOptional() @IsString() @Length(0, 500) prompt?: string;
}

/** 新建 Bot（对齐 LangBot create_bot）：名称/适配器必填，凭据可先留空后再配置。 */
export class CreateBotDto {
  @IsString() @Length(1, 128) name!: string;
  @IsOptional() @IsString() @Length(0, 500) description?: string;
  @IsOptional() @IsIn(CHANNEL_TYPES) adapter?: string;
  @IsOptional() @IsString() @Length(0, 512) clientId?: string;
  @IsOptional() @IsString() @Length(0, 1024) secret?: string;
  @IsOptional() @IsBoolean() aiCardTyping?: boolean;
  /** 清单声明的动态字段；clientId/secret 之外的字段写入 adapter_config.extra。 */
  @IsOptional() @IsObject() extra?: Record<string, unknown>;
  /** 事件路由默认指向的处理器 id；缺省为 std-achievement。 */
  @IsOptional() @IsString() @Length(1, 128) targetUuid?: string;
}

/**
 * 路由干跑：用模拟事件验证 event_bindings 命中顺序与消息策略，不真正分发。
 *
 * 对齐 LangBot dry_run_event_route：按事件类型 + 测试数据（JSON）求值，
 * 前端可传未保存的规则列表（eventBindings），不传则用已保存的规则。
 */
export class RouteDryRunDto {
  /** 事件类型（LangBot event type，如 message.received）。缺省按 message.received 处理。 */
  @IsOptional() @IsString() @Length(1, 64) eventType?: string;
  /** 测试数据（JSON 对象）：message_text / chat_type / chat_id / is_at_bot 等。 */
  @IsOptional() @IsObject() payload?: Record<string, unknown>;
  /** 未保存的路由规则列表；缺省用已保存的规则（结构由服务层归一）。 */
  @IsOptional() @IsArray() @IsObject({ each: true }) eventBindings?: Array<Record<string, unknown>>;
  /** 兼容旧入参：会话类型。 */
  @IsOptional() @IsIn(['person', 'group']) chatType?: string;
  /** 兼容旧入参：是否 @ 机器人。 */
  @IsOptional() @IsBoolean() isAtBot?: boolean;
  /** 兼容旧入参：消息文本。 */
  @IsOptional() @IsString() @Length(0, 500) text?: string;
}

/**
 * 路由过滤条件（对齐 LangBot FilterRow：field + operator + value）。
 *
 * 字段与操作符的合法组合（哪些字段能用哪些操作符、值的类型）由
 * bot-events.ts 的白名单在 service 层校验，这里只做基本类型校验。
 */
export class EventFilterDto {
  @IsString()
  @Length(1, 64)
  field!: string;

  @IsString()
  @Length(1, 32)
  operator!: string;

  /** 条件值：布尔字段（is_at_bot）用 true/false，其余用字符串。 */
  @IsOptional()
  @IsBooleanOrString()
  value?: string | boolean;
}

/** 事件路由规则 DTO（对齐 LangBot event_bindings）。 */
export class EventBindingDto {
  @IsString()
  @Length(1, 64)
  id!: string;
  @IsString()
  @Length(1, 64)
  event_pattern!: string;
  /**
   * 目标类型：processor 是本项目自有处理器；其余对齐 LangBot
   * （agent / pipeline / workflow / discard）。discard 时 target_uuid 置空。
   */
  @IsIn(['processor', 'agent', 'pipeline', 'workflow', 'discard'])
  target_type!: string;
  @IsOptional()
  @IsString()
  @Length(0, 128)
  target_uuid?: string;
  @IsOptional()
  @IsString()
  @Length(0, 128)
  target_name?: string;
  @IsArray()
  @ValidateNested({ each: true })
  @Type(() => EventFilterDto)
  filters!: EventFilterDto[];
  @IsOptional()
  @IsNumber()
  priority?: number;
  @IsBoolean()
  enabled!: boolean;
  @IsOptional()
  @IsString()
  @Length(0, 200)
  description?: string;
  @IsOptional()
  @IsNumber()
  order?: number;
  /** 路由级策略覆盖：对象=覆盖快照，null/缺失=继承机器人默认。 */
  @IsOptional()
  @IsObject()
  policy?: Record<string, unknown> | null;
}

/** 单个命令的启用状态与权限（LangBot command_settings.builtin 的元素）。 */
export class CommandPermissionDto {
  @IsOptional()
  @IsBoolean()
  enabled?: boolean;
  /** everyone = 所有人可用；admins = 仅管理员可用。 */
  @IsOptional()
  @IsIn(['everyone', 'admins'])
  permission?: string;
}

/**
 * 命令设置（对齐 LangBot Bot.command_settings）。
 *
 *  - prefixes：命令前缀列表，默认 ['/']；
 *  - builtin：内置命令逐条覆盖（启用状态 + 权限）；
 *  - plugin_permissions：插件命令权限，键为 author/plugin/command；
 *  - denied_reply：无权限时的行为：silent 不回复 / notice 回一句提示；
 *  - admins：机器人管理员（聊天用户 id），只有他们能用「仅管理员」命令；
 *  - group_bypass_respond_rules：群聊里直接发命令就回复，不用 @ 机器人；
 *  - platform_commands：注册到平台（仅 Telegram / Discord 支持同步）。
 */
export class BotCommandSettingsDto {
  @IsOptional()
  @IsBoolean()
  enabled?: boolean;
  @IsOptional()
  @IsArray()
  @IsString({ each: true })
  prefixes?: string[];
  @IsOptional()
  @IsObject()
  builtin?: Record<string, CommandPermissionDto>;
  @IsOptional()
  @IsObject()
  plugin_permissions?: Record<string, string>;
  @IsOptional()
  @IsIn(['silent', 'notice'])
  denied_reply?: string;
  @IsOptional()
  @IsArray()
  @IsString({ each: true })
  admins?: string[];
  @IsOptional()
  @IsBoolean()
  group_bypass_respond_rules?: boolean;
  /**
   * 同一个开关的本项目键名（camelCase）。
   *
   * 上游 LangBot 用 group_bypass_respond_rules，本项目内部模型用
   * groupBypassRespondRules（见 bot-config.normalize.ts 与 bot-console.types.ts）。
   * 前端提交的是接口回传的原样内容，白名单不放行会直接 400，
   * 所以两种键名都接受；归一化层按 snake → camel 的顺序取值。
   */
  @IsOptional()
  @IsBoolean()
  groupBypassRespondRules?: boolean;
  @IsOptional()
  @IsObject()
  platform_commands?: { enabled?: boolean; selected?: string[] };
}

/**
 * 微信公众号自定义菜单按钮（对齐 LangBot 的 custom_menu 按钮结构）。
 *
 * 类型与字段都按微信菜单限制收窄，具体长度/必填校验在服务层
 * （bot-wxoa-menu.ts，与 LangBot 的 menu.py 同一套规则）。
 */
export class CustomMenuButtonDto {
  @IsOptional() @IsString() @Length(0, 64) id?: string;
  @IsOptional() @IsString() @Length(0, 120) name?: string;
  @IsOptional() @IsIn(['group', 'view', 'miniprogram', 'reply', 'ai', 'event']) type?: string;
  @IsOptional() @IsString() @Length(0, 1024) url?: string;
  @IsOptional() @IsString() @Length(0, 128) appid?: string;
  @IsOptional() @IsString() @Length(0, 256) pagepath?: string;
  @IsOptional() @IsString() @Length(0, 2000) text?: string;
  @IsOptional() @IsString() @Length(0, 128) key?: string;
  @IsOptional()
  @IsArray()
  @ValidateNested({ each: true })
  @Type(() => CustomMenuButtonDto)
  sub_buttons?: CustomMenuButtonDto[];
}

/** 微信公众号自定义菜单（对齐 LangBot 的 custom_menu）。 */
export class CustomMenuDto {
  @IsOptional()
  @IsArray()
  @ValidateNested({ each: true })
  @Type(() => CustomMenuButtonDto)
  buttons?: CustomMenuButtonDto[];
}

/** 适配器配置（对齐 LangBot adapter_config；secret 走顶层单独字段）。 */
export class BotAdapterConfigDto {
  @IsOptional()
  @IsString()
  @Length(0, 512)
  clientId?: string;
  @IsOptional()
  @IsString()
  @Length(0, 64)
  type?: string;
  @IsOptional()
  @IsNumber()
  @Min(1)
  @Max(3600)
  queryTimeout?: number;
  @IsOptional()
  @IsBoolean()
  aiCardTyping?: boolean;
  /** 清单声明的动态字段，统一以字符串存放。 */
  @IsOptional()
  @IsObject()
  extra?: Record<string, string>;
  /**
   * 微信公众号自定义菜单（LangBot 存在 adapter_config.custom_menu）。
   *
   * 字段名沿用本项目 adapter_config 的 camelCase 口径（customMenu）。
   */
  @IsOptional()
  @ValidateNested()
  @Type(() => CustomMenuDto)
  customMenu?: CustomMenuDto;
  /**
   * 同一个菜单的 LangBot 原键名（custom_menu）。
   *
   * 前端按上游口径读写 custom_menu；这里两种键名都接受，
   * 免得前端提交的菜单被白名单丢掉、存不进去。
   */
  @IsOptional()
  @ValidateNested()
  @Type(() => CustomMenuDto)
  custom_menu?: CustomMenuDto;
}

/** 流水线 runner 段配置（对齐 LangBot 的 ai.runner）。 */
export class PipelineRunnerConfigDto {
  /** 群聊上下文范围：member=群成员各一份（默认），group=整群共享。 */
  @IsOptional() @IsIn(['member', 'group']) 'group-context'?: 'member' | 'group';
  /** 会话过期时间（秒）。 */
  @IsOptional() @IsNumber() @Min(0) 'expire-time'?: number;
}

/** 流水线 ai 段配置。 */
export class PipelineAiConfigDto {
  @IsOptional()
  @ValidateNested()
  @Type(() => PipelineRunnerConfigDto)
  runner?: PipelineRunnerConfigDto;
}

/** 流水线配置根（对齐 LangBot 的 pipeline config）。 */
export class PipelineConfigDto {
  @IsOptional()
  @ValidateNested()
  @Type(() => PipelineAiConfigDto)
  ai?: PipelineAiConfigDto;
  /** 编排段：各处理阶段是否启用（缺省全部启用）。 */
  @IsOptional()
  @IsArray()
  @ValidateNested({ each: true })
  @Type(() => PipelineStageConfigDto)
  stages?: PipelineStageConfigDto[];
  /** 处理器编排表：参与分发的处理器与顺序（对齐 extensions_preferences.plugins）。 */
  @IsOptional()
  @IsArray()
  @ValidateNested({ each: true })
  @Type(() => PipelineProcessorConfigDto)
  processors?: PipelineProcessorConfigDto[];
}

/** 单个阶段的开关。 */
export class PipelineStageConfigDto {
  @IsString() @Length(1, 64) id: string;
  @IsBoolean() enabled: boolean;
}

/** 编排表里的一项（一个处理器）。 */
export class PipelineProcessorConfigDto {
  @IsString() @Length(1, 64) id: string;
  @IsOptional() @IsBoolean() enabled?: boolean;
  @IsOptional() @IsNumber() order?: number;
}

/**
 * Bot v3 更新（对齐 LangBot Bot 实体的可写字段）；secret 传 ****** 表示沿用原值。
 *
 * 放在文件末尾：它引用了上面几个 DTO 类，class 提升顺序要求被引用的类先定义。
 */
export class UpdateBotDefinitionDto {
  @IsOptional() @IsString() @Length(1, 128) name?: string;
  @IsOptional() @IsString() @Length(0, 500) description?: string;
  @IsOptional() @IsBoolean() enable?: boolean;
  /** 更换适配器（含 LangBot 别名），与 adapter_config.type 同步。 */
  @IsOptional() @IsIn(CHANNEL_TYPES) adapter?: string;
  @IsOptional()
  @ValidateNested()
  @Type(() => BotAdapterConfigDto)
  adapter_config?: BotAdapterConfigDto;
  @IsOptional() @IsString() @Length(0, 1024) secret?: string;
  @IsOptional() @IsBoolean() aiCardTyping?: boolean;
  @IsOptional()
  @ValidateNested()
  @Type(() => BotCommandSettingsDto)
  command_settings?: BotCommandSettingsDto;
  @IsOptional() @IsArray() @ValidateNested({ each: true }) @Type(() => EventBindingDto) event_bindings?: EventBindingDto[];
  /** 消息策略（LangBot 原生三段结构），与 SaveBotPolicyDto 同形。 */
  @IsOptional()
  @ValidateNested() @Type(() => SaveBotPolicyDto)
  message_policy?: SaveBotPolicyDto;
  /** 敏感词表（本项目扩展；LangBot 用全局词库文件）。 */
  @IsOptional() @IsArray() @IsString({ each: true }) sensitive_words?: string[];
  /** 流水线配置（LangBot 的 pipeline config；当前落地会话作用域）。 */
  @IsOptional()
  @ValidateNested()
  @Type(() => PipelineConfigDto)
  pipeline_config?: PipelineConfigDto;
}


/**
 * 公众号菜单导入（对齐 LangBot 的 menu.import_console）。
 *
 * 不传 selfmenu 表示「从平台拉取」；传了表示用户把微信的菜单响应粘贴了进来。
 */
export class MenuImportDto {
  /** 微信「自定义菜单」接口的原始响应。 */
  @IsOptional()
  @IsObject()
  selfmenu?: Record<string, unknown>;
}

/** 创建会话推送 webhook（对齐 LangBot 的 CreateHook）。 */
export class PushWebhookCreateDto {
  @IsString()
  @Length(1, 255)
  name!: string;
  /** 投递目标：个人或群组。 */
  @IsIn(['person', 'group'])
  target_type!: 'person' | 'group';
  /** 目标 id（个人 id / 群 id）。 */
  @IsString()
  @Length(1, 255)
  target_id!: string;
  /** 关联会话（可选）。 */
  @IsOptional()
  @IsString()
  @Length(0, 512)
  session_id?: string;
  /** 关键词过滤：命中其一才投递。 */
  @IsOptional()
  @IsArray()
  @IsString({ each: true })
  keywords?: string[];
  @IsOptional()
  @IsBoolean()
  enabled?: boolean;
  /** 是否生成签名密钥（生成后请求体要带 timestamp + sign）。 */
  @IsOptional()
  @IsBoolean()
  secret_enabled?: boolean;
}

/** 修改会话推送 webhook（对齐 LangBot 的 EditHook）。 */
export class PushWebhookEditDto {
  @IsOptional() @IsString() @Length(1, 255) name?: string;
  @IsOptional() @IsIn(['person', 'group']) target_type?: 'person' | 'group';
  @IsOptional() @IsString() @Length(1, 255) target_id?: string;
  @IsOptional() @IsString() @Length(0, 512) session_id?: string;
  @IsOptional() @IsArray() @IsString({ each: true }) keywords?: string[];
  @IsOptional() @IsBoolean() enabled?: boolean;
  @IsOptional() @IsBoolean() secret_enabled?: boolean;
}

/** 轮换推送 webhook 的 token（对齐 LangBot 的 RotateHook）。 */
export class PushWebhookRotateDto {
  /** 是否同时重置签名密钥。 */
  @IsOptional()
  @IsBoolean()
  reset_secret?: boolean;
}

/** 测试推送 webhook（对齐 LangBot TestHook：可选自定义文案，默认固定测试文案）。 */
export class PushWebhookTestDto {
  @IsOptional()
  @IsString()
  @Length(0, 500)
  text?: string;
}

/**
 * 机器人日志查询（对齐 LangBot 的 GetBotLogsRequest）。
 *
 * 平台事件调试弹窗按这两个参数轮询拉取：from_index=-1 表示取到最新，
 * max_count 限制单次条数。
 */
export class BotLogsQueryDto {
  /** 起始序号；-1 表示取到最新一条。 */
  @IsOptional()
  @Type(() => Number)
  @IsNumber()
  @Min(-1)
  from_index?: number;
  /** 最多返回条数（0 表示只要总数）。 */
  @IsOptional()
  @Type(() => Number)
  @IsNumber()
  @Min(0)
  @Max(1000)
  max_count?: number;
}

/**
 * 会话消息查询（对齐 LangBot GET /monitoring/messages）。
 *
 * session id 走 query 而不是路径段：钉钉 conversationId 是 base64 风格、可能含 '/'，
 * 放进路径段容易被中间层解码成两段而 404。
 *
 * limit / offset 保持字符串：与旧的路径参数版共用同一套裁剪逻辑
 * （非法值回落默认 50 / 0，单页上限 200），两个入口行为一致。
 */
export class SessionMessagesQueryDto {
  /** 会话 id（上游用的键名）。 */
  @IsOptional()
  @IsString()
  @Length(1, 512)
  sessionId?: string;
  /** session_id 的下划线别名（两种键名都接受）。 */
  @IsOptional()
  @IsString()
  @Length(1, 512)
  session_id?: string;
  /** 单页条数；非法值回落默认 50。 */
  @IsOptional()
  @IsString()
  @MaxLength(16)
  limit?: string;
  /** 偏移量；非法值回落 0。 */
  @IsOptional()
  @IsString()
  @MaxLength(16)
  offset?: string;
  /** 机器人 id，用于按实例过滤。 */
  @IsOptional()
  @IsString()
  @Length(1, 128)
  botId?: string;
}

/** 重置会话上下文（对齐 LangBot 的 POST /monitoring/sessions/reset-context）。 */
export class ResetSessionContextDto {
  /** 机器人 id；与路径里的 session_id 一起定位会话（两者必填）。 */
  @IsString()
  @Length(1, 128)
  bot_id!: string;
  /**
   * 会话 id（上游 LangBot POST /monitoring/sessions/reset-context 走 body 里的 session_id）。
   *
   * 放在 body 里就不参与路由分段：钉钉 conversationId 是 base64 风格、可能含 '/'，
   * 放进路径段容易被中间层解码成两段而 404。路径参数版不需要这个字段。
   */
  @IsOptional()
  @IsString()
  @Length(1, 512)
  session_id?: string;
  /** session_id 的 camelCase 别名（两种键名都接受）。 */
  @IsOptional()
  @IsString()
  @Length(1, 512)
  sessionId?: string;
}
