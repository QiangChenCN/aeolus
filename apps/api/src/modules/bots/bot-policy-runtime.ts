/**
 * 消息策略运行时（对齐 LangBot 的 pkg/message_policy/runtime.py）。
 *
 * 与 schema 的分工：
 *  - bot-message-policy.ts 负责「策略长什么样」（结构、默认值、校验）；
 *  - 这里负责「策略怎么判」（准入、过滤、限流、出口装饰）。
 *
 * 判定顺序与 LangBot 一致：
 *   准入：访问控制 → 群聊回复条件 → 限流 → 内容过滤（收到方向）
 *   出口：内容过滤（回复方向）→ 强制延迟 → @发送者 / 引用原消息
 */
import {
  type MessagePolicy, neutralPolicy,
} from './bot-message-policy.js';

/** 一次准入判定的结果。 */
export interface AdmissionVerdict {
  /** 是否放行。 */
  allowed: boolean;
  /** 拦截原因（放行时为空）。 */
  reason: string;
  /** true = 静默丢弃；false = 回复一条提示。 */
  silent: boolean;
  /** 判定用的策略项（对齐 LangBot 的 policy item）。 */
  item: string;
  /** 准入阶段改写后的消息文本（命中前缀时会去掉前缀）。 */
  text: string;
}

/** 会话标识：LangBot 的 launcher_type + launcher_id。 */
export interface SessionRef {
  /** person / group。 */
  type: 'person' | 'group';
  /** 会话 id：私聊是发送者 id，群聊是群 id。 */
  id: string;
  /** 发送者 id（供 *_<id> 通配用）。 */
  senderId: string;
}

const ALLOW: AdmissionVerdict = { allowed: true, reason: '', silent: false, item: '', text: '' };

/** 安全构造正则：非法表达式不抛错，按不匹配处理。 */
function safeRegexp(pattern: string): RegExp | null {
  try {
    return new RegExp(pattern);
  } catch {
    return null;
  }
}

/** 会话标识串（LangBot 口径：person_xxx / group_xxx）。 */
export function sessionKeyOf(session: SessionRef): string {
  return `${session.type}_${session.id}`;
}

/**
 * 访问控制：白名单只放行名单内，黑名单排除名单内。
 *
 * 名单项支持三种写法（与 LangBot 一致并兼容本项目旧口径）：
 *  - person_u1 / group_c1：精确匹配某个会话；
 *  - person_* / group_*：所有私聊 / 所有群聊；
 *  - *_u1：某人在任何会话里；
 *  - u1（不带前缀）：本项目旧口径的发送者 id，直接匹配。
 */
export function checkAccess(policy: MessagePolicy, session: SessionRef): boolean {
  const access = policy.trigger['access-control'];
  const list = access.mode === 'whitelist' ? access.whitelist : access.blacklist;
  if (!list.length) return access.mode !== 'whitelist';
  const key = sessionKeyOf(session);
  const found = list.some((entry) => {
    const e = String(entry || '').trim();
    if (!e) return false;
    if (e === key) return true;
    if (e === `${session.type}_*`) return true;
    if (e.startsWith('*_')) {
      const rest = e.slice(2);
      return rest === String(session.id) || rest === String(session.senderId);
    }
    // 旧口径：裸 id 视为发送者 id。
    return e === String(session.senderId) || e === String(session.id);
  });
  return access.mode === 'whitelist' ? found : !found;
}

/** 群聊回复条件的判定结果。 */
export interface GroupRuleResult {
  /** 是否回复。 */
  matched: boolean;
  /** 去掉前缀后的消息文本。 */
  text: string;
  /** 命中的条件说明（用于诊断）。 */
  reason: string;
}

/**
 * 群聊回复条件（LangBot 的 group-respond-rules）。
 *
 * enabled=false → 不设限，回复所有群消息。
 * enabled=true  → 满足「被 @」「命中前缀」「命中正则」任一即回复；
 *   都不满足时按 random 概率随机回复。
 *
 * 命中前缀时会把前缀从消息里去掉（LangBot 行为：回复时去掉前缀再交给 AI）。
 */
export function matchGroupRules(
  policy: MessagePolicy,
  text: string,
  isAtBot: boolean,
): GroupRuleResult {
  const rules = policy.trigger['group-respond-rules'];
  if (!rules.enabled) return { matched: true, text, reason: '回复所有群消息' };

  const conditions: string[] = [];
  if (rules.at && isAtBot) conditions.push('被 @');
  const prefix = rules.prefix.find((p) => p && text.startsWith(p));
  if (prefix) conditions.push(`以「${prefix}」开头`);
  const regexp = rules.regexp
    .map((r) => safeRegexp(r))
    .find((re) => re && re.test(text));
  if (regexp) conditions.push('匹配正则');

  if (conditions.length) {
    return {
      matched: true,
      text: prefix ? text.slice(prefix.length).trim() : text,
      reason: `满足条件：${conditions.join('、')}`,
    };
  }
  if (rules.random > 0 && Math.random() < rules.random) {
    return { matched: true, text, reason: `随机回复（${Math.round(rules.random * 100)}%）` };
  }
  return { matched: false, text, reason: '未满足任何群聊回复条件' };
}

/**
 * 忽略规则：命中前缀或正则即忽略。
 *
 * 前缀按「以该前缀开头」判定，正则按 re.test 判定（转义成字面量的正则等价于子串包含）。
 */
export function matchIgnoreRules(policy: MessagePolicy, text: string): boolean {
  const ignore = policy.trigger['ignore-rules'];
  if (ignore.prefix.some((p) => p && text.startsWith(p))) return true;
  return ignore.regexp.some((r) => {
    const re = safeRegexp(r);
    return !!re && re.test(text);
  });
}

/** 内容过滤结果。 */
export interface FilterVerdict {
  allowed: boolean;
  /** 拦截时给用户看的原因。 */
  reason: string;
}

/** 内容过滤：命中的敏感词即拦截（scope 决定检查收到方向还是回复方向）。 */
export function filterText(text: string, sensitiveWords: string[]): FilterVerdict {
  const hit = sensitiveWords.find((w) => w && text.includes(w));
  if (!hit) return { allowed: true, reason: '' };
  return { allowed: false, reason: `命中敏感词「${hit}」` };
}

/** 内容过滤的作用范围：是否检查收到的消息。 */
export function filtersInbound(policy: MessagePolicy): boolean {
  const filter = policy.safety['content-filter'];
  return filter['check-sensitive-words'] && filter.scope !== 'output-msg';
}

/** 内容过滤的作用范围：是否检查将要回复的消息。 */
export function filtersOutbound(policy: MessagePolicy): boolean {
  const filter = policy.safety['content-filter'];
  return filter['check-sensitive-words'] && filter.scope !== 'income-msg';
}

/**
 * 准入判定：访问控制 → 群聊回复条件 → 内容过滤。
 * 限流单独判定（要计数，且策略不同）。
 *
 * @param policy 生效策略
 * @param sensitiveWords 该 bot 的敏感词表
 * @param session 会话标识
 * @param text 消息文本
 * @param isAtBot 是否 @ 了机器人
 */
export function admit(
  policy: MessagePolicy,
  sensitiveWords: string[],
  session: SessionRef,
  text: string,
  isAtBot: boolean,
): AdmissionVerdict {
  if (!checkAccess(policy, session)) {
    return {
      allowed: false,
      reason: '按访问控制规则忽略该会话',
      silent: true,
      item: 'trigger.access-control',
      text,
    };
  }
  if (session.type === 'group') {
    const group = matchGroupRules(policy, text, isAtBot);
    if (!group.matched) {
      return {
        allowed: false,
        reason: group.reason,
        silent: true,
        item: 'trigger.group-respond-rules',
        text,
      };
    }
    if (matchIgnoreRules(policy, group.text)) {
      return {
        allowed: false, reason: '命中忽略规则', silent: true, item: 'trigger.ignore-rules', text: group.text,
      };
    }
    if (filtersInbound(policy)) {
      const filter = filterText(group.text, sensitiveWords);
      if (!filter.allowed) {
        return {
          allowed: false, reason: filter.reason, silent: false, item: 'safety.content-filter', text: group.text,
        };
      }
    }
    return { ...ALLOW, text: group.text };
  }

  if (matchIgnoreRules(policy, text)) {
    return {
      allowed: false, reason: '命中忽略规则', silent: true, item: 'trigger.ignore-rules', text,
    };
  }
  if (filtersInbound(policy)) {
    const filter = filterText(text, sensitiveWords);
    if (!filter.allowed) {
      return {
        allowed: false, reason: filter.reason, silent: false, item: 'safety.content-filter', text,
      };
    }
  }
  return { ...ALLOW, text };
}

/** 限流窗口长度（秒）。 */
export function rateWindowSeconds(policy: MessagePolicy): number {
  return Math.max(1, policy.safety['rate-limit']['window-length'] || 60);
}

/** 限流条数。 */
export function rateLimitation(policy: MessagePolicy): number {
  return Math.max(0, policy.safety['rate-limit'].limitation || 0);
}

/** 限流是否启用。 */
export function rateLimitEnabled(policy: MessagePolicy): boolean {
  return policy.safety['rate-limit'].enabled;
}

/** 超出限流后的处置：drop 丢弃 / wait 排队等待。 */
export function rateStrategy(policy: MessagePolicy): 'drop' | 'wait' {
  return policy.safety['rate-limit'].strategy === 'wait' ? 'wait' : 'drop';
}

/** 强制延迟的秒数区间（LangBot 在区间内取随机值）。 */
export function forceDelayRange(policy: MessagePolicy): { min: number; max: number } {
  const delay = policy.output['force-delay'];
  const min = Math.max(0, delay.min || 0);
  const max = Math.max(min, delay.max ?? min);
  return { min, max };
}

/** 出口装饰：@发送者 / 引用原消息。 */
export function outputDecorations(policy: MessagePolicy): { atSender: boolean; quoteOrigin: boolean } {
  const misc = policy.output.misc;
  return { atSender: !!misc['at-sender'], quoteOrigin: !!misc['quote-origin'] };
}

/** 异常处理方式与提示语（LangBot 的 output.misc 异常相关项）。 */
export function exceptionSettings(policy: MessagePolicy): {
  mode: 'show-error' | 'show-hint' | 'hide';
  hints: Record<string, string>;
} {
  const misc = policy.output.misc;
  return {
    mode: misc['exception-handling'],
    hints: {
      'failure-hint': misc['failure-hint'] || '',
      'rate-limit-hint': misc['rate-limit-hint'] || '',
      'content-filter-hint': misc['content-filter-hint'] || '',
      'content-filter-error-hint': misc['content-filter-error-hint'] || '',
    },
  };
}

/** 空策略（用于兜底）。 */
export function emptyPolicy(): MessagePolicy {
  return neutralPolicy();
}

/**
 * 策略里是否存在「会真的拦下消息」的项。
 *
 * 用途：区分「策略什么都不拦」（放行即可）与「策略里有拦截规则」（要跑判定）。
 * 例如只开了 @ 发送者、强制延迟这类出口装饰时，不需要跑准入判定。
 */
export function hasBlockingRule(policy: MessagePolicy): boolean {
  const group = policy.trigger['group-respond-rules'];
  const access = policy.trigger['access-control'];
  const ignore = policy.trigger['ignore-rules'];
  const filter = policy.safety['content-filter'];
  const rate = policy.safety['rate-limit'];
  return group.enabled
    || access.mode === 'whitelist'
    || access.blacklist.length > 0
    || access.whitelist.length > 0
    || ignore.prefix.length > 0
    || ignore.regexp.length > 0
    || filter['check-sensitive-words']
    || rate.enabled;
}
