/**
 * Bot 配置归一化（对齐 LangBot service/bot.py 的 normalize_* 系列）。
 *
 * 为什么要有这一层：LangBot 对 command_settings / event_bindings 都做「白名单 +
 * 边界」归一——未知键丢弃、非法值回落默认、顺序重排。本项目这些配置直接来自
 * 前端提交与配置文件编辑，不归一的话，界面上少一个字段就可能让运行期读到脏值。
 *
 * 归一原则：
 *  - 未知字段丢弃，不透传；
 *  - 非法值回落默认，不抛错（配置面板不该因为一个手滑的输入整页保存失败）；
 *  - 结构缺失时用默认值补齐，前端拿到的永远是完整结构。
 */
import {
  eventPatternCovers, filterFieldOperators, isKnownFilterField, isOperatorAllowed,
} from './bot-events.js';
import { normalizePolicyPatch } from './bot-message-policy.js';
import {
  DEFAULT_COMMAND_SETTINGS,
  type BotCommandSettings,
  type CommandPermission,
  type EventBinding,
} from './bot-console.types.js';

/** LangBot 命令权限取值。 */
export type { CommandPermission };

/** 已知路由目标类型（LangBot 的 pipeline/agent/workflow/discard + 本项目 processor）。 */
export const ROUTE_TARGET_TYPES = ['processor', 'agent', 'pipeline', 'workflow', 'discard'] as const;

function isPlainObject(v: unknown): v is Record<string, unknown> {
  return !!v && typeof v === 'object' && !Array.isArray(v);
}

/** 去空白、去空串、去重（LangBot 的 str_list 语义）。 */
function strList(v: unknown, maxItems = 200, maxLen = 128): string[] {
  if (!Array.isArray(v)) return [];
  const out: string[] = [];
  for (const item of v) {
    if (typeof item !== 'string') continue;
    const s = item.trim().slice(0, maxLen);
    if (!s || out.includes(s)) continue;
    out.push(s);
    if (out.length >= maxItems) break;
  }
  return out;
}

function boolOf(v: unknown, fallback: boolean): boolean {
  return typeof v === 'boolean' ? v : fallback;
}

function permissionOf(v: unknown): CommandPermission | undefined {
  return v === 'everyone' || v === 'admins' ? v : undefined;
}

/**
 * 归一化命令设置。
 *
 * @param raw 前端提交或配置文件里的原始值
 * @param base 已保存的旧值（缺省时用默认），用于「不传就保留」的语义
 */
export function normalizeCommandSettings(
  raw: unknown,
  base: Partial<BotCommandSettings> = {},
): BotCommandSettings {
  const src = isPlainObject(raw) ? raw : {};
  const prev = isPlainObject(base) ? base : {};
  const out: BotCommandSettings = {
    enabled: boolOf(src.enabled, boolOf(prev.enabled, DEFAULT_COMMAND_SETTINGS.enabled)),
    prefixes: ['/'],
    groupBypassRespondRules: boolOf(
      src.group_bypass_respond_rules ?? src.groupBypassRespondRules,
      boolOf(prev.groupBypassRespondRules, DEFAULT_COMMAND_SETTINGS.groupBypassRespondRules!),
    ),
    builtin: {},
  };

  // 前缀：命令前缀不能含空白字符（LangBot 规则），空则回落默认。
  const prefixes = strList(src.prefixes ?? prev.prefixes, 20, 16)
    .filter((p) => !/\s/.test(p));
  out.prefixes = prefixes.length ? prefixes : [...DEFAULT_COMMAND_SETTINGS.prefixes];

  // 内置命令逐条覆盖：只保留结构合法的项。
  const builtin = isPlainObject(src.builtin) ? src.builtin : (prev.builtin || {});
  for (const [name, rawItem] of Object.entries(builtin)) {
    if (!isPlainObject(rawItem)) continue;
    const item: { enabled?: boolean; permission?: CommandPermission } = {};
    if (typeof rawItem.enabled === 'boolean') item.enabled = rawItem.enabled;
    const p = permissionOf(rawItem.permission);
    if (p) item.permission = p;
    if (Object.keys(item).length) out.builtin![name] = item;
  }

  // 插件命令权限：键必须是 author/plugin/command 三段，值是权限枚举。
  const pluginPerms = isPlainObject(src.plugin_permissions)
    ? src.plugin_permissions
    : (prev.plugin_permissions || {});
  const perms: Record<string, CommandPermission> = {};
  for (const [key, value] of Object.entries(pluginPerms)) {
    if (!/^[^/]+\/[^/]+\/[^/]+$/.test(key)) continue;
    const p = permissionOf(value);
    if (p) perms[key] = p;
  }
  if (Object.keys(perms).length) out.plugin_permissions = perms;

  // 无权限时的行为。
  const denied = src.denied_reply ?? prev.denied_reply;
  if (denied === 'silent' || denied === 'notice') {
    out.denied_reply = denied;
  }

  // 机器人管理员（聊天用户 id）：只有他们能用「仅管理员」命令。
  const admins = strList(src.admins ?? prev.admins, 100, 128);
  if (admins.length) out.admins = admins;

  // 注册到平台（仅 Telegram / Discord 支持同步）。
  const pc = isPlainObject(src.platform_commands) ? src.platform_commands : undefined;
  if (pc) {
    out.platform_commands = {
      enabled: boolOf(pc.enabled, false),
      selected: strList(pc.selected, 100, 64),
    };
  }

  return out;
}

/**
 * 归一化路由过滤条件：
 *  - 未知字段丢弃；
 *  - 该字段不支持的操作符回落到第一个支持的操作符；
 *  - 值按字段类型归一（布尔 / 枚举 / 文本 / 枚举多选）。
 */
export function normalizeEventFilters(raw: unknown): EventBinding['filters'] {
  if (!Array.isArray(raw)) return [];
  const out: EventBinding['filters'] = [];
  for (const item of raw) {
    if (!isPlainObject(item)) continue;
    const field = String(item.field || '').trim();
    if (!isKnownFilterField(field)) continue;
    const allowed = filterFieldOperators(field);
    const operator = isOperatorAllowed(field, String(item.operator || ''))
      ? String(item.operator)
      : allowed[0];
    let value: string | boolean = '';
    if (field === 'is_at_bot') {
      value = typeof item.value === 'boolean' ? item.value : item.value === 'true';
    } else if (field === 'chat_type') {
      value = item.value === 'group' ? 'group' : 'person';
    } else if (field === 'message_element_types') {
      value = strList(Array.isArray(item.value) ? item.value : String(item.value || '').split(','), 20, 32)
        .join(',');
    } else {
      value = String(item.value ?? '').slice(0, 2000);
    }
    out.push({ field, operator, value });
  }
  return out;
}

/**
 * 归一化事件路由规则列表：
 *  - 按 order 升序排序后重排 order（前端拖拽排序的落点）；
 *  - target_type 限定在白名单内，discard 时清空目标；
 *  - filters 走 normalizeEventFilters。
 */
export function normalizeEventBindings(raw: unknown): EventBinding[] {
  if (!Array.isArray(raw)) return [];
  const list = raw
    .filter(isPlainObject)
    .map((r, idx) => {
      const targetType = ROUTE_TARGET_TYPES.includes(r.target_type as never)
        ? String(r.target_type)
        : 'processor';
      const targetUuid = targetType === 'discard' ? '' : String(r.target_uuid || '');
      return {
        id: String(r.id || `route-${idx + 1}`).slice(0, 64),
        event_pattern: String(r.event_pattern || 'message.received').slice(0, 64),
        target_type: targetType as EventBinding['target_type'],
        target_uuid: targetUuid,
        target_name: String(r.target_name || '').slice(0, 128),
        filters: normalizeEventFilters(r.filters),
        priority: Number.isFinite(Number(r.priority)) ? Number(r.priority) : 0,
        enabled: boolOf(r.enabled, true),
        description: String(r.description || '').slice(0, 200),
        order: Number.isFinite(Number(r.order)) ? Number(r.order) : idx,
        // 路由级策略覆盖：只保留「显式设置过的键」的补丁。
        // 不能用 normalizeMessagePolicy 补齐成完整快照——那样每条覆盖都会把
        // 中性默认值一起存下来，运行期 mergePolicy 时会盖掉机器人默认策略
        // 里用户没碰过的项（LangBot 的路由覆盖本身就是部分覆盖）。
        policy: isPlainObject(r.policy) ? normalizePolicyPatch(r.policy) : null,
      } satisfies EventBinding;
    })
    .sort((a, b) => a.order - b.order);
  return list.map((r, idx) => ({ ...r, order: idx }));
}

/**
 * 路由覆盖冲突检测（对齐 LangBot 的「部分路由存在覆盖冲突」提示）。
 *
 * LangBot 的判定：两条启用的规则里，先按 (priority 大, order 小) 定出胜者，
 * 胜者的事件模式覆盖落败者，且满足下列之一时，落败者永远轮不到：
 *  - 胜者没有任何条件（无条件规则吃掉同事件的一切）；
 *  - 两者的条件完全相同（重复规则）。
 */
export function findRouteConflicts(bindings: EventBinding[]): Array<{ shadowed: number; covers: number }> {
  const enabled = (Array.isArray(bindings) ? bindings : [])
    .map((binding, index) => ({ binding, index }))
    .filter(({ binding }) => binding.enabled !== false);
  const out: Array<{ shadowed: number; covers: number }> = [];
  for (let left = 0; left < enabled.length; left += 1) {
    for (let right = left + 1; right < enabled.length; right += 1) {
      const a = enabled[left];
      const b = enabled[right];
      const [winner, shadowed] = routePrecedes(a.binding, a.index, b.binding, b.index)
        ? [a, b]
        : [b, a];
      if (!eventPatternCovers(winner.binding.event_pattern, shadowed.binding.event_pattern)) continue;
      const winnerFilters = winner.binding.filters || [];
      if (!winnerFilters.length || filtersEqual(winner.binding, shadowed.binding)) {
        out.push({ shadowed: shadowed.index, covers: winner.index });
      }
    }
  }
  return out;
}

/** 谁先生效：优先级高的先，同优先级看 order 小的先。 */
function routePrecedes(
  a: EventBinding,
  aIndex: number,
  b: EventBinding,
  bIndex: number,
): boolean {
  const aPriority = Number.isFinite(a.priority) ? a.priority : 0;
  const bPriority = Number.isFinite(b.priority) ? b.priority : 0;
  return aPriority === bPriority ? aIndex < bIndex : aPriority > bPriority;
}

/** 两条规则的条件是否完全相同。 */
function filtersEqual(a: EventBinding, b: EventBinding): boolean {
  return JSON.stringify(a.filters || []) === JSON.stringify(b.filters || []);
}
