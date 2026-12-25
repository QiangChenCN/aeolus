import { Injectable, Logger } from '@nestjs/common';
import AiBot from '@wecom/aibot-node-sdk';
import type { WSClientOptions } from '@wecom/aibot-node-sdk';
import { BotConfigService, CredentialGroup } from '../bot-config.service.js';

type WsClient = InstanceType<typeof AiBot.WSClient>;

/**
 * 企业微信智能机器人长连接客户端提供方（多凭据分组，对齐 DingtalkClientProvider）。
 *
 * 每个凭据分组按 `id`（即 bot 的 credentialsRef）懒建 / 重建一个独立的 WSClient；
 * 凭据变化（前端保存后 reload）时 invalidate() 清缓存，下次按新签名重建。
 * 某分组凭据缺失 / 未启用 / 渠道非 wecom 时返回 null，网关据此不为该分组建连。
 *
 * 凭据映射：clientId → 企微 BotID，secret → 长连接专用 Secret（长连接模式不使用
 * Token/EncodingAESKey，也不需要加解密，见企微官方文档「智能机器人长连接」）。
 */
@Injectable()
export class WecomClientProvider {
  private readonly logger = new Logger(WecomClientProvider.name);
  private cache = new Map<string, { client: WsClient; sig: string }>();

  constructor(private readonly cfg: BotConfigService) {}

  /** 取某分组的真实凭据（含明文 secret，仅供内部建连）。 */
  getGroup(ref: string): CredentialGroup | null {
    return this.cfg.getGroup(ref);
  }

  /** 取某分组的 WSClient；凭据缺失 / 未启用 / 渠道不符返回 null。 */
  getClient(ref: string): WsClient | null {
    const g = this.cfg.getGroup(ref);
    if (!g || !g.enabled || !g.clientId || !g.secret) return null;
    if ((g.type || 'dingtalk') !== 'wecom') return null;
    const s = `${g.clientId}|${g.secret}`;
    const hit = this.cache.get(ref);
    if (hit && hit.sig === s) return hit.client;
    const options: WSClientOptions = {
      botId: g.clientId,
      secret: g.secret,
      maxReconnectAttempts: -1,
      maxAuthFailureAttempts: -1,
      logger: {
        debug: (m: string) => this.logger.debug(m),
        info: (m: string) => this.logger.log(m),
        warn: (m: string) => this.logger.warn(m),
        error: (m: string) => this.logger.error(m),
      },
    };
    const client = new AiBot.WSClient(options);
    this.cache.set(ref, { client, sig: s });
    return client;
  }

  getClientId(ref: string): string {
    const g = this.cfg.getGroup(ref);
    return (g && (g.type || 'dingtalk') === 'wecom') ? g.clientId : '';
  }

  /** 所有「企微渠道、已启用且凭据完整」的分组 id（供本网关决定建连）。 */
  availableRefs(): string[] {
    return this.cfg
      .listGroups()
      .filter((g) => g.enabled && g.hasSecret && g.clientId && g.type === 'wecom')
      .map((g) => g.id);
  }

  /** 凭据变化后让所有缓存失效（reload 时调用，旧连接由网关统一断开）。 */
  invalidate(): void {
    this.cache.clear();
  }

  /** 单个 ref 断开后使缓存失效，避免再次启用时复用已断开的 WSClient。 */
  invalidateRef(ref: string): void {
    this.cache.delete(ref);
  }
}
