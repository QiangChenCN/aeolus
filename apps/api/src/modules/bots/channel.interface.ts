/** 渠道抽象层：把「机器人控制面」与具体 IM 渠道解耦。 */

export { CHANNEL_TYPES, isChannelType } from './channel-manifest.js';
export type { ChannelManifest, CredentialFieldDef } from './channel-manifest.js';
/** 兼容旧代码中的渠道类型标注；清单驱动后取值仍为 string。 */
export type ChannelType = string;

/** 统一连接快照（前端状态列 / 网关自检共用）。 */
export interface ChannelConnection {
  ref: string;
  clientId: string;
  connected: boolean;
  missingCredential: boolean;
}

/** 网关重载结果。 */
export interface GatewayReloadResult {
  ok: boolean;
  started: boolean;
  detail: string;
}

/**
 * 渠道网关契约。新增渠道时新建实现并在 bots.module.ts 的 GATEWAYS 注册。
 * sync() 为可选增量同步：只建/断变化的 ref；未实现时聚合器回退到 reload()。
 */
export interface ChannelGateway {
  readonly channel: string;
  reload(): Promise<GatewayReloadResult>;
  sync?(refs: string[]): Promise<GatewayReloadResult>;
  listConnections(): ChannelConnection[];
  isConnected(): boolean;
  /**
   * 主动向会话发一条消息（会话提醒等「到点说话」的场景）。
   *
   * 没有入站消息就没有回执 webhook，只能走平台的主动发送接口。
   * 渠道未实现时该方法不存在——调用方据此如实告知「该渠道不支持主动发送」，
   * 不伪造发送成功。
   */
  sendMessage?(params: ProactiveSendParams): Promise<ProactiveSendResult>;
}

/** 主动发送的入参。 */
export interface ProactiveSendParams {
  /** 凭据分组 ref（多连接网关据此选连接）。 */
  ref: string;
  /** 目标类型：群 / 人。 */
  targetType: 'person' | 'group';
  /** 目标 id（群 id / 用户 id）。 */
  targetId: string;
  /** 正文。 */
  text: string;
  /** 标题（部分渠道用于消息卡片标题）。 */
  title?: string;
}

/** 主动发送的结果。 */
export interface ProactiveSendResult {
  ok: boolean;
  detail: string;
}

/** 多网关注入令牌（显式数组工厂，规避 Symbol+multi 在部分 Nest 版本的坑）。 */
export const GATEWAYS = Symbol('BOT_GATEWAYS');
