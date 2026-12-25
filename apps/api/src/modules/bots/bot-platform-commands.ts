/**
 * 平台命令注册（对齐 LangBot 的 pkg/platform/command_registration.py）。
 *
 * LangBot 的能力定义写在适配器类里（command_registration_capability），
 * 不在 manifest.yaml，所以本项目在产品层硬编码一份：
 *   - telegram-omni → TELEGRAM_COMMANDS（100 条 / [a-z0-9_]{1,32} / 描述 256）
 *   - discord-omni  → DISCORD_COMMANDS（100 条 / 允许 Unicode 字符 / 描述 100 / 必须小写）
 * legacy 版本（Telegram/Discord legacy）在上游就没有这个能力，这里同样不给。
 *
 * 差别：本项目没有 telegram / discord 的适配器运行时，无法真的把命令写进平台，
 * 因此同步动作会如实返回「缺少运行时」，同时把命令计划（哪些能注册、哪些被拒）
 * 完整算出来给界面用。
 */
import { BUILTIN_COMMANDS, type BotCommandSettings } from './bot-console.types.js';
import { builtinState } from './bot-policy.js';

/** 平台的命令注册能力（对齐 LangBot 的 CommandRegistrationCapability）。 */
export interface PlatformCommandCapability {
  /** 平台最多允许注册的命令条数。 */
  max_commands: number;
  /** 命令名的正则（字符串形式，便于原样展示给用户）。 */
  name_pattern: string;
  /** 描述的最大长度（字符数）。 */
  description_max_length: number;
  /** 是否支持多语言描述。 */
  multilingual: boolean;
  /** 是否支持作用域（scope）。 */
  scopes: boolean;
  /** 命令名是否必须全小写。 */
  lowercase: boolean;
}

/** Telegram 的能力（LangBot 的 TELEGRAM_COMMANDS）。 */
export const TELEGRAM_COMMAND_CAPABILITY: PlatformCommandCapability = {
  max_commands: 100,
  name_pattern: '[a-z0-9_]{1,32}',
  description_max_length: 256,
  multilingual: true,
  scopes: true,
  lowercase: false,
};

/** Discord 的能力（LangBot 的 DISCORD_COMMANDS）。 */
export const DISCORD_COMMAND_CAPABILITY: PlatformCommandCapability = {
  max_commands: 100,
  // 允许 Unicode 字母、数字与部分文字系统；JS 用 u 标志的正则表达同一套规则。
  name_pattern: '[-_\\u02BC\\p{L}\\p{N}\\p{sc=Deva}\\p{sc=Thai}]{1,32}',
  description_max_length: 100,
  multilingual: true,
  scopes: true,
  lowercase: true,
};

/**
 * 各 LangBot 适配器的命令注册能力。
 *
 * 键是本项目的渠道 type（与 LangBot 的 manifest.name 一致）。
 */
const PLATFORM_COMMAND_CAPABILITIES: Record<string, PlatformCommandCapability> = {
  'telegram-omni': TELEGRAM_COMMAND_CAPABILITY,
  'discord-omni': DISCORD_COMMAND_CAPABILITY,
};

/** 取某渠道的命令注册能力；不支持的渠道返回 null。 */
export function platformCommandCapability(adapter?: string): PlatformCommandCapability | null {
  const key = String(adapter || '').trim();
  if (!key) return null;
  return PLATFORM_COMMAND_CAPABILITIES[key] || null;
}

/** 命令被拒的原因（对齐 LangBot 的 rejected reason）。 */
export type PlatformCommandRejectReason =
  | 'invalid_name'
  | 'invalid_description'
  | 'invalid_localized_description'
  | 'command_limit'
  | 'unavailable';

/** 计划里的一条命令。 */
export interface PlatformCommandPlanItem {
  name: string;
  description: string;
  /** 各语言的描述（LangBot 的 descriptions）。 */
  descriptions: Record<string, string>;
}

/** 可用命令里的一条（附拒绝原因，界面据此标红）。 */
export interface PlatformCommandAvailableItem {
  name: string;
  description: string;
  reason: PlatformCommandRejectReason | null;
}

/** 被拒的命令。 */
export interface PlatformCommandRejectedItem {
  name: string;
  reason: PlatformCommandRejectReason;
}

/** 命令计划（对齐 LangBot 的 build_command_plan 返回值）。 */
export interface PlatformCommandPlan {
  capability: PlatformCommandCapability | null;
  /** 能注册的命令（总开关关闭时为空数组）。 */
  commands: PlatformCommandPlanItem[];
  /** 全部可用命令及其拒绝原因。 */
  available: PlatformCommandAvailableItem[];
  /** 选中的命令里被拒的那些。 */
  rejected: PlatformCommandRejectedItem[];
}

/** 命令名是否匹配平台的名称规则。 */
export function commandNameMatches(name: string, pattern: string): boolean {
  try {
    const re = new RegExp(`^(?:${pattern})$`, 'u');
    return re.test(name);
  } catch {
    return false;
  }
}

/**
 * 构建命令计划（对齐 LangBot 的 build_command_plan）。
 *
 * 只算内置命令：本项目的插件市场里插件＝已注册的处理器，不提供命令，
 * 所以插件提供的命令不在这里出现。
 * 判定口径与上游一致：
 *  - 启用的命令及其别名占位（reserved），插件同名命令不能覆盖；
 *  - 权限为「所有人」的才进入可用命令；
 *  - 名字不合规 / 描述为空或过长 / 多语言描述过长 / 超出条数上限 → 对应拒绝原因；
 *  - 选中的命令不在可用列表里 → unavailable。
 */
export function buildCommandPlan(
  settings: BotCommandSettings,
  capability: PlatformCommandCapability | null,
  language = 'zh_Hans',
): PlatformCommandPlan {
  const selected = new Set(settings?.platform_commands?.selected || []);
  const effective = new Map<string, Record<string, string>>();
  const reserved = new Set<string>();

  for (const command of BUILTIN_COMMANDS) {
    const state = builtinState(settings, command);
    if (state.enabled) {
      reserved.add(command.name);
      for (const alias of command.aliases || []) reserved.add(alias);
    }
    if (state.permission === 'everyone') {
      // LangBot 的内置命令描述是多语言字典；本项目只有中文描述，中英都填同一份。
      effective.set(command.name, { zh_Hans: command.description, en_US: command.description });
    }
  }

  const commands: PlatformCommandPlanItem[] = [];
  const rejected: PlatformCommandRejectedItem[] = [];
  const available: PlatformCommandAvailableItem[] = [];

  for (const [name, localized] of effective) {
    const description = localized[language] || localized.en_US || Object.values(localized)[0] || '';
    let reason: PlatformCommandRejectReason | null = null;
    if (
      !capability
      || !commandNameMatches(name, capability.name_pattern)
      || (capability.lowercase && name.toLowerCase() !== name)
    ) {
      reason = 'invalid_name';
    } else if (!description || description.length > capability.description_max_length) {
      reason = 'invalid_description';
    } else if (Object.values(localized).some((t) => t.length > capability.description_max_length)) {
      reason = 'invalid_localized_description';
    } else if (selected.has(name) && commands.length >= capability.max_commands) {
      reason = 'command_limit';
    }
    available.push({ name, description, reason });
    if (reason && selected.has(name)) rejected.push({ name, reason });
    else if (selected.has(name) && !reason) {
      commands.push({ name, description, descriptions: localized });
    }
  }

  for (const name of [...selected].filter((n) => !effective.has(n)).sort()) {
    rejected.push({ name, reason: 'unavailable' });
  }

  // 总开关或平台注册开关关闭时，不产生任何待注册命令（与 LangBot 一致）。
  if (settings?.enabled === false || settings?.platform_commands?.enabled !== true) {
    commands.length = 0;
  }

  return { capability, commands, available, rejected };
}

/** 同步状态（对齐 LangBot 的 PlatformCommandSync）。 */
export interface PlatformCommandSyncState {
  /** 上次同步成功的时间（ISO 字符串）；没同步过为 undefined。 */
  synced_at?: string;
  /** 上次同步的错误原因。 */
  error?: string;
  /** 上次同步时被拒的命令。 */
  rejected?: PlatformCommandRejectedItem[];
}

/**
 * 进程内的同步状态表。
 *
 * 与诊断日志同性质：重启后清空。它记的是「上次同步尝试的结果」，
 * 不是审计日志，机器人心智里的权威状态仍是 command_settings。
 */
const syncStates = new Map<string, PlatformCommandSyncState>();

/** 读某个机器人的同步状态。 */
export function platformCommandSyncState(botId: string): PlatformCommandSyncState {
  return { ...(syncStates.get(botId) || {}) };
}

/** 写某个机器人的同步状态。 */
export function setPlatformCommandSyncState(botId: string, state: PlatformCommandSyncState): void {
  syncStates.set(botId, { ...state });
}
