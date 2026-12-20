/**
 * 消息策略的纯逻辑（LangBot 原生三段结构）。
 *
 * 与后端 apps/api/src/modules/bots/bot-message-policy.ts 同源：
 * 段名、块名、键名、默认值、合并语义完全一致，前端只负责渲染与编辑，
 * 判定一律交给后端（bot-policy-runtime.ts）。
 *
 * 为什么放共享层：机器人配置页（features/bot-console）与仪表盘的策略表单
 * 都要用同一套「默认值补齐 + 合并 + 摘要文案」，避免各写一份后对不上。
 *
 * 文案取自 LangBot 的 zh-Hans.ts（bots.policy.settings.*），保证两边表述一致。
 */

/** 策略的三段（对应 LangBot 的 POLICY_SECTIONS）。 */
export const POLICY_SECTIONS = ['trigger', 'safety', 'output'];

/** 中性策略：什么都不拦、什么都不改（对应 LangBot 的 _NEUTRAL_POLICY）。 */
export const NEUTRAL_POLICY = Object.freeze({
  trigger: {
    'group-respond-rules': { enabled: false, at: false, prefix: [], regexp: [], random: 0 },
    'access-control': {
      mode: 'blacklist',
      blacklist: [],
      whitelist: [],
      'blacklist-notes': [],
      'whitelist-notes': [],
    },
    'ignore-rules': { prefix: [], regexp: [] },
    'message-aggregation': { enabled: false, delay: 1.5 },
    misc: { 'combine-quote-message': false },
  },
  safety: {
    'content-filter': { scope: 'all', 'check-sensitive-words': false },
    'rate-limit': { enabled: false, 'window-length': 60, limitation: 60, strategy: 'drop' },
  },
  output: {
    'message-conversion': { threshold: 0, strategy: 'none', template: '', 'font-path': '' },
    'force-delay': { min: 0, max: 0 },
    misc: {
      'exception-handling': 'show-hint',
      'failure-hint': '',
      'rate-limit-hint': '',
      'content-filter-hint': '',
      'content-filter-error-hint': '',
      'at-sender': false,
      'quote-origin': false,
    },
  },
});

/** 深拷贝一份中性策略。 */
export function neutralPolicy() {
  return deepClone(NEUTRAL_POLICY);
}

function isPlainObject(v) {
  return !!v && typeof v === 'object' && !Array.isArray(v);
}

/**
 * 深拷贝（只处理普通对象与数组，其余值原样返回）。
 *
 * 不用 structuredClone：它遇到 Vue 的响应式代理会抛 DataCloneError，
 * 而策略对象常常直接来自组件 props（是代理）。
 */
function deepClone(value) {
  if (Array.isArray(value)) return value.map(deepClone);
  if (isPlainObject(value)) {
    const out = {};
    for (const [key, item] of Object.entries(value)) out[key] = deepClone(item);
    return out;
  }
  return value;
}

/** 逐键合并，列表整体替换（对应 LangBot 的 merge_policy）。 */
export function mergePolicy(base, override) {
  const result = isPlainObject(base) ? deepClone(base) : {};
  if (!isPlainObject(override)) return result;
  for (const [key, value] of Object.entries(override)) {
    if (isPlainObject(value) && isPlainObject(result[key])) {
      result[key] = mergePolicy(result[key], value);
    } else if (value !== undefined) {
      result[key] = deepClone(value);
    }
  }
  return result;
}

/**
 * 字段类型表（对应 LangBot 的 POLICY_SCHEMA）。
 * 值是类型名或枚举可选值列表。
 */
export const POLICY_SCHEMA = {
  trigger: {
    'group-respond-rules': {
      enabled: 'boolean', at: 'boolean', prefix: 'array[string]',
      regexp: 'array[string]', random: 'number',
    },
    'access-control': {
      mode: ['blacklist', 'whitelist'], blacklist: 'array[string]', whitelist: 'array[string]',
      'blacklist-notes': 'array[access-note]', 'whitelist-notes': 'array[access-note]',
    },
    'ignore-rules': { prefix: 'array[string]', regexp: 'array[string]' },
    'message-aggregation': { enabled: 'boolean', delay: 'number' },
    misc: { 'combine-quote-message': 'boolean' },
  },
  safety: {
    'content-filter': {
      scope: ['all', 'income-msg', 'output-msg'], 'check-sensitive-words': 'boolean',
    },
    'rate-limit': {
      enabled: 'boolean', 'window-length': 'integer', limitation: 'integer',
      strategy: ['drop', 'wait'],
    },
  },
  output: {
    'message-conversion': {
      threshold: 'integer',
      strategy: ['none', 'image', 'html', 'forward'],
      template: 'string', 'font-path': 'string',
    },
    'force-delay': { min: 'number', max: 'number' },
    misc: {
      'exception-handling': ['show-error', 'show-hint', 'hide'],
      'failure-hint': 'string', 'rate-limit-hint': 'string',
      'content-filter-hint': 'string', 'content-filter-error-hint': 'string',
      'at-sender': 'boolean', 'quote-origin': 'boolean',
    },
  },
};

/**
 * 把值按字段类型强制；无法强制时返回 undefined（调用方丢弃该键）。
 *
 * 数值口径与后端一致：负数夹到 0（后端 normalizeMessagePolicy 同样处理）。
 */
function coerceValue(kind, value) {
  if (Array.isArray(kind)) {
    return kind.includes(String(value)) ? String(value) : undefined;
  }
  switch (kind) {
    case 'boolean':
      if (typeof value === 'boolean') return value;
      if (value === 'true') return true;
      if (value === 'false') return false;
      return undefined;
    case 'integer': {
      if (typeof value === 'boolean') return undefined;
      const n = Number(value);
      return Number.isFinite(n) ? Math.trunc(Math.max(0, n)) : undefined;
    }
    case 'number': {
      if (typeof value === 'boolean') return undefined;
      const n = Number(value);
      return Number.isFinite(n) ? Math.max(0, n) : undefined;
    }
    case 'string':
      return typeof value === 'string' ? value : undefined;
    case 'array[string]': {
      if (!Array.isArray(value)) return undefined;
      const out = value.filter((x) => typeof x === 'string');
      return out.length === value.length ? out : undefined;
    }
    case 'array[access-note]': {
      if (!Array.isArray(value)) return undefined;
      const out = [];
      for (const item of value) {
        if (!isPlainObject(item)) return undefined;
        if (typeof item.entry !== 'string' || typeof item.note !== 'string') return undefined;
        out.push({ entry: item.entry, note: item.note });
      }
      return out;
    }
    default:
      return undefined;
  }
}

/**
 * 把任意来源的策略补齐成完整的三段结构。
 * 缺失的块与字段回落到中性值，非法值丢弃，未知的段/块/键一并丢弃。
 *
 * @param {unknown} raw 原始策略
 * @param {object} [base] 中性基线，默认用本文件的 NEUTRAL_POLICY
 */
export function normalizePolicy(raw, base) {
  const out = deepClone(isPlainObject(base) ? base : NEUTRAL_POLICY);
  if (!isPlainObject(raw)) return out;
  for (const section of POLICY_SECTIONS) {
    const sectionValue = raw[section];
    if (!isPlainObject(sectionValue)) continue;
    for (const block of Object.keys(POLICY_SCHEMA[section])) {
      const blockValue = sectionValue[block];
      if (!isPlainObject(blockValue)) continue;
      const target = out[section][block];
      for (const key of Object.keys(target)) {
        if (!(key in blockValue)) continue;
        const value = blockValue[key];
        if (value === undefined || value === null) continue;
        const coerced = coerceValue(POLICY_SCHEMA[section][block][key], value);
        if (coerced === undefined) continue;
        target[key] = coerced;
      }
    }
  }
  // plugins 不是三段之一，但属于策略的一部分（LangBot 的 policy.plugins）。
  if (isPlainObject(raw.plugins)) {
    out.plugins = deepClone(raw.plugins);
  }
  return out;
}

/**
 * 策略是否「什么都不拦」——用于提示用户当前是中性默认。
 * 对齐 LangBot 的 policyAdmitsAll。
 */
export function policyAdmitsAll(policy) {
  if (!policy) return true;
  const p = normalizePolicy(policy);
  const group = p.trigger['group-respond-rules'];
  const access = p.trigger['access-control'];
  const ignore = p.trigger['ignore-rules'];
  const rate = p.safety['rate-limit'];
  const filter = p.safety['content-filter'];
  return !group.enabled
    && access.mode !== 'whitelist'
    && access.blacklist.length === 0
    && access.whitelist.length === 0
    && ignore.prefix.length === 0
    && ignore.regexp.length === 0
    && !rate.enabled
    && !filter['check-sensitive-words'];
}

/**
 * 取某个块的有效值：中性基线与已存策略合并后的结果。
 * 对应 LangBot PolicySettings 里的 stage()。
 */
export function stage(policy, neutral, section, block) {
  const base = isPlainObject(neutral) ? neutral[section]?.[block] : null;
  const stored = isPlainObject(policy) ? policy[section]?.[block] : null;
  return { ...(isPlainObject(base) ? base : {}), ...(isPlainObject(stored) ? stored : {}) };
}

/** 写单个块：返回新的策略对象（不改原对象）。 */
export function setBlock(policy, section, block, values) {
  const next = normalizePolicy(policy);
  next[section][block] = { ...next[section][block], ...values };
  return next;
}

/** 读单个块。 */
export function getBlock(policy, section, block) {
  return normalizePolicy(policy)[section][block];
}

/* ── 标签与摘要（文案对齐 LangBot zh-Hans.ts 的 bots.policy.settings.*） ── */

/** 访问控制的三个界面选项：所有人 / 屏蔽部分会话 / 只允许部分会话。 */
export const ACCESS_CHOICE_LABELS = {
  everyone: '所有人',
  blacklist: '屏蔽部分会话',
  whitelist: '只允许部分会话',
};

/** 名单模式（存储形态只有两种；「所有人」是 blacklist 且名单为空）。 */
export const ACCESS_MODE_LABELS = {
  blacklist: '屏蔽部分会话',
  whitelist: '只允许部分会话',
};

export const CONTENT_FILTER_SCOPE_LABELS = {
  all: '收到和回复的消息',
  'income-msg': '只检查收到的消息',
  'output-msg': '只检查回复的消息',
};

export const RATE_STRATEGY_LABELS = {
  drop: '丢弃',
  wait: '排队等待',
};

export const CONVERSION_STRATEGY_LABELS = {
  none: '不转换',
  image: '转为图片',
  html: 'HTML 模板渲染',
  forward: '转为合并转发',
};

export const EXCEPTION_HANDLING_LABELS = {
  'show-hint': '提示用户',
  'show-error': '显示错误详情',
  hide: '不回复',
};

/** 异常提示的四个自定义文案键（对应 LangBot output.misc 的 hint 字段）。 */
export const EXCEPTION_HINT_KEYS = [
  'failure-hint',
  'rate-limit-hint',
  'content-filter-hint',
  'content-filter-error-hint',
];

/** 异常提示的四个文案标签。 */
export const EXCEPTION_HINT_LABELS = {
  'failure-hint': '处理失败',
  'rate-limit-hint': '超出频率限制',
  'content-filter-hint': '内容被过滤',
  'content-filter-error-hint': '内容检查失败',
};

/**
 * 访问控制的界面选项：与 LangBot 一致——
 * 白名单模式是 whitelist；黑名单模式且名单非空是 blacklist；其余是 everyone。
 */
export function accessChoice(access) {
  const mode = String(access?.mode ?? 'blacklist');
  if (mode === 'whitelist') return 'whitelist';
  return (access?.blacklist?.length || 0) > 0 ? 'blacklist' : 'everyone';
}

/** 当前生效的名单（黑名单或白名单）。 */
export function activeAccessList(access) {
  return accessChoice(access) === 'whitelist' ? (access?.whitelist || []) : (access?.blacklist || []);
}

/** 群聊回复条件摘要。 */
export function groupRulesSummary(group) {
  if (!group?.enabled) return '回复所有群消息';
  const conditions = [];
  if (group.at) conditions.push('被 @');
  if (group.prefix?.length) conditions.push(`以「${group.prefix.join(' / ')}」开头`);
  if (group.regexp?.length) conditions.push(`匹配 ${group.regexp.length} 条正则`);
  if (group.random > 0) conditions.push(`随机 ${Math.round(group.random * 100)}%`);
  if (!conditions.length) return '未设置任何条件，群消息都不会回复';
  return `满足任一条件时回复：${conditions.join('、')}`;
}

/** 访问控制摘要。 */
export function accessSummary(access) {
  const choice = accessChoice(access);
  if (choice === 'everyone') return ACCESS_CHOICE_LABELS.everyone;
  if (choice === 'whitelist') {
    const n = access?.whitelist?.length || 0;
    return n ? `只允许 ${n} 个会话` : '名单为空，不会回复任何会话';
  }
  return `屏蔽 ${access?.blacklist?.length || 0} 个会话`;
}

/** 忽略规则摘要。 */
export function ignoreSummary(ignore) {
  const count = (ignore?.prefix?.length || 0) + (ignore?.regexp?.length || 0);
  return count ? `${count} 条忽略规则` : '不忽略';
}

/** 合并连续消息摘要。 */
export function aggregationSummary(aggregation) {
  if (!aggregation?.enabled) return '关闭';
  return `等 ${aggregation.delay} 秒后合并成一条`;
}

/** 内容过滤摘要。 */
export function contentFilterSummary(filter) {
  if (!filter?.['check-sensitive-words']) return '关闭';
  return CONTENT_FILTER_SCOPE_LABELS[filter.scope] || CONTENT_FILTER_SCOPE_LABELS.all;
}

/** 限流摘要。 */
export function rateLimitSummary(rate) {
  if (!rate?.enabled) return '关闭';
  const strategy = RATE_STRATEGY_LABELS[rate.strategy] || RATE_STRATEGY_LABELS.drop;
  return `每 ${rate['window-length']} 秒最多 ${rate.limitation} 条，超出后${strategy}`;
}

/** 回复样式摘要。 */
export function replyStyleSummary(misc) {
  const parts = [];
  if (misc?.['at-sender']) parts.push('群聊中 @发送者');
  if (misc?.['quote-origin']) parts.push('引用原消息');
  return parts.length ? parts.join(' · ') : '直接回复';
}

/** 强制延迟摘要。 */
export function forceDelaySummary(delay) {
  if (!delay || delay.max <= 0) return '立即回复';
  if (delay.min === delay.max) return `随机等待 ${delay.min} 秒`;
  return `随机等待 ${delay.min}–${delay.max} 秒`;
}

/** 长文本处理摘要。 */
export function longTextSummary(conversion) {
  if (!conversion || conversion.strategy === 'none') return '不转换';
  const strategy = CONVERSION_STRATEGY_LABELS[conversion.strategy] || conversion.strategy;
  if (!conversion.threshold) return `所有文字回复${strategy}`;
  return `超过 ${conversion.threshold} 字时${strategy}`;
}

/** 异常处理摘要。 */
export function exceptionSummary(misc) {
  const mode = EXCEPTION_HANDLING_LABELS[misc?.['exception-handling']] || EXCEPTION_HANDLING_LABELS['show-hint'];
  const count = EXCEPTION_HINT_KEYS.filter((k) => misc?.[k]).length;
  return count ? `${mode} · ${count} 条自定义提示` : mode;
}

/* ── 路由级策略覆盖（对齐 LangBot web/src/.../bot-form/message-policy.ts） ── */

/**
 * 「收到消息」的事件模式：只有这些路由能带策略覆盖。
 * LangBot 的 message.received / message.* / *，本项目路由的 target_type 固定 processor。
 */
const MESSAGE_EVENT_PATTERNS = ['message.received', 'message.*', '*'];

/** 是否是「收到消息」的路由（对应 LangBot 的 isMessageRoute）。 */
export function isMessageRoute(binding) {
  const targetType = String(binding?.target_type || 'processor');
  if (!['processor', 'agent', 'pipeline'].includes(targetType)) return false;
  return MESSAGE_EVENT_PATTERNS.includes(String(binding?.event_pattern || ''));
}

/** 路由的稳定标识（对应 LangBot 的 routeKey）。 */
export function routeKey(binding, index) {
  return binding?.id || `new-${index}`;
}

/** 路由的显示名（对应 LangBot 的 routeLabel）：备注优先，其次目标名，最后序号。 */
export function routeLabel(binding, index) {
  const description = String(binding?.description || '').trim();
  if (description) return description;
  const name = String(binding?.target_name || '').trim();
  if (name) return name;
  return `#${index + 1}`;
}

/** 路由覆盖里是否真的有内容：三段里至少有一段是非空对象。 */
export function hasSectionOverride(policy) {
  if (!isPlainObject(policy)) return false;
  return POLICY_SECTIONS.some(
    (section) => isPlainObject(policy[section]) && Object.keys(policy[section]).length > 0,
  );
}

/** 取策略的三段（不含 plugins），对应 LangBot 的 sectionsOf。 */
export function sectionsOf(policy) {
  const out = {};
  for (const section of POLICY_SECTIONS) {
    if (isPlainObject(policy?.[section])) out[section] = deepClone(policy[section]);
  }
  return out;
}

/** 路由实际生效的策略：机器人默认策略之上合并该路由的覆盖（对应 LangBot 的 resolveRoutePolicy）。 */
export function resolveRoutePolicy(botPolicy, override) {
  return mergePolicy(isPlainObject(botPolicy) ? botPolicy : {}, isPlainObject(override) ? override : {});
}

/**
 * 归一化要写入的路由覆盖：空段丢弃，什么都不剩就是 null（= 沿用默认）。
 * 对应 LangBot 的 normalizeRouteOverride。
 */
export function normalizeRouteOverride(policy) {
  if (!isPlainObject(policy)) return null;
  const next = {};
  for (const section of POLICY_SECTIONS) {
    const value = policy[section];
    if (isPlainObject(value) && Object.keys(value).length > 0) next[section] = value;
  }
  if (isPlainObject(policy.plugins)) next.plugins = policy.plugins;
  if (!Object.keys(next).length) return null;
  return next;
}

/** 稳定序列化（键排序），用于比较两份策略是否等价（对应 LangBot 的 stableJson）。 */
export function stableJson(value) {
  if (Array.isArray(value)) return `[${value.map(stableJson).join(',')}]`;
  if (isPlainObject(value)) {
    const body = Object.keys(value)
      .sort()
      .map((key) => `${JSON.stringify(key)}:${stableJson(value[key])}`)
      .join(',');
    return `{${body}}`;
  }
  return JSON.stringify(value ?? null);
}
