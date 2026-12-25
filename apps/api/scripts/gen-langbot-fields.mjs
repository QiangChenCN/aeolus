#!/usr/bin/env node
/**
 * 从 LangBot 源码生成「渠道定义」（平台元数据 + 凭据字段）。
 *
 * 源：.langbot-reference/src/langbot/pkg/platform/
 *       adapters/<name>/manifest.yaml   （新版 omni 适配器）
 *       sources/<name>.yaml             （旧版 source 适配器）
 *
 * 输出：apps/api/src/modules/bots/langbot-adapters.generated.ts
 *
 * 为什么要有这个生成器：LangBot 的字段定义随上游演进（新增字段、改类型、加 show_if），
 * 手工誊抄既慢又容易漏。字段与平台元数据一律从上游 YAML 生成；本项目只保留
 * 「产品决策」（是否有网关实现、是否可选、能力标签），写在 langbot-adapters.ts。
 *
 * 关键约定：
 *  - type 保留 LangBot 原始语义（string / secret / integer / array[string] /
 *    webhook-url / qr-code-login / embed-code …），前端渲染器按同一套语义渲染。
 *  - key 是本项目配置存储用的键：默认与上游同名；少数平台按 KEY_COMPAT 映射到内置
 *    槽位（clientId / secret），保证存量配置读得到、改不了落点。
 *  - 敏感字段按 SENSITIVE_RE 识别并打 secret 标记（上游只有 1 个 secret 类型，
 *    但本项目要求凭据明文永不回显，不能因为上游没标就漏掩码）。
 *  - `__system.` 前缀的字段是只读展示项（值来自运行时上下文），不进配置。
 *
 * 用法：
 *   node apps/api/scripts/gen-langbot-fields.mjs          # 写入生成文件
 *   node apps/api/scripts/gen-langbot-fields.mjs --check  # 只校验是否已同步（CI 用）
 *
 * 上游固定版本：https://github.com/langbot-app/LangBot.git
 *   commit 44adf39ae340977919511c8b0288870da0387c34（2026-12-17）
 * 参考仓 .langbot-reference/ 不入库，CI 用该 commit 浅拉取后跑 --check。
 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import YAML from 'yaml';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const REPO_ROOT = path.resolve(HERE, '../../..');
const LANGBOT_PLATFORM_DIR = path.join(
  REPO_ROOT, '.langbot-reference/src/langbot/pkg/platform',
);
const OUT_FILE = path.join(REPO_ROOT, 'apps/api/src/modules/bots/langbot-adapters.generated.ts');
/** 主动消息能力目录（LangBot 的 proactive.py）：WebUI 在适配器描述后展示的「平台是否允许主动发消息」。 */
const PROACTIVE_FILE = path.join(LANGBOT_PLATFORM_DIR, 'proactive.py');

/**
 * LangBot 字段类型 → 本项目字段类型。
 * 保留上游语义，不做压扁：前端渲染器按同一套语义分发控件。
 */
const TYPE_MAP = {
  string: 'string',
  secret: 'secret',
  text: 'text',
  boolean: 'boolean',
  integer: 'integer',
  float: 'float',
  number: 'number',
  select: 'select',
  'array[string]': 'array[string]',
  'webhook-url': 'webhook-url',
  'qr-code-login': 'qr-code-login',
  'embed-code': 'embed-code',
  'download-link': 'download-link',
  json: 'json',
  file: 'file',
  'array[file]': 'array[file]',
  unknown: 'unknown',
};

/**
 * 存量配置键兼容表：LangBot 原名 → 本项目配置键。
 *
 * 这些键是用户已保存配置的落点，升级后必须读得到，因此逐平台显式登记。
 * 只登记「与上游同名之外」的映射；未登记的字段一律沿用上游原名。
 */
const KEY_COMPAT = {
  'discord-omni': { client_id: 'clientId' },
  'lark-omni': { app_id: 'clientId', app_secret: 'secret' },
  'officialaccount-omni': { AppID: 'clientId', AppSecret: 'secret' },
  'qqofficial-omni': { appid: 'clientId' },
  'whatsapp-omni': { app_secret: 'secret' },
  // 原生渠道（钉钉 / 企微）：LangBot 的字段名映射到本项目的内置凭据槽位。
  // 槽位名沿用存量配置（clientId / secret / aiCardTyping），不改用户已保存的值。
  'dingtalk-omni': { client_id: 'clientId', client_secret: 'secret', markdown_card: 'aiCardTyping' },
  'wecombot-omni': { BotId: 'clientId', Secret: 'secret' },
  // 旧版适配器与新版适配器指向同一个平台，凭据落在同一组槽位里，
  // 这样存量配置在两版之间切换时凭据不会「看不见」。
  discord: { client_id: 'clientId' },
  lark: { app_id: 'clientId', app_secret: 'secret' },
  officialaccount: { AppID: 'clientId', AppSecret: 'secret' },
  qqofficial: { appid: 'clientId' },
};

/** 敏感字段识别：命中即打 secret 标记（对外只回显占位符，明文永不外泄）。 */
const SENSITIVE_RE = /(token|secret|password|passwd|key)/i;
/** 关键词类字段含 "key" 但不是凭据（如 bridge_login_success_keyword），不掩码。 */
const NOT_SENSITIVE_RE = /keyword/i;

/** 只读展示项的命名空间（LangBot 的 SYSTEM_FIELD_PREFIX）。 */
const SYSTEM_PREFIX = '__system.';

/**
 * 由本项目原生渠道（钉钉 / 企微 / 个人微信）承载的 LangBot 平台。
 *
 * 这些平台仍然要进生成结果：它们的 supported_events（钉钉 8 项）、supported_apis、
 * platform_specific_apis 是「路由规则能选哪些事件」「有没有菜单发布能力」的唯一来源。
 * 但它们在渠道清单里由本项目的原生渠道（type = dingtalk / wecom / weixin）代表，
 * 不再单列一条重复的渠道——用 nativeCovered 标记区分。
 *
 * 个人微信（openclaw-weixin）在本项目有真实网关（扫码登录 + 长轮询消息运行时），
 * 因此同样由原生渠道承载：type 用本项目的 weixin，别名保留上游的 openclaw-weixin。
 */
const NATIVE_COVERED = new Set(['dingtalk-omni', 'wecombot-omni', 'openclaw-weixin']);

/** 无凭据字段的传输层协议，不是可配置渠道。 */
const SKIP_ADAPTERS = new Set(['websocket']);

/**
 * 旧版适配器在渠道清单里的类型后缀。
 *
 * 旧名（lark / telegram …）同时是新版适配器的兼容别名，存量配置按旧名投递；
 * 旧版条目若沿用旧名就会与别名互相遮蔽，所以统一加后缀区分，
 * label / 图标仍取上游。
 */
const LEGACY_TYPE_SUFFIX = '-legacy';

/**
 * 旧版 source 名 → 新版适配器名（仅改名、无 omni 后缀的特例）。
 * 只对「非旧版」的 source 生效；旧版适配器（spec.legacy）有自己的平台身份。
 */
const SOURCE_ALIAS_TARGET = { aiocqhttp: 'onebot-v11' };

/**
 * 遗留别名：上游已删掉旧版 source 文件，但历史配置仍按这些名字投递，
 * 因此别名要手工留在新适配器上。
 */
const LEGACY_ALIASES = {
  'whatsapp-omni': ['whatsapp'],
  'zalo-omni': ['zalo'],
};

/** 已被其它渠道类型占用的名字：不作为别名，避免渠道查找命中错对象。 */
const RESERVED_TYPE_NAMES = new Set([
  'dingtalk', 'wecom', 'wecombot', 'feishu', 'dingtalk-omni', 'wecombot-omni',
  // 个人微信由本项目的原生渠道 weixin 承载，上游名 openclaw-weixin 作为别名保留。
  'weixin', 'openclaw-weixin',
]);

/** 取多语言对象里的简体中文，回落英文。 */
function pickI18n(value) {
  if (value == null) return '';
  if (typeof value === 'string') return value;
  return value.zh_Hans || value.zh_Hant || value.en_US || value.ja_JP || '';
}

/**
 * 解析 LangBot proactive.py 的 _CATALOG 字典字面量。
 *
 * 难点：Python 字面量不是 JSON——键/值用单引号、None/True/False、相邻字符串
 * 跨行隐式拼接（'a' 'b' → 'ab'）。CI 是纯 Node 环境（只有参考仓源码，无 Python
 * 解释器），所以这里写一个支持上述语法的最小 tokenizer + 递归下降解析器，只读取
 * 目录数据，不执行任何 Python 代码。
 */
class PyLiteralParser {
  constructor(src) {
    this.src = src;
    this.pos = 0;
  }

  /** 跳过空白与 # 注释。 */
  skip() {
    while (this.pos < this.src.length) {
      const c = this.src[this.pos];
      if (/\s/.test(c)) { this.pos += 1; continue; }
      if (c === '#') {
        while (this.pos < this.src.length && this.src[this.pos] !== '\n') this.pos += 1;
        continue;
      }
      break;
    }
  }

  /** 读一个字符串字面量；相邻字面量（含跨行）按 Python 规则拼接。 */
  string(quote) {
    const readOne = (q) => {
      this.pos += 1; // 开引号
      let out = '';
      while (this.pos < this.src.length) {
        const c = this.src[this.pos];
        if (c === q) { this.pos += 1; return out; }
        if (c === '\\') {
          const n = this.src[this.pos + 1];
          const map = { n: '\n', r: '\r', t: '\t', "'": "'", '"': '"', '\\': '\\' };
          out += map[n] ?? `\\${n}`;
          this.pos += 2;
          continue;
        }
        out += c;
        this.pos += 1;
      }
      throw new Error('proactive.py 字符串未闭合');
    };
    let result = readOne(quote);
    // 相邻字符串隐式拼接：Python 允许 'a' "b" 异型引号跨行拼接（避开内容里的撇号）。
    while (true) {
      const save = this.pos;
      this.skip();
      const next = this.src[this.pos];
      if (next === "'" || next === '"') result += readOne(next);
      else { this.pos = save; break; }
    }
    return result;
  }

  value() {
    this.skip();
    const c = this.src[this.pos];
    if (c === '{') return this.dict();
    if (c === '[') return this.list();
    if (c === "'" || c === '"') return this.string(c);
    // None / True / False / 数字
    const m = /^[A-Za-z0-9_.-]+/.exec(this.src.slice(this.pos));
    if (!m) throw new Error(`proactive.py 无法解析的位置：${this.pos}`);
    this.pos += m[0].length;
    if (m[0] === 'None') return null;
    if (m[0] === 'True') return true;
    if (m[0] === 'False') return false;
    return /^-?\d/.test(m[0]) ? Number(m[0]) : m[0];
  }

  dict() {
    this.pos += 1; // {
    const out = {};
    while (true) {
      this.skip();
      if (this.src[this.pos] === '}') { this.pos += 1; return out; }
      const key = this.value();
      this.skip();
      if (this.src[this.pos] !== ':') throw new Error(`proactive.py 字典缺少冒号：${this.pos}`);
      this.pos += 1;
      out[key] = this.value();
      this.skip();
      if (this.src[this.pos] === ',') this.pos += 1;
    }
  }

  list() {
    this.pos += 1; // [
    const out = [];
    while (true) {
      this.skip();
      if (this.src[this.pos] === ']') { this.pos += 1; return out; }
      out.push(this.value());
      this.skip();
      if (this.src[this.pos] === ',') this.pos += 1;
    }
  }
}

/** 读取 proactive.py 的 _CATALOG / CHECKED / _ALIASES；文件缺失时返回 null（对齐 --check 的宽松策略）。 */
function readProactiveCatalog() {
  if (!fs.existsSync(PROACTIVE_FILE)) return null;
  const src = fs.readFileSync(PROACTIVE_FILE, 'utf8');
  const catalogAt = src.indexOf('_CATALOG');
  const braceAt = src.indexOf('{', catalogAt);
  if (catalogAt < 0 || braceAt < 0) return null;
  const catalog = new PyLiteralParser(src.slice(braceAt)).dict();
  const checked = /CHECKED\s*=\s*'([^']+)'/.exec(src)?.[1];
  const aliasesAt = src.indexOf('_ALIASES');
  const aliasesBrace = aliasesAt >= 0 ? src.indexOf('{', aliasesAt) : -1;
  const aliases = aliasesBrace >= 0 ? new PyLiteralParser(src.slice(aliasesBrace)).dict() : {};
  return { catalog, checked, aliases };
}

/** proactive 中文文案：多语言对象取 zh_Hans，回落 en_US。 */
function pickProactiveNote(raw) {
  return pickI18n(raw);
}

/** LangBot show_if / disable_if → 本项目 showIf / disableIf。 */
function pickCondition(raw) {
  if (!raw || !raw.field) return undefined;
  return {
    field: raw.field,
    operator: raw.operator || 'eq',
    value: raw.value,
  };
}

/** 读取一个定义文件（manifest.yaml 或 source yaml）。 */
function readDefinition(file) {
  const doc = YAML.parse(fs.readFileSync(file, 'utf8'));
  const name = doc?.metadata?.name;
  if (!name) return null;
  const spec = doc?.spec || {};
  return {
    name,
    label: pickI18n(doc?.metadata?.label) || name,
    description: pickI18n(doc?.metadata?.description),
    icon: doc?.metadata?.icon || undefined,
    categories: Array.isArray(spec.categories) ? spec.categories : [],
    helpLinks: pickHelpLinks(spec.help_links),
    fields: Array.isArray(spec.config) ? spec.config : [],
    // 平台能力：路由规则的事件选择器、平台 API 面板、旧版适配器分组都依赖这些字段。
    supportedEvents: Array.isArray(spec.supported_events) ? spec.supported_events.map(String) : undefined,
    supportedApis: pickSupportedApis(spec.supported_apis),
    platformSpecificApis: pickPlatformSpecificApis(spec.platform_specific_apis),
    legacy: spec.legacy === true ? true : undefined,
    communityMaintained: spec.community_maintained === true ? true : undefined,
  };
}

/** supported_apis：{ required: [...], optional: [...] }（旧版 source 未声明）。 */
function pickSupportedApis(raw) {
  if (!raw || typeof raw !== 'object') return undefined;
  const required = Array.isArray(raw.required) ? raw.required.map(String) : [];
  const optional = Array.isArray(raw.optional) ? raw.optional.map(String) : [];
  if (!required.length && !optional.length) return undefined;
  return { required, optional };
}

/** platform_specific_apis：[{ action, description }]，用于平台特有 API 面板。 */
function pickPlatformSpecificApis(raw) {
  if (!Array.isArray(raw) || !raw.length) return undefined;
  const list = raw
    .map((o) => ({ action: String(o?.action || ''), description: pickI18n(o?.description) }))
    .filter((o) => o.action);
  return list.length ? list : undefined;
}

/** 平台/字段级帮助链接：只留中英文。 */
function pickHelpLinks(raw) {
  if (!raw || typeof raw !== 'object') return undefined;
  const links = {};
  if (raw.zh) links.zh = raw.zh;
  if (raw.en) links.en = raw.en;
  return Object.keys(links).length ? links : undefined;
}

/** 收集 adapters/ 与 sources/ 下的全部定义文件。 */
function collectDefinitions() {
  const adapters = [];
  const adaptersDir = path.join(LANGBOT_PLATFORM_DIR, 'adapters');
  if (fs.existsSync(adaptersDir)) {
    for (const dir of fs.readdirSync(adaptersDir).sort()) {
      const file = path.join(adaptersDir, dir, 'manifest.yaml');
      if (fs.existsSync(file)) adapters.push(file);
    }
  }
  const sources = [];
  const sourcesDir = path.join(LANGBOT_PLATFORM_DIR, 'sources');
  if (fs.existsSync(sourcesDir)) {
    for (const file of fs.readdirSync(sourcesDir).sort()) {
      // sources/legacy 是已废弃适配器，不进目录；sources/README.md 等非 yaml 也跳过。
      if (!file.endsWith('.yaml')) continue;
      sources.push(path.join(sourcesDir, file));
    }
  }
  return { adapters, sources };
}

/** 把 LangBot 的一个 config 条目转成本项目的字段定义。 */
function convertField(raw, platform) {
  const langbotName = String(raw.name || '');
  const type = TYPE_MAP[String(raw.type || 'unknown')] || 'unknown';
  const compat = KEY_COMPAT[platform] || {};
  const key = compat[langbotName] ?? langbotName;
  const field = {
    key,
    label: pickI18n(raw.label) || langbotName,
    type,
  };

  if (langbotName !== field.key) field.langbotKey = langbotName;
  if (raw.required) field.required = true;
  if (raw.description) field.description = pickI18n(raw.description);
  if (raw.default !== undefined && raw.default !== null && raw.default !== '') {
    field.default = raw.default;
  }
  if (Array.isArray(raw.options) && raw.options.length) {
    field.options = raw.options.map((o) => ({
      value: o.name ?? o.value,
      label: pickI18n(o.label) || String(o.name ?? o.value),
    }));
  }
  if (raw.allow_custom) field.allowCustom = true;
  if (raw.show_if) field.showIf = pickCondition(raw.show_if);
  if (raw.disable_if) field.disableIf = pickCondition(raw.disable_if);
  if (raw.disabled_tooltip) field.disabledTooltip = pickI18n(raw.disabled_tooltip);
  if (raw.login_platform) field.loginPlatform = String(raw.login_platform);
  const helpLinks = pickHelpLinks(raw.help_links);
  if (helpLinks) field.helpLinks = helpLinks;
  if (raw.url) field.url = raw.url;
  if (raw.download_filename) field.downloadFilename = raw.download_filename;
  if (raw.accept) field.accept = raw.accept;
  // __system.* 是只读展示项：不进配置，只展示（值由运行时上下文提供）
  if (langbotName.startsWith(SYSTEM_PREFIX)) field.readonly = true;
  // 敏感字段：上游大多不标 secret，但本项目要求凭据明文永不回显。
  else if (SENSITIVE_RE.test(langbotName) && !NOT_SENSITIVE_RE.test(langbotName)) {
    field.secret = true;
  }

  return field;
}

/**
 * 组装最终目录。
 *
 * 规则（对齐 LangBot 的适配器清单）：
 *  1. adapters/（新版 omni 适配器）是目录主体；
 *  2. sources/ 里 spec.legacy = true 的旧版适配器是**独立平台**——LangBot 在
 *     「旧版适配器」折叠分组里单列一条，本项目同样单列（带「过时」标记）；
 *  3. sources/ 里非旧版、且与某个 omni 适配器同平台的，退化为该适配器的别名；
 *  4. 其余 source 是独立平台，直接进目录。
 */
function buildCatalog() {
  const { adapters, sources } = collectDefinitions();
  const adapterDefs = new Map();
  for (const file of adapters) {
    const def = readDefinition(file);
    if (def) adapterDefs.set(def.name, def);
  }
  const sourceDefs = new Map();
  for (const file of sources) {
    const def = readDefinition(file);
    if (def && !adapterDefs.has(def.name)) sourceDefs.set(def.name, def);
  }

  /** 适配器名的小写索引：sources/line.yaml 的名字是 'LINE'，大小写不一致。 */
  const adapterByLower = new Map();
  for (const name of adapterDefs.keys()) adapterByLower.set(name.toLowerCase(), name);

  /**
   * 本项目最终的渠道 type 全集。
   *
   * 别名不能与其中任何一个同名：渠道查找（先看 type、再看 aliases）命中同名别名会拿到错对象。
   * RESERVED_TYPE_NAMES（本项目原生渠道 / 保留名）同样不能当别名。
   */
  const typeNames = new Set(RESERVED_TYPE_NAMES);
  for (const name of adapterDefs.keys()) typeNames.add(name);
  for (const [name, def] of sourceDefs) {
    if (def.legacy) {
      // 与原生渠道 / 保留名冲突的旧版 source 不进目录（见下方 platforms 的组装）。
      if (RESERVED_TYPE_NAMES.has(name.toLowerCase())) continue;
      typeNames.add(`${name}${LEGACY_TYPE_SUFFIX}`);
    } else if (!adapterByLower.has(`${name}-omni`.toLowerCase()) && !SOURCE_ALIAS_TARGET[name]) {
      typeNames.add(name);
    }
  }

  /** 平台名 → 别名列表（旧版 source 名）。 */
  const aliasOf = new Map();
  const addAlias = (platform, alias) => {
    if (!platform) return;
    // 上游旧名一律记小写形式（历史配置按小写存，如 sources/line.yaml 的 'LINE' → 'line'）。
    // 上游原始写法也可能是大写（目前只有 LINE 这一例）：渠道查找是大小写敏感的，
    // 原始形式也要认领，否则 adapter='LINE' 的存量配置解析不到任何渠道，
    // DTO 的 @IsIn(CHANNEL_TYPES) 会直接把它拒掉。
    for (const name of new Set([alias.toLowerCase(), alias])) {
      if (typeNames.has(name)) continue;
      const list = aliasOf.get(platform) || [];
      if (!list.includes(name)) list.push(name);
      aliasOf.set(platform, list);
    }
  };

  for (const [name, def] of sourceDefs) {
    // 旧版 source 名继续留作新版适配器的兼容别名：存量配置按旧名投递，
    // 解析结果不能因为「旧版条目单列一条」而改变。
    const omni = adapterByLower.get(`${name}-omni`.toLowerCase());
    if (omni) addAlias(omni, name);
    else if (SOURCE_ALIAS_TARGET[name]) addAlias(SOURCE_ALIAS_TARGET[name], name);
  }
  for (const [platform, aliases] of Object.entries(LEGACY_ALIASES)) {
    for (const alias of aliases) addAlias(platform, alias);
  }

  const platforms = [];
  for (const [name, def] of adapterDefs) {
    if (SKIP_ADAPTERS.has(name)) continue;
    platforms.push({
      def,
      aliases: aliasOf.get(name) || [],
      nativeCovered: NATIVE_COVERED.has(name),
    });
  }
  for (const [name, def] of sourceDefs) {
    if (def.legacy) {
      // 旧版适配器单列一条（LangBot 在「旧版适配器」折叠分组里展示）。
      // 平台名与本项目原生渠道 / 保留名冲突的跳过：
      // 那些名字已被原生渠道占用，再列一条会出现两个同名渠道。
      if (RESERVED_TYPE_NAMES.has(name.toLowerCase())) continue;
      platforms.push({
        def,
        // 旧名是新版适配器的兼容别名（存量配置按旧名投递），旧版条目另起一个类型名，
        // 否则两版会互相遮蔽：选旧版保存后又被解析回新版。
        type: `${name}${LEGACY_TYPE_SUFFIX}`,
        langbotName: name,
        aliases: [],
        nativeCovered: false,
      });
      continue;
    }
    // 已有 omni 对应（同平台旧版名）的 source 不单独进目录。
    if (adapterByLower.has(`${name}-omni`.toLowerCase())) continue;
    if (SOURCE_ALIAS_TARGET[name]) continue;
    // source 形态的平台同样可能由本项目的原生渠道承载（如个人微信 openclaw-weixin）。
    platforms.push({
      def,
      aliases: aliasOf.get(name) || [],
      nativeCovered: NATIVE_COVERED.has(name),
    });
  }
  platforms.sort((a, b) => a.def.name.localeCompare(b.def.name));
  return platforms;
}

/** 复刻 LangBot proactive.platform_key：去 -omni/-eba 后缀，再查 _ALIASES。 */
function proactiveKey(adapter, aliases) {
  if (!adapter) return null;
  let name = adapter;
  for (const suffix of ['-omni', '-eba']) {
    if (name.endsWith(suffix)) name = name.slice(0, -suffix.length);
  }
  return aliases[name] || name;
}

function render(platforms) {
  const proactive = readProactiveCatalog();
  const payload = {};
  for (const { def, aliases, nativeCovered, type, langbotName } of platforms) {
    const key = type || def.name;
    // 主动消息提示（对齐 LangBot botmgr.get_available_adapters_info 注入 spec.proactive）。
    // 本项目无 i18n，notes 只取简体中文；level=unknown 的条目不输出。
    let proactiveInfo;
    if (proactive) {
      const pkey = proactiveKey(def.name, proactive.aliases) || proactiveKey(langbotName, proactive.aliases);
      const entry = pkey && proactive.catalog[pkey];
      if (entry && entry.level !== 'unknown') {
        proactiveInfo = {
          level: entry.level,
          notes: (entry.notes || []).map(pickProactiveNote).filter(Boolean),
          source: entry.source || undefined,
          checked: entry.checked || proactive.checked,
        };
      }
    }
    payload[key] = {
      label: def.label,
      description: def.description,
      icon: def.icon,
      categories: def.categories,
      helpLinks: def.helpLinks,
      aliases,
      // 旧版条目指向的上游平台名（图标、文档都按它取）。
      langbotName: langbotName || undefined,
      supportedEvents: def.supportedEvents,
      supportedApis: def.supportedApis,
      platformSpecificApis: def.platformSpecificApis,
      proactive: proactiveInfo,
      legacy: def.legacy,
      communityMaintained: def.communityMaintained,
      nativeCovered: nativeCovered || undefined,
      fields: def.fields.map((raw) => convertField(raw, def.name)),
    };
  }
  const body = JSON.stringify(payload, null, 2)
    .split('\n')
    .map((line) => (line.startsWith('  ') ? line : `  ${line}`))
    .join('\n');
  return `/**
 * LangBot 渠道定义（平台元数据 + 凭据字段）—— 自动生成，请勿手工编辑。
 *
 * 生成器：apps/api/scripts/gen-langbot-fields.mjs
 * 源：.langbot-reference/src/langbot/pkg/platform/{adapters/*\\/manifest.yaml,sources/*.yaml}
 *
 * type 保留 LangBot 原始语义；key 为本项目配置键（原始名见 langbotKey）。
 * 产品决策（是否支持 / 是否可选 / 能力标签）不在本文件，见 langbot-adapters.ts。
 */
import type { CredentialFieldDef } from './channel-manifest.js';

export interface LangBotPlatformDef {
  label: string;
  description: string;
  icon?: string;
  categories: string[];
  helpLinks?: { zh?: string; en?: string };
  /** 旧版 source 名等兼容别名。 */
  aliases: string[];
  /** 旧版条目指向的上游平台名（图标、文档按它取）。 */
  langbotName?: string;
  /** 该平台支持的事件：路由规则的事件选择器数据源。 */
  supportedEvents?: string[];
  /** 通用 API 能力（对齐 LangBot spec.supported_apis）。 */
  supportedApis?: { required: string[]; optional: string[] };
  /** 平台特有 API（对齐 LangBot spec.platform_specific_apis）。 */
  platformSpecificApis?: Array<{ action: string; description?: string }>;
  /**
   * 机器人能否主动发消息（对齐 LangBot proactive_info，注入到 spec.proactive）。
   * level=yes 显示「允许」；limited 显示限制说明；unknown/缺失不显示。
   * notes 已取简体中文；checked 为官方规则核对日期；source 为规则来源链接。
   */
  proactive?: { level: string; notes: string[]; source?: string; checked?: string };
  /** 旧版适配器：前端归入「旧版适配器」折叠分组。 */
  legacy?: boolean;
  /** 社区维护适配器。 */
  communityMaintained?: boolean;
  /**
   * 由本项目原生渠道承载的平台（钉钉 / 企微）：渠道清单里不再单列一条，
   * 但 supportedEvents 等平台能力仍以本条为准。
   */
  nativeCovered?: boolean;
  fields: CredentialFieldDef[];
}

export const LANGBOT_PLATFORMS: Record<string, LangBotPlatformDef> = ${body};
`;
}

const platforms = buildCatalog();
const content = render(platforms);

if (process.argv.includes('--check')) {
  if (!fs.existsSync(LANGBOT_PLATFORM_DIR)) {
    // 没拉 LangBot 源码时无法比对：提示后放行，避免在没有参考仓的环境里误报失败。
    console.log('⏭ 跳过：未找到 LangBot 源码（.langbot-reference），无法校验字段同步');
    process.exit(0);
  }
  const current = fs.existsSync(OUT_FILE) ? fs.readFileSync(OUT_FILE, 'utf8') : '';
  if (current !== content) {
    console.error('❌ langbot-adapters.generated.ts 与 LangBot 源码不同步，请运行：pnpm gen:langbot');
    process.exit(1);
  }
  console.log('✅ 与 LangBot 源码同步');
} else {
  fs.writeFileSync(OUT_FILE, content, 'utf8');
  const fieldCount = platforms.reduce((n, p) => n + p.def.fields.length, 0);
  console.log(
    `已生成 ${path.relative(REPO_ROOT, OUT_FILE)}：${platforms.length} 个平台 / ${fieldCount} 个字段`,
  );
  console.log(`平台：${platforms.map((p) => p.type || p.def.name).join(', ')}`);
}
