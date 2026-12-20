/**
 * LangBot 原生消息策略结构（对齐 src/langbot/pkg/message_policy/schema.py）。
 *
 * 为什么要从本项目原来的扁平 BotPolicy 升级：
 * LangBot 的策略是「三段十二块」的结构——trigger（谁触发回复、怎么读取消息）、
 * safety（安全与限流）、output（怎么回复、错误怎么处理），每块下面还有若干可独立
 * 开关的子项。本项目原来的 12 个扁平字段只能覆盖其中一部分，且 UI 上无法按
 * LangBot 的五组（谁能触发回复 / 怎么读取消息 / 安全与限流 / 怎么回复 / 错误处理）
 * 组织。
 *
 * 这里的做法与 LangBot 一致：
 *  - 存储与接口用三段结构（trigger / safety / output），键名与 LangBot 完全相同；
 *  - 中性策略（neutral）是「什么都不拦、什么都不改」的基线，任何策略都从它补齐；
 *  - 合并是「逐键合并、列表整体替换」（LangBot 的 merge_policy）；
 *  - 校验拒绝未知段/块/键，避免一个手滑的键名静默失效。
 *
 * 与旧扁平 BotPolicy 的关系见 bot-policy-legacy.ts：那边负责双向转换，
 * 保证已在配置文件里的扁平策略不丢、运行期中间件仍读得到同一套语义。
 */

/** 策略的三段。 */
export const POLICY_SECTIONS = ['trigger', 'safety', 'output'] as const;
export type PolicySection = (typeof POLICY_SECTIONS)[number];

/** access-control 的名单模式。 */
export type AccessMode = 'blacklist' | 'whitelist';

/** 内容过滤的作用范围。 */
export type ContentFilterScope = 'all' | 'income-msg' | 'output-msg';

/** 超限后的处置方式。 */
export type RateLimitStrategy = 'drop' | 'wait';

/** 长文本处理策略。 */
export type MessageConversionStrategy = 'none' | 'image' | 'html' | 'forward';

/** 异常处理方式。 */
export type ExceptionHandling = 'show-error' | 'show-hint' | 'hide';

/** 名单条目 + 备注（LangBot 的 array[access-note]）。 */
export interface AccessNote {
  entry: string;
  note: string;
}

export interface GroupRespondRules {
  /** 是否启用「群聊回复条件」这一整块。 */
  enabled: boolean;
  /** 仅在被 @ 时回复。 */
  at: boolean;
  /** 以这些前缀开头时回复。 */
  prefix: string[];
  /** 匹配这些正则时回复。 */
  regexp: string[];
  /** 其余消息的随机回复概率（0~1）。 */
  random: number;
}

export interface AccessControl {
  mode: AccessMode;
  blacklist: string[];
  whitelist: string[];
  'blacklist-notes': AccessNote[];
  'whitelist-notes': AccessNote[];
}

export interface IgnoreRules {
  prefix: string[];
  regexp: string[];
}

export interface MessageAggregation {
  enabled: boolean;
  /** 合并等待秒数（1~10）。 */
  delay: number;
}

export interface TriggerMisc {
  'combine-quote-message': boolean;
}

export interface ContentFilter {
  scope: ContentFilterScope;
  'check-sensitive-words': boolean;
}

export interface RateLimit {
  enabled: boolean;
  /** 窗口长度（秒）。 */
  'window-length': number;
  /** 窗口内最多处理多少条。 */
  limitation: number;
  strategy: RateLimitStrategy;
}

export interface MessageConversion {
  /** 超过多少字才处理；0 表示全部。 */
  threshold: number;
  strategy: MessageConversionStrategy;
  template: string;
  'font-path': string;
}

export interface ForceDelay {
  /** 最小等待秒数。 */
  min: number;
  /** 最大等待秒数。 */
  max: number;
}

export interface OutputMisc {
  'exception-handling': ExceptionHandling;
  'failure-hint': string;
  'rate-limit-hint': string;
  'content-filter-hint': string;
  'content-filter-error-hint': string;
  'at-sender': boolean;
  'quote-origin': boolean;
}

export interface MessagePolicy {
  trigger: {
    'group-respond-rules': GroupRespondRules;
    'access-control': AccessControl;
    'ignore-rules': IgnoreRules;
    'message-aggregation': MessageAggregation;
    misc: TriggerMisc;
  };
  safety: {
    'content-filter': ContentFilter;
    'rate-limit': RateLimit;
  };
  output: {
    'message-conversion': MessageConversion;
    'force-delay': ForceDelay;
    misc: OutputMisc;
  };
  /** 插件启用选择（LangBot 的 policy.plugins）。 */
  plugins?: { enable_all: boolean; plugins: Array<{ author: string; name: string }> };
}

/* ── 归一化用的字段类型表（对应 LangBot 的 POLICY_SCHEMA） ── */

/** 字段类型：boolean / integer / number / string / array[string] / array[access-note] / 枚举。 */
export type PolicyFieldKind =
  | 'boolean' | 'integer' | 'number' | 'string'
  | 'array[string]' | 'array[access-note]' | string[];

/** section → block → key → 类型。 */
export const POLICY_SCHEMA: Record<
  PolicySection,
  Record<string, Record<string, PolicyFieldKind>>
> = {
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

/* ── 中性策略：什么都不拦、什么都不改 ── */

/** 中性策略（LangBot 的 _NEUTRAL_POLICY）：任何未配置项都从它补齐。 */
export const NEUTRAL_POLICY: MessagePolicy = {
  trigger: {
    'group-respond-rules': { enabled: false, at: false, prefix: [], regexp: [], random: 0 },
    'access-control': {
      mode: 'blacklist', blacklist: [], whitelist: [],
      'blacklist-notes': [], 'whitelist-notes': [],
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
      'failure-hint': '', 'rate-limit-hint': '',
      'content-filter-hint': '', 'content-filter-error-hint': '',
      'at-sender': false, 'quote-origin': false,
    },
  },
};

/** 深拷贝一份中性策略（避免调用方改到常量）。 */
export function neutralPolicy(): MessagePolicy {
  return structuredClone(NEUTRAL_POLICY);
}

function isPlainObject(v: unknown): v is Record<string, unknown> {
  return !!v && typeof v === 'object' && !Array.isArray(v);
}

/**
 * 逐键合并，列表整体替换（LangBot 的 merge_policy）。
 * 深拷贝基线，避免改到调用方的对象。
 */
export function mergePolicy(base: unknown, override: unknown): MessagePolicy {
  const result = isPlainObject(base) ? (structuredClone(base) as Record<string, unknown>) : {};
  if (!isPlainObject(override)) return result as unknown as MessagePolicy;
  for (const [key, value] of Object.entries(override)) {
    if (isPlainObject(value) && isPlainObject(result[key])) {
      result[key] = mergePolicy(result[key], value);
    } else if (value !== undefined) {
      result[key] = structuredClone(value);
    }
  }
  return result as unknown as MessagePolicy;
}

function coerceValue(kind: PolicyFieldKind, value: unknown): unknown {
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
      return Number.isFinite(n) ? Math.trunc(n) : undefined;
    }
    case 'number': {
      if (typeof value === 'boolean') return undefined;
      const n = Number(value);
      return Number.isFinite(n) ? n : undefined;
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
      const out: AccessNote[] = [];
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

/** 字符串列表去重、限长。 */
function strList(v: unknown, maxItems = 200, maxLen = 256): string[] {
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

function notesList(v: unknown): AccessNote[] {
  if (!Array.isArray(v)) return [];
  const out: AccessNote[] = [];
  const seen = new Set<string>();
  for (const item of v) {
    if (!isPlainObject(item)) continue;
    const entry = typeof item.entry === 'string' ? item.entry.trim() : '';
    if (!entry || seen.has(entry)) continue;
    seen.add(entry);
    out.push({ entry: entry.slice(0, 256), note: typeof item.note === 'string' ? item.note.slice(0, 512) : '' });
    if (out.length >= 200) break;
  }
  return out;
}

/**
 * 归一化一份策略：只保留 schema 里声明的段/块/键，值按类型强制，
 * 非法值丢弃并回落中性默认。
 *
 * 与 LangBot 的 validate_policy 不同点：LangBot 对未知键直接报错，
 * 本项目选择丢弃——配置面板不该因为一个手滑的键名整页保存失败。
 */
export function normalizeMessagePolicy(raw: unknown): MessagePolicy {
  const out = neutralPolicy();
  if (!isPlainObject(raw)) return out;
  for (const section of POLICY_SECTIONS) {
    const sectionValue = raw[section];
    if (!isPlainObject(sectionValue)) continue;
    for (const [block, keys] of Object.entries(POLICY_SCHEMA[section])) {
      const blockValue = sectionValue[block];
      if (!isPlainObject(blockValue)) continue;
      const target = (out[section] as unknown as Record<string, Record<string, unknown>>)[block];
      for (const [key, kind] of Object.entries(keys)) {
        if (!(key in blockValue)) continue;
        const value = blockValue[key];
        if (value === undefined || value === null) continue;
        const coerced = coerceValue(kind, value);
        if (coerced === undefined) continue;
        if (kind === 'array[string]') {
          target[key] = strList(coerced);
        } else if (kind === 'array[access-note]') {
          target[key] = notesList(coerced);
        } else if (kind === 'number') {
          target[key] = Math.max(0, Number(coerced));
        } else if (kind === 'integer') {
          target[key] = Math.max(0, Math.trunc(Number(coerced)));
        } else {
          target[key] = coerced;
        }
      }
    }
  }
  // plugins 单独处理（不是三段之一，但属于策略的一部分）。
  const plugins = raw.plugins;
  if (isPlainObject(plugins)) {
    out.plugins = normalizePluginSelection(plugins);
  }
  return out;
}

/** 插件启用选择归一（LangBot 的 policy.plugins）。 */
function normalizePluginSelection(plugins: Record<string, unknown>): NonNullable<MessagePolicy['plugins']> {
  const list = Array.isArray(plugins.plugins) ? plugins.plugins : [];
  const items: Array<{ author: string; name: string }> = [];
  for (const item of list) {
    if (!isPlainObject(item)) continue;
    const author = typeof item.author === 'string' ? item.author.trim() : '';
    const name = typeof item.name === 'string' ? item.name.trim() : '';
    if (!author || !name) continue;
    if (items.some((x) => x.author === author && x.name === name)) continue;
    items.push({ author: author.slice(0, 128), name: name.slice(0, 128) });
    if (items.length >= 200) break;
  }
  return {
    enable_all: typeof plugins.enable_all === 'boolean' ? plugins.enable_all : true,
    plugins: items,
  };
}

/**
 * 归一化一份「补丁」策略：只保留提交的键并按类型强制，不补默认值。
 *
 * 与 normalizeMessagePolicy 的区别：后者补齐成完整策略（读用），
 * 这里保持补丁语义（写用）——合并时没提交的块保持原值，
 * 否则一次局部保存会把其他段重置成中性值（与 LangBot 的 merge_policy 不一致）。
 */
export function normalizePolicyPatch(raw: unknown): Partial<MessagePolicy> {
  const out: Record<string, unknown> = {};
  if (!isPlainObject(raw)) return out as Partial<MessagePolicy>;
  for (const section of POLICY_SECTIONS) {
    const sectionValue = raw[section];
    if (!isPlainObject(sectionValue)) continue;
    for (const [block, keys] of Object.entries(POLICY_SCHEMA[section])) {
      const blockValue = sectionValue[block];
      if (!isPlainObject(blockValue)) continue;
      const target: Record<string, unknown> = {};
      for (const [key, kind] of Object.entries(keys)) {
        if (!(key in blockValue)) continue;
        const value = blockValue[key];
        if (value === undefined || value === null) continue;
        const coerced = coerceValue(kind, value);
        if (coerced === undefined) continue;
        if (kind === 'array[string]') target[key] = strList(coerced);
        else if (kind === 'array[access-note]') target[key] = notesList(coerced);
        else if (kind === 'number') target[key] = Math.max(0, Number(coerced));
        else if (kind === 'integer') target[key] = Math.max(0, Math.trunc(Number(coerced)));
        else target[key] = coerced;
      }
      if (!Object.keys(target).length) continue;
      const sectionOut = (isPlainObject(out[section]) ? out[section] : {}) as Record<string, unknown>;
      sectionOut[block] = target;
      out[section] = sectionOut;
    }
  }
  const plugins = raw.plugins;
  if (isPlainObject(plugins)) {
    out.plugins = normalizePluginSelection(plugins);
  }
  return out as Partial<MessagePolicy>;
}

/**
 * 校验一份策略并返回干净副本。
 * 与 normalizeMessagePolicy 的区别：本函数在遇到未知段/块/键时抛错，
 * 供 API 层使用（LangBot 的 validate_policy 语义）。
 */
export function validateMessagePolicy(value: unknown): MessagePolicy {
  if (!isPlainObject(value)) throw new Error('message_policy must be an object');
  const out: Record<string, unknown> = {};
  for (const [section, sectionValue] of Object.entries(value)) {
    if (section === 'plugins') {
      if (!isPlainObject(sectionValue)) throw new Error('message_policy.plugins must be an object');
      out.plugins = structuredClone(sectionValue);
      continue;
    }
    if (!POLICY_SECTIONS.includes(section as PolicySection)) {
      throw new Error(`message_policy.${section} is not a message policy section`);
    }
    if (!isPlainObject(sectionValue)) {
      throw new Error(`message_policy.${section} must be an object`);
    }
    const cleanedSection: Record<string, unknown> = {};
    for (const [block, blockValue] of Object.entries(sectionValue)) {
      const keys = POLICY_SCHEMA[section as PolicySection][block];
      if (!keys) throw new Error(`message_policy.${section}.${block} is not a message policy setting`);
      if (!isPlainObject(blockValue)) {
        throw new Error(`message_policy.${section}.${block} must be an object`);
      }
      const cleanedBlock: Record<string, unknown> = {};
      for (const [key, item] of Object.entries(blockValue)) {
        const kind = keys[key];
        if (!kind) {
          throw new Error(`message_policy.${section}.${block}.${key} is not a message policy setting`);
        }
        const coerced = coerceValue(kind, item);
        if (coerced === undefined) {
          throw new Error(`message_policy.${section}.${block}.${key} has an invalid value`);
        }
        cleanedBlock[key] = coerced;
      }
      cleanedSection[block] = cleanedBlock;
    }
    out[section] = cleanedSection;
  }
  const policy = out as unknown as MessagePolicy;
  validateRanges(policy);
  return policy;
}

/**
 * 范围校验（对齐 LangBot 的 _validate_ranges）。
 *
 * 允许对「部分策略」调用：缺失的块视为合法（范围由归一化时的中性基线保证），
 * 只有明确越界的值才报错。
 */
export function validateRanges(policy: MessagePolicy): void {
  const group = policy.trigger?.['group-respond-rules'];
  if (group && typeof group.random === 'number' && (group.random < 0 || group.random > 1)) {
    throw new Error('message_policy.trigger.group-respond-rules.random must be between 0 and 1');
  }
  const rate = policy.safety?.['rate-limit'];
  if (rate) {
    const windowLength = rate['window-length'];
    if (typeof windowLength === 'number' && windowLength < 1) {
      throw new Error('message_policy.safety.rate-limit.window-length must be at least 1');
    }
    const limitation = rate.limitation;
    if (typeof limitation === 'number' && limitation < 0) {
      throw new Error('message_policy.safety.rate-limit.limitation must not be negative');
    }
  }
  const conversion = policy.output?.['message-conversion'];
  if (conversion && typeof conversion.threshold === 'number' && conversion.threshold < 0) {
    throw new Error('message_policy.output.message-conversion.threshold must not be negative');
  }
  const delay = policy.output?.['force-delay'];
  if (delay) {
    if (typeof delay.min === 'number' && delay.min < 0) {
      throw new Error('message_policy.output.force-delay.min must not be negative');
    }
    if (typeof delay.max === 'number' && delay.max < 0) {
      throw new Error('message_policy.output.force-delay.max must not be negative');
    }
    if (typeof delay.min === 'number' && typeof delay.max === 'number' && delay.min > delay.max) {
      throw new Error('message_policy.output.force-delay.min must not exceed max');
    }
  }
}

/**
 * 策略是否「什么都不拦」——用于提示用户当前是中性默认。
 * 对齐 LangBot 的 policyAdmitsAll。
 */
export function policyAdmitsAll(policy: MessagePolicy | null | undefined): boolean {
  if (!policy) return true;
  const group = policy.trigger['group-respond-rules'];
  const access = policy.trigger['access-control'];
  const ignore = policy.trigger['ignore-rules'];
  const rate = policy.safety['rate-limit'];
  const filter = policy.safety['content-filter'];
  const list = (v: unknown) => (Array.isArray(v) ? v.length : 0);
  return !group.enabled
    && access.mode !== 'whitelist'
    && list(access.blacklist) === 0
    && list(access.whitelist) === 0
    && list(ignore.prefix) + list(ignore.regexp) === 0
    && !rate.enabled
    && !filter['check-sensitive-words'];
}
