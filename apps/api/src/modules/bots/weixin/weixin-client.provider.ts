import { Injectable, Logger } from '@nestjs/common';
import { BotConfigService, CredentialGroup, normalizeChannelType } from '../bot-config.service.js';
import { WEIXIN_CHANNEL_TYPE } from '../channel-manifest.js';
import { WeixinClient } from './weixin-client.js';

/** 微信上游默认地址（与渠道清单的默认值一致）。 */
export const DEFAULT_WEIXIN_BASE_URL = 'https://ilinkai.weixin.qq.com';
/** 长轮询默认超时（秒），与渠道清单默认值一致。 */
const DEFAULT_POLL_TIMEOUT_SEC = 35;

/**
 * 个人微信（OpenClaw 官方助手）客户端提供方。
 *
 * 凭据映射（全部来自渠道清单的动态字段，存在凭据分组的 extra 里）：
 *   token        —— 扫码登录拿到的 Bearer 令牌
 *   base_url     —— 上游地址，默认 https://ilinkai.weixin.qq.com
 *   account_id   —— 账号标识（仅用于展示）
 *   poll_timeout —— 长轮询超时（秒）
 *
 * 令牌缺失 / 分组停用 / 渠道不是 weixin 时返回 null，网关据此不建轮询。
 */
@Injectable()
export class WeixinClientProvider {
  private readonly logger = new Logger(WeixinClientProvider.name);

  constructor(private readonly cfg: BotConfigService) {}

  /** 取某分组的凭据（含明文 token，仅供内部建连）。 */
  getGroup(ref: string): CredentialGroup | null {
    return this.cfg.getGroup(ref);
  }

  /** 取某分组的客户端；凭据不全返回 null。 */
  getClient(ref: string): WeixinClient | null {
    const g = this.cfg.getGroup(ref);
    if (!g || !g.enabled) return null;
    // 按归一化后的渠道 type 判定：上游平台名 openclaw-weixin 是本项目 type 的别名，
    // 存量配置写哪种都要认，否则网关会静默不建连。
    if (normalizeChannelType(g.type) !== WEIXIN_CHANNEL_TYPE) return null;
    const extra = g.extra || {};
    const token = String(extra.token || '').trim();
    if (!token) return null;
    const baseUrl = String(extra.base_url || '').trim() || DEFAULT_WEIXIN_BASE_URL;
    return new WeixinClient(baseUrl, token);
  }

  /** 账号标识（展示用）。 */
  getAccountId(ref: string): string {
    const g = this.cfg.getGroup(ref);
    return String((g?.extra || {}).account_id || '').trim();
  }

  /** 长轮询超时（毫秒）。 */
  getPollTimeoutMs(ref: string): number {
    const g = this.cfg.getGroup(ref);
    const raw = Number((g?.extra || {}).poll_timeout);
    const sec = Number.isFinite(raw) && raw > 0 ? raw : DEFAULT_POLL_TIMEOUT_SEC;
    return sec * 1000;
  }

  /**
   * 所有「微信渠道、已启用且有令牌」的分组 id。
   *
   * 按凭据真相源判定：v3 机器人的凭据在 bot.adapter_config 里（扫码令牌就在那儿），
   * 凭据分组只是它的镜像——读镜像会漏掉刚保存的令牌，网关因此永远不建连。
   */
  availableRefs(): string[] {
    const refs = new Set<string>();
    for (const g of this.cfg.listGroups()) refs.add(g.id);
    for (const b of this.cfg.listBots()) {
      const ref = this.cfg.credentialsRefOf(b.id);
      if (ref) refs.add(ref);
    }
    const out: string[] = [];
    for (const ref of refs) {
      const g = this.cfg.getGroup(ref);
      if (!g || !g.enabled) continue;
      if (normalizeChannelType(g.type) !== WEIXIN_CHANNEL_TYPE) continue;
      if (!String((g.extra || {}).token || '').trim()) continue;
      out.push(ref);
    }
    return out;
  }
}
