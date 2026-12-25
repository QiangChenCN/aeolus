/**
 * 事件路由匹配（对齐 LangBot 的 RuntimeBot 事件绑定命中逻辑）。
 *
 * 抽出来的原因：分发中间件要靠它决定「这条消息交给哪个 bot 处理」，
 * 而消息策略要靠它决定「按哪个 bot 的策略准入这条消息」。
 * 两处必须同口径，否则会出现「策略按 A bot 的规则拦了，实际却分发给了 B bot」。
 *
 * 判定顺序与 LangBot（pkg/platform/botmgr.py::_evaluate_eba_event_bindings）一致：
 *   规则停用 → 事件模式不匹配 → 未知过滤字段（仅干跑严格模式）→ 条件不匹配；
 *   多条命中时按 (priority 大, order 小) 择优，落选的记 lower_priority。
 */
import { type EventBinding } from './bot-console.types.js';
import {
  describeUnknownFilterFields, eventPatternCovers, eventNamespaceOf,
  eventPatternMatches, unknownFilterFields,
} from './bot-events.js';

export { eventPatternCovers, eventNamespaceOf, eventPatternMatches };

/** 消息链元素（对齐 LangBot 的 MessageChain 元素字典）。 */
export interface MessageChainComponent {
  type?: string;
  text?: string;
  target?: string | number;
  [key: string]: unknown;
}

/** 路由求值用的事件上下文（对应 LangBot 事件数据 + 虚拟字段）。 */
export interface RouteEventContext {
  /** 事件类型（LangBot event type）；缺省按 message.received 处理。 */
  eventType?: string;
  /** 会话类型：私聊 / 群聊。 */
  chatType: 'person' | 'group';
  /** 是否 @ 了机器人。 */
  isAtBot: boolean;
  /** 消息文本（message_text 过滤字段）。 */
  text?: string;
  /** 会话 ID（chat_id 过滤字段）。 */
  chatId?: string;
  /** 消息元素类型（message_element_types 过滤字段）。 */
  elementTypes?: string[];
  /**
   * 平台事件的原始消息链。有值时 message_text / message_element_types / is_at_bot
   * 从这里推导（对齐 LangBot `_augment_event_data`）；没有时回退到归一化字段。
   */
  messageChain?: MessageChainComponent[];
  /** 机器人账号 id，用于从 At 元素推导 is_at_bot。 */
  botAccountId?: string;
  /**
   * 与 LangBot 事件模型的 `group` 字段对应。显式给出（含 null）时 chat_type
   * 由它推导：group=null → person，否则 group。
   */
  group?: unknown;
  /** 原始事件数据；给出的字段会被合并进过滤上下文（不伪造 message_chain）。 */
  rawEventData?: Record<string, unknown>;
}

/** 一条路由规则的命中结果。 */
export interface RouteMatch {
  /** 命中的规则。 */
  binding: EventBinding;
  /** 命中的目标处理器 id（target_uuid）。 */
  targetUuid: string;
}

/** 单条规则的求值结果（对应 LangBot 的一条 diagnostic step）。 */
export interface BindingEvaluation {
  binding: EventBinding;
  matched: boolean;
  /** LangBot 的 failure code：binding_disabled / event_pattern_mismatch / filters_mismatch ... */
  failureCode?: string;
  reason: string;
  /** 未知过滤字段（严格模式才有）。 */
  unknownFields?: string[];
}

/** 取嵌套字段（点分路径，对齐 LangBot `_get_nested_value`）。 */
function nestedValue(data: Record<string, unknown>, path: string): unknown {
  let cur: unknown = data;
  for (const key of path.split('.')) {
    if (!cur || typeof cur !== 'object' || Array.isArray(cur)) return undefined;
    cur = (cur as Record<string, unknown>)[key];
  }
  return cur;
}

/**
 * 单条过滤条件求值（对齐 LangBot `_match_event_filter`）。
 *
 * 操作符：eq / neq / contains / not_contains / starts_with / regex。
 * `contains` 对列表是单值成员判断（expected in actual），不拆分 expected。
 */
export function matchEventFilter(
  eventData: Record<string, unknown>,
  filter: EventBinding['filters'][number] & { path?: string },
): boolean {
  // 兼容两种字段名（对齐 LangBot botmgr.py:273 的 field or path）。
  const field = String(filter?.field || filter?.path || '').trim();
  if (!field) return true;
  const operator = String(filter?.operator || 'eq');
  const expected = filter?.value;
  const actual = nestedValue(eventData, field);

  switch (operator) {
    case 'eq':
      return actual === expected;
    case 'neq':
      return actual !== expected;
    case 'contains':
      if (Array.isArray(actual)) {
        return actual.includes(expected);
      }
      return String(actual ?? '').includes(String(expected ?? ''));
    case 'not_contains':
      if (Array.isArray(actual)) {
        return !actual.includes(expected);
      }
      return !String(actual ?? '').includes(String(expected ?? ''));
    case 'starts_with':
      return String(actual ?? '').startsWith(String(expected ?? ''));
    case 'regex':
      try {
        return new RegExp(String(expected ?? '')).test(String(actual ?? ''));
      } catch {
        return false;
      }
    default:
      return false;
  }
}

/**
 * 构造路由过滤能看到的事件数据（对齐 LangBot `_augment_event_data`）。
 *
 * 虚拟字段的推导口径与 LangBot 一致：
 *  - message_text / message_element_types / is_at_bot 从 message_chain 推导；
 *  - chat_type 由 group 是否存在推导（有 group 且非 null → group，否则 person）。
 *
 * 本项目的运行时消息（IncomingMessage）没有 message_chain，因此当上下文未提供
 * 原始消息链时，回退到网关归一化后的真实字段（text / elementTypes / isAtBot），
 * 不伪造 message_chain。
 */
export function buildEventData(ctx: RouteEventContext): Record<string, unknown> {
  const data: Record<string, unknown> = { ...(ctx.rawEventData || {}) };
  if (ctx.chatId) data.chat_id = ctx.chatId;

  const chain = ctx.messageChain;
  if (Array.isArray(chain)) {
    data.message_chain = chain;
    data.message_text = chain
      .filter((c) => c && typeof c === 'object' && c.type === 'Plain')
      .map((c) => String(c.text ?? ''))
      .join('');
    data.message_element_types = chain
      .filter((c) => c && typeof c === 'object')
      .map((c) => String(c.type ?? ''));
    if (ctx.botAccountId) {
      data.is_at_bot = chain.some(
        (c) => c && typeof c === 'object' && c.type === 'At'
          && String(c.target ?? '') === String(ctx.botAccountId),
      );
    }
  } else {
    // 回退：使用渠道归一化后的真实字段（运行时 IncomingMessage 无 message_chain）。
    if (ctx.text !== undefined) data.message_text = ctx.text;
    if (ctx.elementTypes?.length) data.message_element_types = [...ctx.elementTypes];
    data.is_at_bot = !!ctx.isAtBot;
  }

  // chat_type：显式给出 group 时按 LangBot 口径推导，否则用归一化会话类型。
  if (ctx.group !== undefined) {
    data.chat_type = ctx.group === null ? 'person' : 'group';
  } else {
    data.chat_type = ctx.chatType;
  }
  return data;
}

/**
 * 求值一条路由规则（对齐 LangBot `_evaluate_eba_event_bindings` 的单条分支）。
 *
 * strictFields=true 时，条件里出现该事件没有的字段会直接判失败
 * （LangBot 的 route preview 口径）；运行期用 false，按缺值正常比较。
 */
export function evaluateBinding(
  binding: EventBinding,
  ctx: RouteEventContext,
  options?: { strictFields?: boolean },
): BindingEvaluation {
  const eventType = ctx.eventType || 'message.received';
  const targetType = String(binding.target_type || '');

  // 事件处理器绑定由独立的分发路径处理，路由求值直接跳过（对齐 botmgr.py:427-428）。
  if (targetType === 'event_processor') {
    return {
      binding, matched: false, failureCode: 'event_processor_skipped',
      reason: '事件处理器绑定不参与路由求值',
    };
  }
  if (binding.enabled === false) {
    return { binding, matched: false, failureCode: 'binding_disabled', reason: '此路由已禁用' };
  }
  if (!eventPatternMatches(eventType, binding.event_pattern)) {
    return { binding, matched: false, failureCode: 'event_pattern_mismatch', reason: '事件与此路由不匹配' };
  }
  // pipeline 目标只支持 message.received（对齐 botmgr.py:457-461）。
  if (targetType === 'pipeline' && eventType !== 'message.received') {
    return {
      binding, matched: false, failureCode: 'processor_incompatible',
      reason: 'Pipeline targets only support message.received',
    };
  }

  const unknown = options?.strictFields ? unknownFilterFields(binding, eventType) : [];
  if (unknown.length) {
    return {
      binding,
      matched: false,
      failureCode: 'unknown_filter_field',
      reason: describeUnknownFilterFields(unknown, eventType),
      unknownFields: unknown,
    };
  }

  const data = buildEventData(ctx);
  const failed = (binding.filters || []).find((f) => !matchEventFilter(data, f));
  if (failed) {
    return {
      binding,
      matched: false,
      failureCode: 'filters_mismatch',
      reason: `示例数据不满足路由条件（${failed.field}）`,
    };
  }

  return { binding, matched: true, reason: '事件模式与条件全部命中' };
}

/**
 * 在一组路由规则里找命中的规则。
 *
 * 与 LangBot 一致：先按事件模式与条件筛出全部命中项，
 * 再按 (priority 大, order 小) 择优，而不是简单地取第一条。
 */
export function matchBinding(
  bindings: EventBinding[] | undefined,
  ctx: RouteEventContext,
): RouteMatch | null {
  const list = (Array.isArray(bindings) ? bindings : []).filter((b) => b.enabled !== false);
  const hit = list
    .map((b) => evaluateBinding(b, ctx))
    .filter((e) => e.matched)
    .sort((a, b) => {
      const pa = Number.isFinite(a.binding.priority) ? a.binding.priority : 0;
      const pb = Number.isFinite(b.binding.priority) ? b.binding.priority : 0;
      if (pa !== pb) return pb - pa;
      return (a.binding.order ?? 0) - (b.binding.order ?? 0);
    })[0];
  return hit ? { binding: hit.binding, targetUuid: hit.binding.target_uuid } : null;
}

/** 去掉消息开头的 @提及（LangBot 里 At 是独立的消息链元素，不计入消息文本）。 */
function stripMention(text: string): string {
  const trimmed = text.trimStart();
  if (!trimmed.startsWith('@')) return trimmed;
  return trimmed.replace(/^@\S+\s*/, '').trim();
}

/**
 * 由渠道的消息类型推断消息元素类型（LangBot 的 message_element_types）。
 *
 * LangBot 从平台 SDK 的消息链里取元素类型；本项目的网关只给一个 msgtype，
 * 这里按等价关系映射到 LangBot 的元素名，其余类型（纯文本等）不产生元素。
 */
function elementTypesOf(msgType?: string, isAtBot?: boolean): string[] {
  const out: string[] = [];
  const map: Record<string, string> = {
    image: 'Image', file: 'File', audio: 'Voice', voice: 'Voice', face: 'Face', emoji: 'Face',
  };
  const hit = msgType ? map[String(msgType).toLowerCase()] : undefined;
  if (hit) out.push(hit);
  if (isAtBot) out.push('At');
  return out;
}

/**
 * 从消息推断路由上下文（分发与策略两处共用同一口径）。
 *
 * 事件类型固定为 message.received：本项目的消息管线只处理用户消息，
 * 其余事件类型目前只在「检查路由」里做静态诊断。
 *
 * is_at_bot 的推导优先级（对齐 LangBot `_augment_event_data`）：
 *  1. 显式 isAtBot（调用方已从平台事件里识别到 @）；
 *  2. messageChain + botAccountId → At 元素 target 匹配；
 *  3. 回退：文本首字母 @（运行时 IncomingMessage 没有 message_chain，
 *     这是唯一可用的真实信号；不伪造消息链）。
 */
export function chatContextOf(
  rawText: string,
  conversationType?: string,
  extra?: {
    chatId?: string; elementTypes?: string[]; eventType?: string; msgType?: string;
    isAtBot?: boolean; messageChain?: MessageChainComponent[]; botAccountId?: string;
    group?: unknown; rawEventData?: Record<string, unknown>;
  },
): RouteEventContext {
  const text = String(rawText || '');
  const chain = extra?.messageChain;
  let isAtBot: boolean;
  if (typeof extra?.isAtBot === 'boolean') {
    isAtBot = extra.isAtBot;
  } else if (Array.isArray(chain) && extra?.botAccountId) {
    isAtBot = chain.some(
      (c) => c && typeof c === 'object' && c.type === 'At'
        && String(c.target ?? '') === String(extra.botAccountId),
    );
  } else {
    isAtBot = text.trimStart().startsWith('@');
  }
  const elementTypes = extra?.elementTypes
    ?? (Array.isArray(chain) ? undefined : elementTypesOf(extra?.msgType, isAtBot));
  return {
    eventType: extra?.eventType || 'message.received',
    chatType: conversationType === '2' ? 'group' : 'person',
    isAtBot,
    text: chain ? undefined : stripMention(text),
    chatId: extra?.chatId,
    elementTypes: elementTypes?.length ? elementTypes : undefined,
    ...(Array.isArray(chain) ? { messageChain: chain } : {}),
    ...(extra?.botAccountId ? { botAccountId: extra.botAccountId } : {}),
    ...(extra && 'group' in extra ? { group: extra.group } : {}),
    ...(extra?.rawEventData ? { rawEventData: extra.rawEventData } : {}),
  };
}
