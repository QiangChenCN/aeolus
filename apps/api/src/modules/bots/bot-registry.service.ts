import { Inject, Injectable } from '@nestjs/common';
import { BOTS, Bot, BotReply, IncomingMessage } from './bot.interface';
import { BotManifestService } from './bot-manifest.service';
import { BotConfigService, normalizeChannelType, supportsStreamTyping } from './bot-config.service';
import { BotMessagePipeline } from './bot-pipeline';

/**
 * bot 注册表（控制面）：持有全部实例定义，提供状态查询、绑定校验、连接目标计算。
 *
 * 消息分发已下沉到 BotMessagePipeline（去重 → 异常隔离 → 路由执行），
 * 注册表只负责「谁存在、谁启用、该连哪些 ref」以及兼容旧调用方的 API。
 */
@Injectable()
export class BotRegistryService {
  constructor(
    @Inject(BOTS) private readonly bots: Bot[],
    private readonly manifest: BotManifestService,
    private readonly cfg: BotConfigService,
    private readonly pipeline: BotMessagePipeline,
  ) {}

  refOf(botId: string): string | undefined {
    return this.manifest.getCredentialsRef(botId);
  }

  /** 凭据分组渠道必须与实例渠道一致；凭据缺失时不拦截（由网关标记 missingCredential）。 */
  channelMismatch(bot: Bot, ref: string): boolean {
    const group = this.cfg.getGroup(ref);
    if (!group) return false;
    return normalizeChannelType(group.type) !== normalizeChannelType(bot.type);
  }

  get(botId: string): Bot | undefined {
    return this.bots.find((b) => b.botId === botId);
  }

  timeoutForRef(ref: string): number {
    for (const b of this.bots) {
      if (!this.manifest.getEnabled(b.botId)) continue;
      if (this.refOf(b.botId) !== ref) continue;
      if (this.channelMismatch(b, ref)) continue;
      return this.manifest.getQueryTimeout(b.botId);
    }
    return this.manifest.getDefaultQueryTimeout();
  }

  /** AI 卡片打字效果按凭据分组 + 渠道能力判定，与实例启停/绑定顺序无关。 */
  typingEnabledForRef(ref: string): boolean {
    const group = this.cfg.getGroup(ref);
    if (!group || !supportsStreamTyping(group.type)) return false;
    return group.aiCardTyping !== false;
  }

  /** 经消息管线分发：切面与路由均可在管线中扩展，注册表不再感知具体处理逻辑。 */
  dispatch(msg: IncomingMessage, ref: string): Promise<BotReply | void> {
    return this.pipeline.run({ msg, ref, metadata: {} });
  }

  setEnabled(botId: string, enabled: boolean): boolean {
    return this.manifest.setEnabled(botId, enabled);
  }

  setCredentialsRef(botId: string, ref: string): boolean {
    return this.manifest.setCredentialsRef(botId, ref);
  }

  /** 启用且渠道一致的实例所引用的凭据分组集合（供网关决定建连）。 */
  activeRefs(): string[] {
    const refs = new Set<string>();
    for (const b of this.bots) {
      if (!this.manifest.getEnabled(b.botId)) continue;
      const r = this.refOf(b.botId);
      if (r && !this.channelMismatch(b, r)) refs.add(r);
    }
    return [...refs];
  }

  listStatus(): {
    botId: string;
    displayName: string;
    type: string;
    enabled: boolean;
    credentialsRef?: string;
    queryTimeout?: number;
  }[] {
    return this.bots.map((b) => ({
      botId: b.botId,
      displayName: this.manifest.getDisplayName(b.botId),
      type: b.type,
      enabled: this.manifest.getEnabled(b.botId),
      credentialsRef: this.manifest.getCredentialsRef(b.botId),
      queryTimeout: this.manifest.getQueryTimeout(b.botId),
    }));
  }
}
