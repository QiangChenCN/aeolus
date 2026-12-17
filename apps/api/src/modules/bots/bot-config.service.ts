import { Injectable, Logger } from '@nestjs/common';
import { ConfigService as NestConfigService } from '@nestjs/config';
import * as fs from 'fs';
import * as path from 'path';
import { isChannelType } from './channel.interface';
import { channelManifest } from './channel-manifest';
import { BOT_MANIFEST } from './bots.manifest';

/** 凭据回显占位符：编辑时原样提交即表示「保留已保存的 secret」。 */
export const SECRET_MASK = '******';

/** 渠道类型归一：老数据空值/undefined → dingtalk。 */
export function normalizeChannelType(t?: string): string {
  return t && t.trim() ? t.trim() : 'dingtalk';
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
  credentials?: CredentialGroup[];
  overrides?: Record<string, OverrideOnDisk>;
  // 历史单组字段，读取时迁移为 dingtalk:default
  dingClientId?: string;
  dingClientSecret?: string;
  botEnabled?: boolean;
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
    fs.writeFileSync(tmp, JSON.stringify({ version: 2, ...obj }, null, 2), 'utf-8');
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

    if (changed || f.version !== 2) {
      f.version = 2;
      this.writeFile(f);
    }
    return f;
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
    this.config.version = 2;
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
      extra: g.extra && typeof g.extra === 'object' ? g.extra : {},
      aiCardTyping: supportsStreamTyping(g.type) && g.aiCardTyping !== false,
    }));
  }

  channelOfGroup(id: string): string {
    const g = this.getGroup(id);
    return g ? normalizeChannelType(g.type) : 'dingtalk';
  }

  /** 运行时真实凭据（含 secret，仅内部建连使用）。 */
  getGroup(id: string): CredentialGroup | null {
    return this.readGroups().find((g) => g.id === id) || null;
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
      const type = typeRaw && !isChannelType(typeRaw)
        ? (() => { throw new Error(`不支持的渠道类型: ${typeRaw}`); })()
        : (typeRaw || 'dingtalk');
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

  isBotEnabled(): boolean {
    return this.config.botEnabled !== false;
  }

  getConfig(): Record<string, unknown> {
    return { botEnabled: this.isBotEnabled(), groupCount: this.listGroups().length };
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
