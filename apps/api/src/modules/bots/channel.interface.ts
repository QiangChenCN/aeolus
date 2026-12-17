/** 渠道抽象层：把「机器人控制面」与具体 IM 渠道解耦。 */

export { CHANNEL_TYPES, isChannelType } from './channel-manifest';
export type { ChannelManifest, CredentialFieldDef } from './channel-manifest';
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
}

/** 多网关注入令牌（显式数组工厂，规避 Symbol+multi 在部分 Nest 版本的坑）。 */
export const GATEWAYS = Symbol('BOT_GATEWAYS');
