import { Injectable, Logger } from '@nestjs/common';
import { ConfigService as NestConfigService } from '@nestjs/config';
import { randomUUID } from 'node:crypto';
import * as fs from 'fs';
import * as path from 'path';
import { isChannelType } from './channel.interface.js';
import { channelManifest, isDisplayField } from './channel-manifest.js';
import { BOT_MANIFEST } from './bots.manifest.js';
import {
  normalizeCommandSettings, normalizeEventBindings,
} from './bot-config.normalize.js';
import {
  type MessagePolicy, mergePolicy, neutralPolicy, normalizeMessagePolicy, normalizePolicyPatch,
  policyAdmitsAll,
} from './bot-message-policy.js';
import {
  flatToMessagePolicy, isFlatPolicyShape, messagePolicyToFlat,
} from './bot-policy-legacy.js';
import { evaluateBinding, matchBinding, type RouteEventContext } from './bot-route-match.js';
import { normalizeCustomMenu } from './bot-wxoa-menu.js';
import { normalizePipelineConfig, defaultPipelineConfig } from './bot-pipeline-config.js';
import {
  newSecret, newToken, type PushTargetType, type SessionPushWebhook,
} from './bot-push-webhook.js';
import {
  BotConsoleData, BotPolicy, DEFAULT_BOT_POLICY, DEFAULT_LLM_SETTINGS, DEFAULT_REQUESTER,
  LLM_REQUESTERS, LlmRequester, LlmSettings,
  ConsoleDocument, ConsoleExtension, ConsoleKnowledge, ConsoleModel, ConsoleProvider,
  BotAdapterConfig, BotCommandSettings, BotDefinition, BotDefinitionView, EventBinding,
  DEFAULT_COMMAND_SETTINGS, BUILTIN_COMMANDS, defaultEventBindings,
} from './bot-console.types.js';

/** 凭据回显占位符：编辑时原样提交即表示「保留已保存的 secret」。 */
export const SECRET_MASK = '******';

/** 渠道类型归一：老数据空值/undefined → dingtalk；LangBot 别名 → 本项目渠道。 */
export function normalizeChannelType(t?: string): string {
  const key = t && t.trim() ? t.trim() : 'dingtalk';
  return channelManifest(key)?.type || key;
}

/**
 * 清单里的内置字段：走 adapter_config 的固定槽位，不进 extra。
 * （clientId/secret 是凭据主键；aiCardTyping 是打字效果开关。）
 */
const BUILTIN_FIELD_KEYS = new Set(['clientId', 'secret', 'aiCardTyping']);

/** 新建 bot 的动态字段白名单归一：只保留清单声明的非内置字段，值统一存字符串。 */
function normalizeAdapterExtra(
  manifest: ReturnType<typeof channelManifest>,
  input?: Record<string, unknown>,
): Record<string, string> {
  const extra: Record<string, string> = {};
  if (!manifest || !input || typeof input !== 'object' || Array.isArray(input)) return extra;
  const allowed = new Set(
    manifest.credentialFields
      // 展示型字段（扫码入口 / webhook 地址 / 只读系统项）不是凭据，不落配置。
      .filter((f) => !BUILTIN_FIELD_KEYS.has(f.key) && !isDisplayField(f))
      .map((f) => f.key),
  );
  for (const [key, raw] of Object.entries(input)) {
    if (!allowed.has(key) || raw === undefined || raw === null) continue;
    if (typeof raw === 'string') extra[key] = raw.trim();
    else if (typeof raw === 'boolean' || typeof raw === 'number') extra[key] = String(raw);
    else if (Array.isArray(raw)) extra[key] = raw.map(String).join(',');
  }
  return extra;
}

/**
 * 对外视图的 extra 脱敏：清单标记 secret 的字段只回显占位符，明文永不外泄。
 * 内置 secret 槽位由 hasSecret/secretMask 单独表达，不在此处理。
 */
function maskAdapterExtra(
  manifest: ReturnType<typeof channelManifest>,
  extra?: Record<string, string>,
): Record<string, string> {
  const out: Record<string, string> = { ...(extra || {}) };
  if (!manifest) return out;
  for (const f of manifest.credentialFields) {
    if (f.secret && BUILTIN_FIELD_KEYS.has(f.key)) continue;
    if (!f.secret) continue;
    if (out[f.key]) out[f.key] = SECRET_MASK;
  }
  return out;
}

/**
 * 合并动态字段：按清单白名单过滤，并还原 secret 占位符。
 * 前端提交 ****** 表示「保留原值」，避免编辑其它字段时把密钥清成占位符。
 */
function mergeAdapterExtra(
  manifest: ReturnType<typeof channelManifest>,
  oldExtra: Record<string, string> | undefined,
  input?: Record<string, unknown>,
): Record<string, string> {
  const next = normalizeAdapterExtra(manifest, input);
  if (!manifest) return next;
  for (const f of manifest.credentialFields) {
    if (!f.secret || BUILTIN_FIELD_KEYS.has(f.key)) continue;
    const incoming = next[f.key];
    if (incoming === SECRET_MASK || incoming === '') {
      const old = oldExtra?.[f.key];
      if (old) next[f.key] = old;
      else delete next[f.key];
    }
  }
  return next;
}

/** 渠道是否具备 AI 卡片流式打字能力（决定 aiCardTyping 能否配置与生效）。 */
export function supportsStreamTyping(t?: string): boolean {
  return !!channelManifest(normalizeChannelType(t))?.capabilities.includes('stream');
}

/** 单个实例的运行时覆盖配置（统一收敛到 bot_config.json 的 overrides）。 */
export interface BotOverride {
  enabled?: boolean;
  credentialsRef?: string;
  displayName?: string;
  queryTimeout?: number;
}

/** 磁盘上的历史覆盖结构：aiCardTyping 是待迁移字段，启动后由 migrateTypingToGroups 删除。 */
interface OverrideOnDisk extends BotOverride {
  aiCardTyping?: boolean;
}

/** 一组机器人应用凭据（含明文 secret，仅落盘/内存，对外脱敏）。 */
export interface CredentialGroup {
  id: string;
  label: string;
  /** 钉钉 AppKey / 企微 BotID / 飞书 AppID。 */
  clientId: string;
  /** 钉钉 AppSecret / 企微长连接 Secret / 飞书 AppSecret。 */
  secret: string;
  enabled: boolean;
  type?: string;
  extra?: Record<string, string>;
  /** 钉钉 AI 卡片逐字动画开关；仅具备 stream 能力的渠道可配置，缺省开启。 */
  aiCardTyping?: boolean;
}

/** 凭据分组脱敏视图（前端展示，secret 不外泄）。 */
export interface CredentialGroupView {
  id: string;
  label: string;
  clientId: string;
  hasSecret: boolean;
  /** 编辑表单预填值；有 secret 时固定为 SECRET_MASK。 */
  secretMask: string;
  enabled: boolean;
  type: string;
  extra: Record<string, string>;
  /** 该渠道支持 AI 卡片打字效果时的当前开关；不支持的渠道恒为 false。 */
  aiCardTyping: boolean;
}

interface BotConfigFile {
  version?: number;
  /** v3：Bot 定义数组（对齐 LangBot Bot 实体，secret 内嵌 adapter_config）。 */
  bots?: BotDefinition[];
  credentials?: CredentialGroup[];
  overrides?: Record<string, OverrideOnDisk>;
  // 历史单组字段，读取时迁移为 dingtalk:default
  dingClientId?: string;
  dingClientSecret?: string;
  botEnabled?: boolean;
  /** 兼容视图：v2 遗留的全局消息策略，迁移时复制到各 bot.message_policy。 */
  policy?: Partial<BotPolicy> | MessagePolicy;
  /** 控制台管理面清单：供应商/模型/知识库/扩展。 */
  console?: Partial<BotConsoleData>;
}

/**
 * 诊断步骤的一行文案（对齐 LangBot `_format_diagnostic_step`）。
 */
function formatDiagnosticStep(step: Record<string, unknown>): string {
  const name = String(step.step || 'diagnostic');
  const reason = String(step.reason || step.failure_code || '未给出原因');
  if (name === 'evaluate_binding') {
    const order = typeof step.order === 'number' ? step.order : 0;
    const label = `第 ${order + 1} 条路由`;
    const pattern = String(step.event_pattern || '*');
    if (step.selected) return `${label}（${pattern}）已选中：${reason}`;
    if (step.matched) return `${label}（${pattern}）已命中：${reason}`;
    return `${label}（${pattern}）已跳过：${reason}`;
  }
  return reason;
}

/**
 * 统一配置仓库（单一真相源）。
 *
 * 原实现把「凭据分组」与「实例覆盖」分散在两个 JSON 文件，任一处写失败都会
 * 造成状态漂移。本服务合并为 <PROJECT_ROOT>/apps/api/config/bot_config.json：
 *  - version=2 结构：{ version, botEnabled, credentials[], overrides{} }
 *  - 启动时把旧 runtime/bot_manifest.json 的 overrides 与旧单组字段一次性迁移进来
 *  - secret 默认脱敏，提交 ****** 时用旧值恢复（避免编辑其他字段时误清空/泄露密钥）
 *  - 凭据渠道由 Manifest 校验，未实现的渠道拒绝保存，消除「配置后静默无连接」
 */
@Injectable()
export class BotConfigService {
  private readonly logger = new Logger(BotConfigService.name);
  private readonly file: string;
  private readonly legacyRuntimeFile: string;
  private config: BotConfigFile;

  constructor(private readonly nest: NestConfigService) {
    const root = path.resolve(
      this.nest.get<string>('PROJECT_ROOT') || path.resolve(process.cwd(), '..'),
    );
    this.file = path.join(root, 'apps', 'api', 'config', 'bot_config.json');
    this.legacyRuntimeFile = path.join(root, 'apps', 'api', 'runtime', 'bot_manifest.json');
    this.config = this.load();
  }

  private readFile(): BotConfigFile {
    try {
      return (JSON.parse(fs.readFileSync(this.file, 'utf-8')) || {}) as BotConfigFile;
    } catch {
      return {};
    }
  }

  private writeFile(obj: BotConfigFile): void {
    const tmp = `${this.file}.tmp`;
    fs.mkdirSync(path.dirname(this.file), { recursive: true });
    fs.writeFileSync(tmp, JSON.stringify({ version: 3, ...obj }, null, 2), 'utf-8');
    fs.renameSync(tmp, this.file);
  }

  /** 读取并迁移历史数据（单组凭据、独立 runtime overrides 文件）。 */
  private load(): BotConfigFile {
    const f = this.readFile();
    let changed = false;

    if (!Array.isArray(f.credentials) || !f.credentials.length) {
      if (f.dingClientId || f.dingClientSecret) {
        f.credentials = [{
          id: 'dingtalk:default',
          label: '默认',
          clientId: f.dingClientId || '',
          secret: f.dingClientSecret || '',
          enabled: true,
          type: 'dingtalk',
        }];
        delete f.dingClientId;
        delete f.dingClientSecret;
        changed = true;
      }
    }

    if (!f.overrides || typeof f.overrides !== 'object') {
      const legacy = this.readLegacyOverrides();
      if (Object.keys(legacy).length) {
        f.overrides = legacy;
        changed = true;
      }
    }
    // 兼容更早版本 { [botId]: boolean } 的覆盖写法。
    if (f.overrides && typeof f.overrides === 'object') {
      for (const [k, v] of Object.entries(f.overrides)) {
        if (typeof v === 'boolean') {
          f.overrides[k] = { enabled: v };
          changed = true;
        }
      }
    }
    if (this.migrateTypingToGroups(f)) changed = true;

    // v2 → v3：把清单 bot + override + 凭据分组组装成 bots[]，secret 内嵌 adapter_config。
    // version=3 且 bots 为空是「用户删光了 bot」，不能再迁移一次把已删除实例复活。
    if (!Array.isArray(f.bots) || (!f.bots.length && Number(f.version || 0) < 3)) {
      f.bots = this.migrateToV3Bots(f);
      changed = true;
    }

    if (changed || f.version !== 3) {
      f.version = 3;
      this.writeFile(f);
    }
    return f;
  }

  /**
   * v2 → v3 bots[] 迁移。secret 从凭据分组复制到 bot.adapter_config，
   * enabled 沿用 override / manifest 现值（当前 std-achievement 为 false，原样保留）。
   * 保留 credentials[]/overrides 作为兼容回退，不删除历史数据。
   */
  private migrateToV3Bots(f: BotConfigFile): BotDefinition[] {
    const globalPolicy = normalizeStoredPolicy(f.policy);
    return BOT_MANIFEST.bots.map((m) => {
      const o = f.overrides?.[m.botId] || {};
      const ref = Object.prototype.hasOwnProperty.call(o, 'credentialsRef')
        ? o.credentialsRef
        : m.credentialsRef;
      const group = ref ? f.credentials?.find((g) => g && g.id === ref) : undefined;
      const type = normalizeChannelType(group?.type || m.type);
      const adapterConfig: BotAdapterConfig = {
        clientId: group?.clientId || '',
        secret: group?.secret || '',
        type,
        queryTimeout: typeof o.queryTimeout === 'number' ? o.queryTimeout : undefined,
        ...(supportsStreamTyping(type) ? { aiCardTyping: group?.aiCardTyping !== false } : {}),
        extra: group?.extra || {},
      };
      return {
        id: m.botId,
        name: typeof o.displayName === 'string' && o.displayName.trim() ? o.displayName.trim() : m.displayName,
        description: '',
        adapter: type,
        enable: typeof o.enabled === 'boolean' ? o.enabled : (m.enabled ?? false),
        adapter_config: adapterConfig,
        command_settings: { ...DEFAULT_COMMAND_SETTINGS },
        event_bindings: defaultEventBindings(m.botId, m.displayName),
        message_policy: { ...globalPolicy },
        sensitive_words: [],
      };
    });
  }

  /**
   * 历史实例级 aiCardTyping 迁移到凭据分组（打字效果实际按 ref 生效）。
   * 同一 ref 绑多个实例且取值冲突时以遍历到的第一个为准；无绑定、找不到分组或
   * 渠道不支持 stream 时丢弃旧值，回落该渠道默认（开启）。
   */
  private migrateTypingToGroups(f: BotConfigFile): boolean {
    if (!f.overrides || !Array.isArray(f.credentials)) return false;
    let changed = false;
    for (const [botId, o] of Object.entries(f.overrides)) {
      if (!o || typeof o.aiCardTyping !== 'boolean') continue;
      const ref = Object.prototype.hasOwnProperty.call(o, 'credentialsRef')
        ? o.credentialsRef
        : BOT_MANIFEST.bots.find((b) => b.botId === botId)?.credentialsRef;
      const group = ref ? f.credentials.find((g) => g.id === ref) : undefined;
      if (group && supportsStreamTyping(group.type) && group.aiCardTyping == null) {
        group.aiCardTyping = o.aiCardTyping;
      }
      delete o.aiCardTyping;
      changed = true;
    }
    return changed;
  }

  /** 兼容旧版 { [botId]: boolean | object } 的运行时覆盖文件。 */
  private readLegacyOverrides(): Record<string, OverrideOnDisk> {
    try {
      const obj = JSON.parse(fs.readFileSync(this.legacyRuntimeFile, 'utf-8')) || {};
      const raw = (obj.overrides && typeof obj.overrides === 'object' ? obj.overrides : {}) as Record<string, unknown>;
      const out: Record<string, OverrideOnDisk> = {};
      for (const [k, v] of Object.entries(raw)) {
        if (typeof v === 'boolean') {
          out[k] = { enabled: v };
          continue;
        }
        if (v && typeof v === 'object') {
          const o = v as Record<string, unknown>;
          const entry: OverrideOnDisk = {};
          if (typeof o.enabled === 'boolean') entry.enabled = o.enabled;
          if (typeof o.credentialsRef === 'string') entry.credentialsRef = o.credentialsRef;
          if (typeof o.displayName === 'string' && o.displayName.trim()) entry.displayName = o.displayName.trim();
          if (typeof o.queryTimeout === 'number') entry.queryTimeout = o.queryTimeout;
          // 历史实例级打字开关：保留待迁移，由 load() 转到凭据分组后删除。
          if (typeof o.aiCardTyping === 'boolean') entry.aiCardTyping = o.aiCardTyping;
          out[k] = entry;
        }
      }
      return out;
    } catch {
      return {};
    }
  }

  private mutate(fn: (config: BotConfigFile) => void): void {
    // 重新读取磁盘，避免多请求连续写入时覆盖彼此的字段。
    this.config = this.readFile();
    fn(this.config);
    this.config.version = 3;
    this.writeFile(this.config);
  }

  /* ── 实例覆盖（供 BotManifestService 委托） ──────────────── */

  getOverride(botId: string): BotOverride {
    return { ...(this.config.overrides?.[botId] || {}) };
  }

  /** patch 中值为 undefined 的键会被删除（用于恢复默认值）。 */
  setOverride(botId: string, patch: BotOverride): void {
    this.mutate((f) => {
      const overrides = f.overrides || (f.overrides = {});
      const next: BotOverride = { ...(overrides[botId] || {}) };
      for (const [k, v] of Object.entries(patch)) {
        if (v === undefined) delete next[k as keyof BotOverride];
        else (next as Record<string, unknown>)[k] = v;
      }
      overrides[botId] = next;
    });
  }

  /* ── 凭据分组 ─────────────────────────────────────────────── */

  private readGroups(): CredentialGroup[] {
    if (Array.isArray(this.config.credentials) && this.config.credentials.length) {
      return this.config.credentials.filter((g) => g && typeof g.id === 'string');
    }
    // 文件无凭据时回落 .env（兼容旧部署约定，不写盘以免把密钥复制到配置文件）。
    const envId = (this.nest.get<string>('DING_CLIENT_ID') || '').trim();
    const envSecret = (this.nest.get<string>('DING_CLIENT_SECRET') || '').trim();
    if (envId || envSecret) {
      return [{
        id: 'dingtalk:default',
        label: '默认（来自 .env）',
        clientId: envId,
        secret: envSecret,
        enabled: true,
        type: 'dingtalk',
      }];
    }
    return [];
  }

  listGroups(): CredentialGroupView[] {
    return this.readGroups().map((g) => ({
      id: g.id,
      label: g.label,
      clientId: g.clientId,
      hasSecret: !!g.secret,
      secretMask: g.secret ? SECRET_MASK : '',
      enabled: g.enabled,
      type: normalizeChannelType(g.type),
      extra: maskAdapterExtra(channelManifest(normalizeChannelType(g.type)), g.extra),
      aiCardTyping: supportsStreamTyping(g.type) && g.aiCardTyping !== false,
    }));
  }

  channelOfGroup(id: string): string {
    const g = this.getGroup(id);
    return g ? normalizeChannelType(g.type) : 'dingtalk';
  }

  /**
   * 运行时真实凭据（含 secret，仅内部建连使用）。
   * v3：secret 真相源是 bot.adapter_config；通过 override.credentialsRef 关联回凭据 id。
   * 若某 ref 被 bot 内嵌配置覆盖，以 adapter_config 为准；否则回退 credentials[]（兼容旧数据）。
   */
  getGroup(id: string): CredentialGroup | null {
    const bots = Array.isArray(this.config.bots) ? this.config.bots : [];
    for (const b of bots) {
      const ref = this.credentialsRefOf(b.id);
      if (ref !== id || !b.adapter_config) continue;
      const ac = b.adapter_config;
      return {
        id,
        label: b.name,
        clientId: ac.clientId || '',
        secret: ac.secret || '',
        enabled: b.enable,
        type: normalizeChannelType(ac.type || b.adapter),
        extra: ac.extra || {},
        aiCardTyping: ac.aiCardTyping,
      };
    }
    return this.readGroups().find((g) => g.id === id) || null;
  }

  /** bot 的凭据引用（供注册表/分发层判断某个 ref 被哪个 bot 使用）。 */
  credentialsRefOf(botId: string): string | undefined {
    const o = this.config.overrides?.[botId];
    if (o && Object.prototype.hasOwnProperty.call(o, 'credentialsRef')) {
      const r = o.credentialsRef;
      return typeof r === 'string' && r.trim() ? r.trim() : undefined;
    }
    return BOT_MANIFEST.bots.find((b) => b.botId === botId)?.credentialsRef;
  }

  /** ****** 占位或空串都表示沿用旧 secret（LangBot restore_secret_placeholders 思路）。 */
  private restoreSecret(input: string, oldSecret: string | undefined): string {
    if (!input || input === SECRET_MASK) return oldSecret || '';
    return input;
  }

  saveGroups(input: Array<Record<string, unknown>>): CredentialGroupView[] {
    const groups: CredentialGroup[] = [];
    const seen = new Set<string>();
    const existing = this.readGroups();
    for (const g of input || []) {
      const id = typeof g.id === 'string' ? g.id.trim() : '';
      if (!id) throw new Error('凭证ID不能为空');
      if (seen.has(id)) throw new Error('凭证ID重复: ' + id);
      seen.add(id);
      const label = typeof g.label === 'string' && g.label.trim() ? g.label.trim() : id;
      const clientId = typeof g.clientId === 'string' ? g.clientId.trim() : '';
      const secretInput = typeof g.secret === 'string' ? g.secret : '';
      const enabled = g.enabled !== false;
      const typeRaw = typeof g.type === 'string' ? g.type.trim() : '';
      if (typeRaw && !isChannelType(typeRaw)) {
        throw new Error(`不支持的渠道类型: ${typeRaw}`);
      }
      const type = normalizeChannelType(typeRaw || 'dingtalk');
      // 未实现的渠道不允许落盘，否则前端显示「已配置」但网关永不建连。
      if (!channelManifest(type)?.supported) {
        throw new Error(`渠道 ${typeLabelOf(type)} 暂未支持，无法保存凭据`);
      }
      const extra: Record<string, string> = {};
      if (g.extra && typeof g.extra === 'object' && !Array.isArray(g.extra)) {
        for (const [k, v] of Object.entries(g.extra as Record<string, unknown>)) {
          if (typeof v === 'string') extra[k] = v.trim();
        }
      }
      const old = existing.find((x) => x.id === id);
      const secret = this.restoreSecret(secretInput, old?.secret);
      const mergedExtra = Object.keys(extra).length ? extra : old?.extra || {};
      // 打字效果由渠道能力门控：不支持 stream 的渠道既不落盘也不回显该配置。
      const canStream = supportsStreamTyping(type);
      groups.push({
        id, label, clientId, secret, enabled, type, extra: mergedExtra,
        ...(canStream ? { aiCardTyping: g.aiCardTyping !== false } : {}),
      });
    }
    this.mutate((f) => {
      f.credentials = groups;
      delete f.dingClientId;
      delete f.dingClientSecret;
      // v3：凭据内容与 bot.adapter_config 双向同步，secret 真相源保持一致。
      if (Array.isArray(f.bots)) {
        for (const bot of f.bots) {
          const ref = this.credentialsRefOf(bot.id);
          const g = ref ? groups.find((x) => x.id === ref) : undefined;
          if (!g || !bot.adapter_config) continue;
          bot.adapter_config.clientId = g.clientId;
          bot.adapter_config.secret = g.secret;
          bot.adapter_config.type = g.type || bot.adapter_config.type;
          bot.adapter_config.extra = g.extra || {};
          if (supportsStreamTyping(g.type || bot.adapter)) {
            bot.adapter_config.aiCardTyping = g.aiCardTyping !== false;
          }
        }
      }
    });
    this.logger.log(`凭据分组已保存，共 ${groups.length} 组`);
    return this.listGroups();
  }

  /** 兼容旧的单组读取逻辑。 */
  getCredentials(): { clientId: string; clientSecret: string } {
    const groups = this.readGroups();
    const g = groups.find((x) => x.id === 'dingtalk:default') ||
      groups.find((x) => x.enabled && x.clientId && x.secret) || groups[0];
    if (!g) return { clientId: '', clientSecret: '' };
    return { clientId: g.clientId, clientSecret: g.secret };
  }

  /* ── Bot v3 定义（对齐 LangBot Bot 实体） ── */

  /** 内置命令清单（对齐 LangBot catalog.py），供前端渲染系统命令面板。 */
  getBuiltinCommands(): typeof BUILTIN_COMMANDS {
    return BUILTIN_COMMANDS;
  }

  /** 对外视图：secret 脱敏、附带实时连接态（由 controller 注入 connected）。 */
  listBots(): BotDefinitionView[] {
    const bots = Array.isArray(this.config.bots) ? this.config.bots : [];
    return bots.map((b) => this.toBotView(b));
  }

  getBot(id: string): BotDefinitionView | null {
    const b = (this.config.bots || []).find((x) => x.id === id);
    return b ? this.toBotView(b) : null;
  }

  /** 内部：取含 secret 的完整定义（网关/迁移使用）。 */
  getBotRaw(id: string): BotDefinition | null {
    return (this.config.bots || []).find((x) => x.id === id) || null;
  }

  private toBotView(b: BotDefinition): BotDefinitionView {
    const ac = b.adapter_config || ({} as BotAdapterConfig);
    const type = normalizeChannelType(ac.type || b.adapter);
    return {
      id: b.id,
      name: b.name,
      description: b.description || '',
      // adapter 也归一：存量配置里可能存的是上游旧名（lark / telegram / LINE …），
      // 前端「平台/适配器选择」下拉按清单的 type 取选项，值不归一就找不到匹配项，
      // 下拉框只会显示原始标识，既认不出平台也切不回去。
      // 归一源取 b.adapter（不是 adapter_config.type）：updateBot 判断「是否换平台」
      // 用的是 b.adapter，两边不同源会把没换平台的保存误判成换平台、清空凭据。
      adapter: normalizeChannelType(b.adapter),
      enable: b.enable,
      adapter_config: {
        clientId: ac.clientId || '',
        type,
        queryTimeout: ac.queryTimeout,
        aiCardTyping: supportsStreamTyping(type) && ac.aiCardTyping !== false,
        extra: maskAdapterExtra(channelManifest(type), ac.extra),
        secretMask: ac.secret ? SECRET_MASK : '',
        hasSecret: !!ac.secret,
      },
      command_settings: normalizeCommandSettings(b.command_settings),
      event_bindings: Array.isArray(b.event_bindings)
        ? normalizeEventBindings(b.event_bindings)
        : defaultEventBindings(b.id, b.name),
      message_policy: normalizeStoredPolicy(b.message_policy),
      sensitive_words: strList(b.sensitive_words, 500, 128),
      pipeline_config: normalizePipelineConfig(b.pipeline_config),
    };
  }

  /**
   * 更新 bot：字段可选。enable 同步写回 override（网关 activeRefs 依赖它），
   * name/queryTimeout 也回写 override 保持 manifest 视图一致。
   */
  updateBot(id: string, patch: Partial<BotDefinition> & { secret?: string; aiCardTyping?: boolean }): BotDefinitionView | null {
    const exists = (this.config.bots || []).some((b) => b.id === id);
    if (!exists) return null;
    const ref = this.credentialsRefOf(id);
    this.mutate((f) => {
      const b = f.bots!.find((x) => x.id === id)!;
      if (typeof patch.name === 'string' && patch.name.trim()) b.name = patch.name.trim();
      if (typeof patch.description === 'string') b.description = patch.description;
      // 换适配器 = 换平台：旧平台的凭据与动态字段不再适用，必须清空，
      // 否则会拿着 A 平台的密钥去连 B 平台，且密钥会残留在配置里。
      const prevAdapter = normalizeChannelType(b.adapter);
      const nextAdapter = typeof patch.adapter === 'string' && patch.adapter.trim()
        ? normalizeChannelType(patch.adapter)
        : prevAdapter;
      const adapterChanged = nextAdapter !== prevAdapter;
      if (adapterChanged) {
        b.adapter = nextAdapter;
        b.adapter_config = b.adapter_config || ({} as BotAdapterConfig);
        b.adapter_config.type = nextAdapter;
        b.adapter_config.clientId = '';
        b.adapter_config.secret = '';
        b.adapter_config.extra = {};
        b.adapter_config.aiCardTyping = undefined;
      }
      if (typeof patch.enable === 'boolean') {
        b.enable = patch.enable;
        f.overrides = f.overrides || {};
        f.overrides[id] = { ...(f.overrides[id] || {}), enabled: patch.enable };
      }
      if (patch.adapter_config) {
        const ac = b.adapter_config || (b.adapter_config = {} as BotAdapterConfig);
        if (typeof patch.adapter_config.clientId === 'string') ac.clientId = patch.adapter_config.clientId.trim();
        if (typeof patch.adapter_config.type === 'string') {
          const t = normalizeChannelType(patch.adapter_config.type);
          if (t !== normalizeChannelType(ac.type || b.adapter)) {
            // 通过 adapter_config.type 换平台同样清空旧凭据。
            ac.clientId = '';
            ac.secret = '';
            ac.extra = {};
            ac.aiCardTyping = undefined;
          }
          ac.type = t;
          b.adapter = t;
        }
        if (typeof patch.adapter_config.queryTimeout === 'number') {
          ac.queryTimeout = patch.adapter_config.queryTimeout;
          f.overrides = f.overrides || {};
          f.overrides[id] = { ...(f.overrides[id] || {}), queryTimeout: patch.adapter_config.queryTimeout };
        }
        if (typeof patch.adapter_config.extra === 'object') {
          const manifest = channelManifest(ac.type || b.adapter);
          ac.extra = mergeAdapterExtra(manifest, ac.extra, patch.adapter_config.extra);
        }
      }
      if (typeof patch.secret === 'string' && patch.secret && patch.secret !== SECRET_MASK) {
        b.adapter_config = b.adapter_config || ({} as BotAdapterConfig);
        b.adapter_config.secret = patch.secret;
      }
      if (typeof patch.aiCardTyping === 'boolean') {
        b.adapter_config = b.adapter_config || ({} as BotAdapterConfig);
        b.adapter_config.aiCardTyping = patch.aiCardTyping;
      }
      // 菜单两种键名都收（前端用 LangBot 的 custom_menu，本项目存 customMenu），
      // 归一后再存：丢弃结构垃圾、截断超长字段。
      const menuPatch = patch.adapter_config && 'customMenu' in patch.adapter_config
        ? patch.adapter_config.customMenu
        : patch.adapter_config && 'custom_menu' in patch.adapter_config
          ? patch.adapter_config.custom_menu
          : undefined;
      if (menuPatch !== undefined) {
        b.adapter_config = b.adapter_config || ({} as BotAdapterConfig);
        b.adapter_config.customMenu = normalizeCustomMenu(menuPatch);
      }
      if (patch.command_settings) {
        // 归一后再存：白名单字段、枚举回落、前缀去空白（对齐 LangBot normalize_permissions）。
        b.command_settings = normalizeCommandSettings(patch.command_settings, b.command_settings);
      }
      if (Array.isArray(patch.event_bindings)) {
        // 归一后再存：过滤条件按字段白名单校验、顺序重排、discard 清空目标。
        b.event_bindings = normalizeEventBindings(patch.event_bindings);
        // 路由条件与消息策略彼此独立（与 LangBot 一致）：
        // 路由里的 is_at_bot 只决定「这条消息交给哪个处理器」，
        // 策略里的 group-respond-rules.at 只决定「群消息要不要回」，
        // 因此这里不再用路由条件反向改写策略的 at。
      }
      if (patch.message_policy) {
        // 补丁按「只覆盖提交的键」合并（对齐 LangBot 的 merge_policy）：
        // 三段结构里没提交的块保持原值；旧扁平结构视为整包替换。
        const base = normalizeStoredPolicy(b.message_policy);
        const override = isFlatPolicyShape(patch.message_policy)
          ? normalizeStoredPolicy(patch.message_policy)
          : normalizePolicyPatch(patch.message_policy);
        b.message_policy = mergePolicy(base, override);
      }
      if (patch.sensitive_words) {
        b.sensitive_words = strList(patch.sensitive_words, 500, 128);
      }
      if (patch.pipeline_config) {
        // 流水线配置整体替换（字段少、结构固定，不做增量合并）。
        b.pipeline_config = normalizePipelineConfig(patch.pipeline_config);
      }
      // v3 bot 的 adapter_config 是真相源：同步回凭据分组，网关 availableRefs 才能看到
      // 新建 bot 填入的 clientId/secret（否则一直判为“未配置凭据”）。
      const group = ref ? (f.credentials || []).find((g) => g.id === ref) : undefined;
      if (group) {
        group.label = b.name;
        group.clientId = b.adapter_config?.clientId || '';
        // 换平台时旧密钥已作废：不能沿用，否则旧平台密钥会残留在凭据分组里。
        group.secret = adapterChanged ? '' : this.restoreSecret(b.adapter_config?.secret || '', group.secret);
        group.type = normalizeChannelType(b.adapter_config?.type || b.adapter);
        group.enabled = true;
        // 动态字段（extra）同样要同步：微信扫码令牌就存在这里，
        // 不同步的话网关按 availableRefs 取凭据时看不到刚保存的令牌。
        group.extra = { ...(b.adapter_config?.extra || {}) };
        if (supportsStreamTyping(group.type)) group.aiCardTyping = b.adapter_config?.aiCardTyping !== false;
      }
    });
    return this.getBot(id);
  }

  /**
   * 创建 bot：对齐 LangBot create_bot 的最小可用闭环。
   *
   * - 新 bot 生成独立 uuid，默认 enable=false；
   * - 凭据写入 bot.adapter_config（LangBot 约定），并同步建一个同 id 的凭据分组，
   *   使网关 availableRefs 能识别它；
   * - override 写入 credentialsRef=id、enabled=false，启用后即可按 ref 建连/分发；
   * - LangBot 目录中的未实现适配器也可创建定义，但只保留配置，不会建连；
   * - 默认事件路由指向已有处理器，保证新 bot 收到消息后真的有处理器可接。
   */
  createBot(input: {
    name: string;
    description?: string;
    adapter?: string;
    clientId?: string;
    secret?: string;
    aiCardTyping?: boolean;
    extra?: Record<string, unknown>;
    targetUuid?: string;
  }): BotDefinitionView | null {
    const name = typeof input.name === 'string' ? input.name.trim() : '';
    const adapter = normalizeChannelType(input.adapter);
    const manifest = channelManifest(adapter);
    if (!name || !manifest?.selectable) return null;
    const id = randomUUID();
    const clientId = typeof input.clientId === 'string' ? input.clientId.trim() : '';
    const secret = typeof input.secret === 'string' ? input.secret.trim() : '';
    const extra = normalizeAdapterExtra(manifest, input.extra);
    const canStream = supportsStreamTyping(adapter);
    const targetUuid = typeof input.targetUuid === 'string' && input.targetUuid.trim()
      ? input.targetUuid.trim() : 'std-achievement';
    const targetName = BOT_MANIFEST.bots.find((b) => b.botId === targetUuid)?.displayName || '运力达成查询';
    const def: BotDefinition = {
      id,
      name,
      description: typeof input.description === 'string' ? input.description.trim().slice(0, 500) : '',
      adapter,
      enable: false,
      adapter_config: {
        clientId,
        secret,
        type: adapter,
        ...(canStream ? { aiCardTyping: input.aiCardTyping !== false } : {}),
        extra,
      },
      command_settings: { ...DEFAULT_COMMAND_SETTINGS },
      event_bindings: defaultEventBindings(targetUuid, targetName),
      message_policy: neutralPolicy(),
      sensitive_words: [],
      pipeline_config: defaultPipelineConfig(),
    };
    this.mutate((f) => {
      f.bots = [...(f.bots || []), def];
      f.credentials = [
        ...(Array.isArray(f.credentials) ? f.credentials : []),
        {
          id, label: name, clientId, secret, enabled: !!manifest.supported, type: adapter,
          extra: { ...extra }, ...(canStream ? { aiCardTyping: input.aiCardTyping !== false } : {}),
        },
      ];
      f.overrides = f.overrides || {};
      f.overrides[id] = { enabled: false, credentialsRef: id };
    });
    this.logger.log(`新建 bot ${id}（${name} / ${adapter}），默认停用`);
    return this.getBot(id);
  }

  /**
   * 路由 dry-run：用一个模拟事件跑一遍 event_bindings，返回命中结果与逐步诊断。
   *
   * 对齐 LangBot `dry_run_event_route`：纯计算、不分发；逐条规则给出
   * failure_code（binding_disabled / event_pattern_mismatch / unknown_filter_field /
   * filters_mismatch / lower_priority / route_not_found），命中多条时按
   * (priority 大, order 小) 择优。
   */
  dryRunRoute(botId: string, input: {
    eventType?: string;
    payload?: Record<string, unknown>;
    eventBindings?: unknown;
    /** 兼容旧入参：会话类型。 */
    chatType?: string;
    /** 兼容旧入参：是否 @ 机器人。 */
    isAtBot?: boolean;
    /** 兼容旧入参：消息文本。 */
    text?: string;
  }): Record<string, unknown> {
    const b = this.getBotRaw(botId);
    if (!b) {
      return this.dryRunResult({
        matched: false,
        failureCode: 'bot_not_found',
        reason: '机器人不存在',
        details: [],
      });
    }

    const eventType = String(input.eventType || 'message.received').trim() || 'message.received';
    const payload = (input.payload && typeof input.payload === 'object' && !Array.isArray(input.payload))
      ? (input.payload as Record<string, unknown>)
      : {};
    const ctx = this.dryRunContext(eventType, payload, input);
    // 前端可传未保存的规则；不传时用已保存的规则。
    const bindings = normalizeEventBindings(
      Array.isArray(input.eventBindings) ? input.eventBindings : b.event_bindings,
    );

    const details: Array<Record<string, unknown>> = [];
    const hits: Array<{ index: number; binding: EventBinding }> = [];
    bindings.forEach((binding, index) => {
      // 事件处理器绑定由独立分发路径处理，路由诊断跳过（对齐 botmgr.py:427-428）。
      if (String(binding.target_type) === 'event_processor') return;
      const ev = evaluateBinding(binding, ctx, { strictFields: true });
      const step: Record<string, unknown> = {
        step: 'evaluate_binding',
        binding_id: binding.id,
        event_pattern: binding.event_pattern,
        target_type: binding.target_type,
        target_uuid: binding.target_uuid || '',
        enabled: binding.enabled !== false,
        priority: binding.priority || 0,
        order: binding.order ?? index,
        matched: ev.matched,
        failure_code: ev.failureCode ?? null,
        reason: ev.reason,
      };
      if (ev.unknownFields?.length) step.unknown_fields = ev.unknownFields;
      details.push(step);
      if (ev.matched) hits.push({ index, binding });
    });

    // 多条命中时按 (priority 大, order 小) 择优，落选的记 lower_priority。
    let selectedIndex = -1;
    if (hits.length) {
      hits.sort((a, x) => {
        const pa = Number.isFinite(a.binding.priority) ? a.binding.priority : 0;
        const px = Number.isFinite(x.binding.priority) ? x.binding.priority : 0;
        if (pa !== px) return px - pa;
        return (a.binding.order ?? a.index) - (x.binding.order ?? x.index);
      });
      selectedIndex = hits[0].index;
      details[selectedIndex].selected = true;
      details[selectedIndex].reason = '按优先级与顺序选中';
      for (const h of hits.slice(1)) {
        details[h.index].selected = false;
        details[h.index].failure_code = 'lower_priority';
        details[h.index].reason = '另一条命中路由的优先级更高';
      }
    }

    const selectedBinding = selectedIndex >= 0 ? bindings[selectedIndex] : null;

    // 消息策略诊断：群聊@准入 + 忽略词（只判断，不真正计数）。
    if (selectedBinding && eventType === 'message.received') {
      const policy = this.getBotPolicy(botId, selectedBinding.policy ?? null);
      if (policy.enabled) {
        const text = String(ctx.text || '');
        if (ctx.chatType === 'group' && policy.requireAt && !ctx.isAtBot && !text.trimStart().startsWith('@')) {
          details.push({
            step: 'message_policy', matched: false, failure_code: 'message_policy',
            reason: '群聊消息未 @ 机器人，被准入策略拦截',
          });
          return this.dryRunResult({
            matched: false,
            failureCode: 'message_policy',
            reason: '群聊未 @ 机器人',
            binding: selectedBinding,
            details,
          });
        }
        if (policy.ignoreWords?.length && policy.ignoreWords.some((w) => text.includes(w))) {
          details.push({
            step: 'message_policy', matched: false, failure_code: 'message_policy',
            reason: '命中忽略规则',
          });
          return this.dryRunResult({
            matched: false,
            failureCode: 'message_policy',
            reason: '命中忽略规则',
            binding: selectedBinding,
            details,
          });
        }
        details.push({ step: 'message_policy', matched: true, failure_code: null, reason: '消息策略通过' });
      }
    }

    if (!selectedBinding) {
      const unknownStep = details.find((d) => d.failure_code === 'unknown_filter_field');
      return this.dryRunResult({
        matched: false,
        failureCode: unknownStep ? 'unknown_filter_field' : 'route_not_found',
        reason: unknownStep
          ? String(unknownStep.reason || '')
          : '没有路由命中此事件',
        details,
      });
    }

    return this.dryRunResult({
      matched: true,
      reason: '已命中路由',
      binding: selectedBinding,
      details,
    });
  }

  /**
   * 干跑入参 → 路由上下文（payload 优先，兼容旧的 chatType/isAtBot/text 入参）。
   *
   * payload 带 message_chain 时按 LangBot `_augment_event_data` 推导虚拟字段；
   * 没有消息链时使用归一化字段，不伪造消息链。
   */
  private dryRunContext(
    eventType: string,
    payload: Record<string, unknown>,
    input: { chatType?: string; isAtBot?: boolean; text?: string },
  ): RouteEventContext {
    const chatType = payload.chat_type === 'group' || input.chatType === 'group' ? 'group' : 'person';
    const messageChain = Array.isArray(payload.message_chain)
      ? (payload.message_chain as Array<Record<string, unknown>>)
      : undefined;
    const botAccountId = typeof payload.bot_account_id === 'string'
      ? payload.bot_account_id
      : undefined;
    // 有 message_chain 时按 LangBot 口径从 At 元素推导 is_at_bot，避免消息策略预览误判。
    const chainAt = Array.isArray(messageChain) && !!botAccountId
      && messageChain.some((c: any) => c && typeof c === 'object' && c.type === 'At'
        && String(c.target ?? '') === String(botAccountId));
    const isAtBot = payload.is_at_bot === true || payload.is_at_bot === 'true'
      || !!input.isAtBot || chainAt;
    const text = typeof payload.message_text === 'string'
      ? payload.message_text
      : input.text !== undefined ? String(input.text) : undefined;
    const chatId = typeof payload.chat_id === 'string' ? payload.chat_id : undefined;
    const elementTypes = Array.isArray(payload.message_element_types)
      ? payload.message_element_types.map((v) => String(v))
      : undefined;
    return {
      eventType, chatType, isAtBot, text, chatId, elementTypes,
      ...(messageChain ? { messageChain } : {}),
      ...(botAccountId ? { botAccountId } : {}),
      ...('group' in payload ? { group: payload.group } : {}),
      ...(payload ? { rawEventData: payload } : {}),
    };
  }

  /** 干跑结果结构（对齐 LangBot `_diagnostic_result`）。 */
  private dryRunResult(params: {
    matched: boolean;
    reason: string;
    failureCode?: string | null;
    binding?: EventBinding | null;
    details: Array<Record<string, unknown>>;
  }): Record<string, unknown> {
    const binding = params.binding || null;
    const details = params.details || [];
    const target = binding
      ? {
        target_type: binding.target_type,
        target_uuid: binding.target_uuid || null,
        target_name: binding.target_name || null,
        kind: binding.target_type,
      }
      : null;
    return {
      matched: params.matched,
      binding_id: binding?.id ?? null,
      matched_binding_id: binding?.id ?? null,
      matched_binding_index: binding ? binding.order ?? null : null,
      event_pattern: binding?.event_pattern ?? null,
      target_type: binding?.target_type ?? null,
      target_uuid: binding?.target_uuid ?? '',
      target,
      reason: params.reason,
      failure_code: params.failureCode ?? null,
      diagnostic_steps: details.map(formatDiagnosticStep),
      diagnostic_details: details,
      // 兼容旧前端字段
      bindingId: binding?.id ?? null,
      rule: binding?.description ?? '',
      targetName: binding?.target_name ?? '',
      steps: details,
    };
  }

  /**
   * 路由匹配记录：基于诊断事件流按规则统计最近命中（真实事件，非编造）。
   * 私聊规则计 message_in/private，群聊@规则计带 @ 的消息；这里用 dispatch 事件数近似每条规则命中。
   */
  routeMatches(botId: string, events: Array<{ kind: string; botId?: string; detail?: Record<string, unknown> }>): Record<string, unknown> {
    const b = this.getBotRaw(botId);
    if (!b) return {};
    const bindings = Array.isArray(b.event_bindings) ? b.event_bindings : [];
    const out: Record<string, { count: number; last?: string }> = {};
    for (const rule of bindings) {
      out[rule.id] = { count: 0 };
    }
    for (const e of events) {
      if (e.botId !== botId || e.kind !== 'dispatch') continue;
      // 事件流不区分私聊/群聊，按规则顺序把 dispatch 归到第一条启用规则（与运行时匹配顺序一致）。
      const first = bindings.find((r) => r.enabled);
      if (first && out[first.id]) {
        out[first.id].count += 1;
        out[first.id].last = `分发给 ${botId}`;
      }
    }
    return out;
  }

  /** 删除 bot 定义（从 bots[] 移除；网关连接由 controller 同步）。 */
  deleteBot(id: string): boolean {
    const before = (this.config.bots || []).length;
    this.mutate((f) => { f.bots = (f.bots || []).filter((b) => b.id !== id); });
    return (this.config.bots || []).length < before;
  }

  isBotEnabled(): boolean {
    return this.config.botEnabled !== false;
  }

  getConfig(): Record<string, unknown> {
    return {
      botEnabled: this.isBotEnabled(),
      groupCount: this.listGroups().length,
      botCount: (this.config.bots || []).length,
    };
  }

  /* ── 消息策略 / 控制台清单（与凭据、实例覆盖共用同一文件与原子写） ── */

  /**
   * 全局策略（运行时视图）。
   *
   * 全局策略是各 bot 策略的兜底：某个 bot 自己的策略「什么都不拦」时，
   * 运行期用这份兜底。存储已是三段结构，这里折回扁平视图供运行期中间件消费。
   */
  getPolicy(): BotPolicy {
    return messagePolicyToFlat(normalizeStoredPolicy(this.config.policy), this.globalSensitiveWords());
  }

  /** 保存全局策略：入参可以是三段结构或旧的扁平结构，统一归一后存三段。 */
  savePolicy(patch: Record<string, unknown>): BotPolicy {
    // 与 per-bot 同一套合并语义：只覆盖提交的键，没提交的块保持原值。
    const base = normalizeStoredPolicy(this.config.policy);
    const override = isFlatPolicyShape(patch)
      ? normalizeStoredPolicy(patch)
      : normalizePolicyPatch(patch);
    const next = mergePolicy(base, override);
    this.mutate((f) => { f.policy = next; });
    return this.getPolicy();
  }

  /** 某 bot 的策略（三段结构，存储形态）。 */
  getBotMessagePolicy(id: string): MessagePolicy {
    const b = this.getBotRaw(id);
    if (!b) return normalizeStoredPolicy(this.config.policy);
    return normalizeStoredPolicy(b.message_policy);
  }

  /** 某 bot 的运行时策略视图（扁平）：per-bot 优先，未配置时回落全局。 */
  getBotPolicy(id: string, routePolicy?: Partial<MessagePolicy> | null): BotPolicy {
    const b = this.getBotRaw(id);
    let policy = normalizeStoredPolicy(b?.message_policy);
    const words = b ? strList(b.sensitive_words, 500, 128) : this.globalSensitiveWords();
    // per-bot 策略若什么都不拦，回落全局策略（与历史行为一致）。
    if (policyAdmitsAll(policy)) policy = normalizeStoredPolicy(this.config.policy);
    // 路由级覆盖合并（对齐 LangBot resolve_policy）。
    if (routePolicy && typeof routePolicy === 'object') policy = mergePolicy(policy, routePolicy);
    return messagePolicyToFlat(policy, words);
  }

  /** 全局敏感词表（各 bot 未单独配置时用这份）。 */
  private globalSensitiveWords(): string[] {
    const words = (this.config as BotConfigFile & { sensitive_words?: unknown }).sensitive_words;
    return strList(words, 500, 128);
  }

  /**
   * 找出这条消息实际会交给哪个 bot 处理（与分发中间件同口径）。
   *
   * 消息策略要按「真正处理这条消息的 bot」判定准入，否则会出现
   * 「按 A 的规则拦下、实际却分发给了 B」的错位。
   */
  resolveTargetBot(ref: string, ctx: RouteEventContext): BotDefinitionView | null {
    return this.resolveTargetMatch(ref, ctx)?.def ?? null;
  }

  /**
   * 与 resolveTargetBot 同口径，但保留命中的那条路由。
   *
   * 会话作用域中间件用它拿到的 binding 去实时解析生效流水线配置
   * （target_type='pipeline' 时查独立流水线实体），再把同一份结果交给分发阶段，
   * 保证「算会话 / 阶段开关」与「跑哪些处理器」看到的是同一条路由的同一份配置。
   */
  resolveTargetMatch(
    ref: string,
    ctx: RouteEventContext,
  ): { def: BotDefinitionView; binding: EventBinding } | null {
    for (const def of this.listBots()) {
      if (!def.enable) continue;
      if (this.credentialsRefOf(def.id) !== ref) continue;
      const group = this.getGroup(ref);
      if (group && normalizeChannelType(group.type) !== normalizeChannelType(def.adapter)) continue;
      const match = matchBinding(def.event_bindings, ctx);
      if (!match) continue;
      return { def, binding: match.binding };
    }
    return null;
  }

  /**
   * 某条消息生效的策略（三段结构，运行期用）。
   *
   * 命中某个 bot 就用它的策略；没有命中（编译期实例或未配置）时回落全局策略。
   */
  messagePolicyForMessage(
    ref: string,
    ctx: RouteEventContext,
    routePolicy?: Partial<MessagePolicy> | null,
  ): MessagePolicy {
    const def = this.resolveTargetBot(ref, ctx);
    if (!def) return normalizeStoredPolicy(this.config.policy);
    const policy = normalizeStoredPolicy(def.message_policy);
    // per-bot 策略若什么都不拦，回落全局策略（与历史行为一致）。
    const base = policyAdmitsAll(policy) ? normalizeStoredPolicy(this.config.policy) : policy;
    // 路由级覆盖：在机器人默认策略之上合并该条路由的 policy（对齐 LangBot resolve_policy）。
    if (routePolicy && typeof routePolicy === 'object') return mergePolicy(base, routePolicy);
    return base;
  }

  /** 某条消息生效的敏感词表（per-bot 优先，回落全局）。 */
  sensitiveWordsForMessage(ref: string, ctx: RouteEventContext): string[] {
    const def = this.resolveTargetBot(ref, ctx);
    if (!def) return this.globalSensitiveWords();
    return strList(def.sensitive_words, 500, 128);
  }

  /**
   * 系统命令是否启用。
   *
   * 命令开关归 command_settings.enabled（LangBot 的位置：命令设置独立于消息策略），
   * per-bot 优先；没命中具体 bot 时沿用全局策略里的历史开关。
   */
  commandsEnabledForMessage(ref: string, ctx: RouteEventContext): boolean {
    const def = this.resolveTargetBot(ref, ctx);
    if (!def) return this.getPolicy().commandsEnabled;
    return def.command_settings?.enabled !== false;
  }

  /**
   * 某条消息生效的命令设置（per-bot 优先）。
   *
   * 命令中间件据此判断：命令前缀、逐条开关、权限与无权限行为。
   * 没命中具体 bot 时回落到默认设置（等价于「全部按默认启用」）。
   */
  commandSettingsForMessage(ref: string, ctx: RouteEventContext): BotCommandSettings {
    const def = this.resolveTargetBot(ref, ctx);
    if (!def) return { ...DEFAULT_COMMAND_SETTINGS, builtin: {} };
    return normalizeCommandSettings(def.command_settings, DEFAULT_COMMAND_SETTINGS);
  }

  /** 某个机器人自己的命令设置（按 botId 取）。 */
  commandSettingsForBot(botId: string): BotCommandSettings {
    const def = (this.config.bots || []).find((x) => x.id === botId);
    return normalizeCommandSettings(def?.command_settings, DEFAULT_COMMAND_SETTINGS);
  }

  /* ── 会话推送 webhook（对齐 LangBot 的 session_push_webhooks） ──────────────── */

  /** 某个机器人的推送 webhook 列表。 */
  listPushWebhooks(botId: string): SessionPushWebhook[] {
    const def = (this.config.bots || []).find((b) => b.id === botId);
    return Array.isArray(def?.push_webhooks) ? def.push_webhooks.map((h) => ({ ...h })) : [];
  }

  /** 按 token 找推送 webhook（公开入站端点用）。 */
  findPushWebhookByToken(token: string): { botId: string; hook: SessionPushWebhook } | null {
    for (const def of this.config.bots || []) {
      for (const hook of def.push_webhooks || []) {
        if (hook.token === token) return { botId: def.id, hook: { ...hook } };
      }
    }
    return null;
  }

  /** 按 uuid 取某 bot 的推送 webhook（测试端点用）。 */
  getPushWebhook(botId: string, uuid: string): SessionPushWebhook | null {
    const def = (this.config.bots || []).find((b) => b.id === botId);
    const hook = (def?.push_webhooks || []).find((h) => h.uuid === uuid);
    return hook ? { ...hook } : null;
  }

  /** 创建推送 webhook。 */
  createPushWebhook(
    botId: string,
    input: {
      name: string;
      target_type: PushTargetType;
      target_id: string;
      session_id?: string;
      keywords?: string[];
      enabled?: boolean;
      secret_enabled?: boolean;
    },
  ): SessionPushWebhook | null {
    const now = new Date().toISOString();
    const hook: SessionPushWebhook = {
      uuid: randomUUID(),
      name: input.name,
      target_type: input.target_type,
      target_id: input.target_id,
      session_id: input.session_id || '',
      token: newToken(),
      secret: input.secret_enabled ? newSecret() : undefined,
      keywords: (input.keywords || []).map((k) => k.trim()).filter(Boolean),
      enabled: input.enabled !== false,
      created_at: now,
      updated_at: now,
    };
    let created: SessionPushWebhook | null = null;
    this.mutate((f) => {
      const b = (f.bots || []).find((x) => x.id === botId);
      if (!b) return;
      b.push_webhooks = [...(b.push_webhooks || []), hook];
      created = { ...hook };
    });
    return created;
  }

  /** 修改推送 webhook。 */
  updatePushWebhook(
    botId: string,
    uuid: string,
    patch: {
      name?: string;
      target_type?: PushTargetType;
      target_id?: string;
      session_id?: string;
      keywords?: string[];
      enabled?: boolean;
      secret_enabled?: boolean;
    },
  ): SessionPushWebhook | null {
    let out: SessionPushWebhook | null = null;
    this.mutate((f) => {
      const b = (f.bots || []).find((x) => x.id === botId);
      const hook = b?.push_webhooks?.find((h) => h.uuid === uuid);
      if (!b || !hook) return;
      if (typeof patch.name === 'string') hook.name = patch.name;
      if (patch.target_type === 'person' || patch.target_type === 'group') {
        hook.target_type = patch.target_type;
      }
      if (typeof patch.target_id === 'string') hook.target_id = patch.target_id;
      if (typeof patch.session_id === 'string') hook.session_id = patch.session_id;
      if (Array.isArray(patch.keywords)) {
        hook.keywords = patch.keywords.map((k) => k.trim()).filter(Boolean);
      }
      if (typeof patch.enabled === 'boolean') hook.enabled = patch.enabled;
      if (typeof patch.secret_enabled === 'boolean') {
        hook.secret = patch.secret_enabled ? (hook.secret || newSecret()) : undefined;
      }
      hook.updated_at = new Date().toISOString();
      out = { ...hook };
    });
    return out;
  }

  /** 删除推送 webhook。 */
  deletePushWebhook(botId: string, uuid: string): boolean {
    let removed = false;
    this.mutate((f) => {
      const b = (f.bots || []).find((x) => x.id === botId);
      if (!b) return;
      const next = (b.push_webhooks || []).filter((h) => h.uuid !== uuid);
      removed = next.length !== (b.push_webhooks || []).length;
      b.push_webhooks = next;
    });
    return removed;
  }

  /** 轮换 token（可选同时重置签名密钥）。 */
  rotatePushWebhook(botId: string, uuid: string, resetSecret = false): SessionPushWebhook | null {
    let out: SessionPushWebhook | null = null;
    this.mutate((f) => {
      const b = (f.bots || []).find((x) => x.id === botId);
      const hook = b?.push_webhooks?.find((h) => h.uuid === uuid);
      if (!b || !hook) return;
      hook.token = newToken();
      if (resetSecret && hook.secret) hook.secret = newSecret();
      hook.updated_at = new Date().toISOString();
      out = { ...hook };
    });
    return out;
  }

  /** 记录一次投递尝试的结果（对齐 LangBot 的 record_attempt）。 */
  recordPushAttempt(botId: string, uuid: string, error?: string): void {
    this.mutate((f) => {
      const b = (f.bots || []).find((x) => x.id === botId);
      const hook = b?.push_webhooks?.find((h) => h.uuid === uuid);
      if (!hook) return;
      hook.last_used_at = new Date().toISOString();
      hook.last_error = error || undefined;
    });
  }

  getConsole(): BotConsoleData {
    return normalizeConsole(this.config.console || {});
  }

  saveConsole(next: BotConsoleData): BotConsoleData {
    const data = normalizeConsole(next);
    this.mutate((f) => { f.console = data; });
    return this.getConsole();
  }

  saveConfig(patch: { botEnabled?: unknown }): Record<string, unknown> {
    if (typeof patch.botEnabled === 'boolean') {
      this.mutate((f) => { f.botEnabled = patch.botEnabled as boolean; });
      this.logger.log('机器人全局开关已保存');
    }
    return this.getConfig();
  }
}

function typeLabelOf(type: string): string {
  return channelManifest(type)?.label || type;
}

/** 字符串列表归一：去空白、去重、限长。 */
function strList(v: unknown, maxItems = 200, maxLen = 128): string[] {
  if (!Array.isArray(v)) return [];
  return [...new Set(v
    .filter((x): x is string => typeof x === 'string')
    .map((x) => x.trim().slice(0, maxLen))
    .filter(Boolean))].slice(0, maxItems);
}

function clampInt(v: unknown, min: number, max: number, fallback: number): number {
  const n = Number(v);
  return Number.isFinite(n) ? Math.max(min, Math.min(max, Math.floor(n))) : fallback;
}

function boolOf(v: unknown, fallback: boolean): boolean {
  return typeof v === 'boolean' ? v : fallback;
}

/**
 * 归一化一份「存储形态」的策略：可能是 LangBot 三段结构，也可能是旧的扁平结构。
 * 旧结构走转换层升级，不丢存量语义。
 */
function normalizeStoredPolicy(v: unknown): MessagePolicy {
  if (isFlatPolicyShape(v)) return flatToMessagePolicy(v as Record<string, unknown>);
  return normalizeMessagePolicy(v);
}

/** 策略字段一律按白名单与边界归一，避免外部直接编辑配置文件导致运行期异常。 */
function normalizePolicy(v: Partial<BotPolicy> | Record<string, unknown> | undefined): BotPolicy {
  const src = (v || {}) as Record<string, unknown>;
  return {
    enabled: boolOf(src.enabled, DEFAULT_BOT_POLICY.enabled),
    commandsEnabled: boolOf(src.commandsEnabled, DEFAULT_BOT_POLICY.commandsEnabled),
    requireAt: boolOf(src.requireAt, DEFAULT_BOT_POLICY.requireAt),
    prefixes: strList(src.prefixes),
    allowList: strList(src.allowList),
    denyList: strList(src.denyList),
    ignoreWords: strList(src.ignoreWords),
    contentFilter: strList(src.contentFilter),
    rateLimit: clampInt(src.rateLimit, 0, 600, 0),
    delayMs: clampInt(src.delayMs, 0, 5000, 0),
    atSender: boolOf(src.atSender, DEFAULT_BOT_POLICY.atSender),
    quoteOriginal: boolOf(src.quoteOriginal, DEFAULT_BOT_POLICY.quoteOriginal),
  };
}

function str(v: unknown, max = 256): string {
  return typeof v === 'string' ? v.trim().slice(0, max) : '';
}

/** 清单条目只保留已知字段，单类最多 200 条、文档最多 200 篇。 */
function normalizeConsole(input: unknown): BotConsoleData {
  const v = (input && typeof input === 'object' ? input : {}) as Record<string, unknown>;
  const pick = <T>(key: string, map: (x: Record<string, unknown>) => T): T[] => {
    const arr = Array.isArray(v[key]) ? v[key] as unknown[] : [];
    return arr.filter((x) => x && typeof x === 'object').slice(0, 200)
      .map((x) => map(x as Record<string, unknown>));
  };
  const providers = pick<ConsoleProvider>('providers', (x) => ({
    name: str(x.name, 128),
    baseUrl: str(x.baseUrl, 512),
    requester: (LLM_REQUESTERS as readonly string[]).includes(str(x.requester, 64))
      ? str(x.requester, 64) as LlmRequester : DEFAULT_REQUESTER,
    apiKey: str(x.apiKey, 1024),
    timeoutMs: clampInt(x.timeoutMs, 1000, 120000, 20000),
  })).filter((x) => x.name);
  const models = pick<ConsoleModel>('models', (x) => ({
    name: str(x.name, 128),
    provider: str(x.provider, 128),
    modelId: str(x.modelId, 128),
    systemPrompt: str(x.systemPrompt, 4000),
    temperature: clampNum(x.temperature, 0, 2, 0.7),
    maxTokens: clampInt(x.maxTokens, 1, 32768, 2048),
    abilities: strList(x.abilities),
  })).filter((x) => x.name);
  const knowledge = pick<ConsoleKnowledge>('knowledge', (x) => ({
    name: str(x.name, 128), engine: str(x.engine, 128) || 'local-fulltext',
    documents: (Array.isArray(x.documents) ? x.documents as unknown[] : []).slice(0, 200)
      .filter((d) => d && typeof d === 'object')
      .map((d) => {
        const doc = d as Record<string, unknown>;
        return { title: str(doc.title, 256), content: str(doc.content, 20000) } as ConsoleDocument;
      }).filter((d) => d.title),
  })).filter((x) => x.name);
  const extensions = pick<ConsoleExtension>('extensions', (x) => ({
    name: str(x.name, 128), kind: str(x.kind, 64) || 'plugin', endpoint: str(x.endpoint, 512),
  })).filter((x) => x.name);
  return { providers, models, knowledge, extensions, llm: normalizeLlmSettings(v.llm) };
}

function clampNum(v: unknown, min: number, max: number, fallback: number): number {
  const n = Number(v);
  return Number.isFinite(n) ? Math.max(min, Math.min(max, n)) : fallback;
}

/** LLM 设置按白名单归一；未配置时给默认，保证回落默认关闭。 */
function normalizeLlmSettings(input: unknown): LlmSettings {
  const s = (input && typeof input === 'object' ? input : {}) as Record<string, unknown>;
  return {
    enabled: boolOf(s.enabled, DEFAULT_LLM_SETTINGS.enabled),
    defaultModel: str(s.defaultModel, 128),
    maxHistory: clampInt(s.maxHistory, 0, 20, DEFAULT_LLM_SETTINGS.maxHistory),
    historyTtlMin: clampInt(s.historyTtlMin, 1, 1440, DEFAULT_LLM_SETTINGS.historyTtlMin),
    systemPrompt: str(s.systemPrompt, 4000),
    fallbackOnHint: boolOf(s.fallbackOnHint, DEFAULT_LLM_SETTINGS.fallbackOnHint),
    fallbackOnError: boolOf(s.fallbackOnError, DEFAULT_LLM_SETTINGS.fallbackOnError),
    timeoutMs: clampInt(s.timeoutMs, 1000, 60000, DEFAULT_LLM_SETTINGS.timeoutMs),
    ragEnabled: boolOf(s.ragEnabled, DEFAULT_LLM_SETTINGS.ragEnabled),
    ragTopK: clampInt(s.ragTopK, 0, 10, DEFAULT_LLM_SETTINGS.ragTopK),
  };
}

export { normalizePolicy, normalizeConsole, normalizeLlmSettings };
