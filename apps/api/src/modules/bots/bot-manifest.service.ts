import { Injectable, Logger } from '@nestjs/common';
import { BOT_MANIFEST, ManifestBot } from './bots.manifest';
import { BotConfigService } from './bot-config.service';

/** 查询超时内置安全默认（秒）：仅当某实例未单独设置时使用。 */
const DEFAULT_QUERY_TIMEOUT = 60;

/**
 * 编译期清单 + 运行时覆盖的合并视图。
 *
 * 静态基线来自 bots.manifest.ts；可写状态（启停/绑定/实例参数）统一由
 * BotConfigService 的 overrides 承载，本服务只负责合并、校验与默认值，
 * 不再持有独立的持久化文件。
 */
@Injectable()
export class BotManifestService {
  private readonly logger = new Logger(BotManifestService.name);

  constructor(private readonly cfg: BotConfigService) {}

  private manifestOf(botId: string): ManifestBot | undefined {
    return BOT_MANIFEST.bots.find((x) => x.botId === botId);
  }

  private exists(botId: string): boolean {
    return !!this.manifestOf(botId);
  }

  getEnabled(botId: string): boolean {
    const o = this.cfg.getOverride(botId);
    if (typeof o.enabled === 'boolean') return o.enabled;
    return this.manifestOf(botId)?.enabled ?? false;
  }

  /** 覆盖里显式设置过绑定（含空串=解绑）时不再回落编译默认。 */
  getCredentialsRef(botId: string): string | undefined {
    const o = this.cfg.getOverride(botId);
    if (Object.prototype.hasOwnProperty.call(o, 'credentialsRef')) {
      const r = o.credentialsRef;
      return typeof r === 'string' && r.trim() ? r.trim() : undefined;
    }
    return this.manifestOf(botId)?.credentialsRef;
  }

  setEnabled(botId: string, enabled: boolean): boolean {
    if (!this.exists(botId)) return false;
    this.cfg.setOverride(botId, { enabled });
    this.logger.log('bot %s 启用态已设为 %s', botId, enabled);
    return true;
  }

  setCredentialsRef(botId: string, ref: string): boolean {
    if (!this.exists(botId)) return false;
    // 空串表示显式解除绑定，保留该键以区分「从未设置过绑定」。
    this.cfg.setOverride(botId, { credentialsRef: ref && ref.trim() ? ref.trim() : '' });
    this.logger.log('bot %s 凭据绑定已设为 %s', botId, ref || '(未绑定)');
    return true;
  }

  getDisplayName(botId: string): string {
    const o = this.cfg.getOverride(botId);
    if (typeof o.displayName === 'string' && o.displayName.trim()) return o.displayName.trim();
    return this.manifestOf(botId)?.displayName || botId;
  }

  setDisplayName(botId: string, name: string): boolean {
    if (!this.exists(botId)) return false;
    const n = name && name.trim() ? name.trim() : undefined;
    this.cfg.setOverride(botId, { displayName: n });
    this.logger.log('bot %s 展示名已设为 %s', botId, n || '(默认)');
    return true;
  }

  getQueryTimeout(botId: string): number {
    const o = this.cfg.getOverride(botId);
    return typeof o.queryTimeout === 'number' && o.queryTimeout > 0 ? o.queryTimeout : DEFAULT_QUERY_TIMEOUT;
  }

  getDefaultQueryTimeout(): number {
    return DEFAULT_QUERY_TIMEOUT;
  }

  setQueryTimeout(botId: string, sec: number): boolean {
    if (!this.exists(botId)) return false;
    const v = Number(sec);
    if (!Number.isFinite(v) || v < 5 || v > 600) return false;
    this.cfg.setOverride(botId, { queryTimeout: Math.floor(v) });
    this.logger.log('bot %s 查询超时已设为 %d 秒', botId, Math.floor(v));
    return true;
  }

  listBots(): ManifestBot[] {
    return BOT_MANIFEST.bots.map((m) => ({
      ...m,
      enabled: this.getEnabled(m.botId),
      credentialsRef: this.getCredentialsRef(m.botId),
    }));
  }
}
