/**
 * 旧扁平策略（BotPolicy）与 LangBot 三段策略（MessagePolicy）的双向转换。
 *
 * 背景：本项目在接入 LangBot 原生策略结构之前，消息策略是一组扁平字段
 * （requireAt / prefixes / allowList / denyList / ignoreWords / contentFilter /
 * rateLimit / delayMs / atSender / quoteOriginal / enabled / commandsEnabled）。
 * 配置文件里已有的也是这个形状，不能因为升级结构就把存量配置丢掉。
 *
 * 这里的规则：
 *  - 旧 → 新：把扁平字段落到三段里语义最接近的块，存量语义不丢；
 *  - 新 → 旧：把三段里「本项目运行期真正消费」的部分折回扁平字段，
 *    运行期中间件（BotPolicyMiddleware）保持按扁平字段工作，行为不变。
 *
 * 折不回扁平的部分（随机回复概率、消息聚合、长文本处理、异常处理等）
 * 在本项目运行期尚无对应实现，属于「已存储、已展示、未生效」的项。
 *
 * 关于敏感词：LangBot 的 content-filter 块只存开关与作用范围，词库是全局文件
 * （data/metadata/sensitive-words.json）。本项目沿用内联词表，所以词表不塞进
 * 三段结构（那会破坏 1:1 的块结构），而是单独存到 bot 的 sensitive_words 字段，
 * 由 content-filter 的开关决定是否启用。
 */
import {
  type MessagePolicy,
  neutralPolicy,
  normalizeMessagePolicy,
} from './bot-message-policy.js';
import { type BotPolicy, DEFAULT_BOT_POLICY } from './bot-console.types.js';

function boolOf(v: unknown, fallback: boolean): boolean {
  return typeof v === 'boolean' ? v : fallback;
}

function numOf(v: unknown, fallback: number): number {
  const n = Number(v);
  return Number.isFinite(n) ? n : fallback;
}

/** 把字面量转成等价的正则（子串匹配语义不变）。 */
function escapeRegExp(text: string): string {
  return String(text).replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

/**
 * 旧扁平策略 → LangBot 三段策略。
 * 未提供的字段按中性策略补齐（这正是 LangBot 的 neutral 语义）。
 */
export function flatToMessagePolicy(flat: Partial<BotPolicy> | Record<string, unknown> | undefined): MessagePolicy {
  const src = (flat || {}) as Record<string, unknown>;
  const out = neutralPolicy();

  // 旧字段 enabled 是「整条策略是否生效」，LangBot 用各块自己的 enabled 表达。
  // 这里映射成「群聊回复条件 + 限流」两块的整体开关：旧策略关闭时，
  // 准入类与限流类都不拦截（其余块保持中性）。
  const policyOn = boolOf(src.enabled, DEFAULT_BOT_POLICY.enabled);

  const group = out.trigger['group-respond-rules'];
  group.enabled = policyOn && boolOf(src.requireAt, DEFAULT_BOT_POLICY.requireAt);
  group.at = boolOf(src.requireAt, DEFAULT_BOT_POLICY.requireAt);
  group.prefix = Array.isArray(src.prefixes) ? src.prefixes.filter((x) => typeof x === 'string') : [];
  group.regexp = [];

  const access = out.trigger['access-control'];
  access.mode = 'blacklist';
  access.blacklist = Array.isArray(src.denyList) ? src.denyList.filter((x) => typeof x === 'string') : [];
  access.whitelist = Array.isArray(src.allowList) ? src.allowList.filter((x) => typeof x === 'string') : [];

  const ignore = out.trigger['ignore-rules'];
  // 旧的 ignoreWords 是「子串包含即忽略」，LangBot 的 ignore-rules.prefix 是「前缀匹配」。
  // 这里映射到 regexp（转义成字面量），保持原有语义不变。
  ignore.prefix = [];
  ignore.regexp = Array.isArray(src.ignoreWords)
    ? src.ignoreWords.filter((x) => typeof x === 'string' && x.trim()).map(escapeRegExp)
    : [];

  const filter = out.safety['content-filter'];
  filter['check-sensitive-words'] = policyOn
    && Array.isArray(src.contentFilter) && src.contentFilter.length > 0;

  const rate = out.safety['rate-limit'];
  rate.enabled = policyOn && numOf(src.rateLimit, DEFAULT_BOT_POLICY.rateLimit) > 0;
  rate.limitation = numOf(src.rateLimit, DEFAULT_BOT_POLICY.rateLimit);
  rate['window-length'] = 60;

  const delay = out.output['force-delay'];
  const delayMs = numOf(src.delayMs, DEFAULT_BOT_POLICY.delayMs);
  delay.min = delayMs > 0 ? delayMs / 1000 : 0;
  delay.max = delayMs > 0 ? delayMs / 1000 : 0;

  const misc = out.output.misc;
  misc['at-sender'] = boolOf(src.atSender, DEFAULT_BOT_POLICY.atSender);
  misc['quote-origin'] = boolOf(src.quoteOriginal, DEFAULT_BOT_POLICY.quoteOriginal);

  return normalizeMessagePolicy(out);
}

/**
 * LangBot 三段策略 → 旧扁平策略。
 *
 * 折回规则（与 flatToMessagePolicy 对称）：
 *  - enabled：任一准入类块生效即视为整条策略生效；
 *  - requireAt：群聊回复条件里的 at；
 *  - prefixes：群聊回复条件的前缀；
 *  - allowList / denyList：准入名单（按 mode 落到对应一侧）；
 *  - ignoreWords：忽略规则的前缀与正则；
 *  - contentFilter：不在这里折回——词表在 bot.sensitive_words（见文件头注释），
 *    这里只通过 enabled 表达过滤是否开启；
 *  - rateLimit：限流条数；
 *  - delayMs：强制延迟（毫秒，取 min/max 的较大值，保证不早于下限）；
 *  - atSender / quoteOriginal：出口样式。
 */
export function messagePolicyToFlat(
  policy: MessagePolicy | null | undefined,
  sensitiveWords: string[] = [],
): BotPolicy {
  const p = policy || neutralPolicy();
  const group = p.trigger['group-respond-rules'];
  const access = p.trigger['access-control'];
  const ignore = p.trigger['ignore-rules'];
  const rate = p.safety['rate-limit'];
  const filter = p.safety['content-filter'];
  const delay = p.output['force-delay'];
  const misc = p.output.misc;

  const admitted = group.enabled || rate.enabled || filter['check-sensitive-words']
    || access.mode === 'whitelist'
    || access.blacklist.length > 0
    || access.whitelist.length > 0
    || ignore.prefix.length > 0
    || ignore.regexp.length > 0;

  return {
    enabled: admitted,
    commandsEnabled: DEFAULT_BOT_POLICY.commandsEnabled,
    requireAt: group.at,
    prefixes: [...group.prefix],
    allowList: access.mode === 'whitelist' ? [...access.whitelist] : [],
    denyList: access.mode === 'blacklist' ? [...access.blacklist] : [],
    ignoreWords: [...ignore.prefix, ...ignore.regexp],
    contentFilter: filter['check-sensitive-words'] ? [...sensitiveWords] : [],
    rateLimit: rate.enabled ? rate.limitation : 0,
    delayMs: Math.round(Math.max(delay.min, delay.max) * 1000),
    atSender: misc['at-sender'],
    quoteOriginal: misc['quote-origin'],
  };
}

/**
 * 判断一份原始配置是不是「旧扁平形状」。
 * 用于加载存量配置时选择正确的解析路径。
 */
export function isFlatPolicyShape(raw: unknown): boolean {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return false;
  const src = raw as Record<string, unknown>;
  if ('trigger' in src || 'safety' in src || 'output' in src) return false;
  const flatKeys = [
    'enabled', 'commandsEnabled', 'requireAt', 'prefixes', 'allowList', 'denyList',
    'ignoreWords', 'contentFilter', 'rateLimit', 'delayMs', 'atSender', 'quoteOriginal',
  ];
  return flatKeys.some((k) => k in src);
}
