import { Inject, Injectable } from '@nestjs/common';
import { ChannelGateway, ChannelConnection, GATEWAYS, GatewayReloadResult } from './channel.interface.js';

/** 带渠道标记的连接快照（聚合后供前端区分展示）。 */
export interface AggregatedConnection extends ChannelConnection {
  channel: string;
}

export interface AggregatedReloadResult extends GatewayReloadResult {
  channels: Record<string, GatewayReloadResult>;
}

/**
 * 网关聚合器：控制面只依赖它，不感知具体渠道实现。
 *
 * reload()：凭据内容变化后的全量重建（保留历史语义）。
 * sync()：仅实例启停/绑定变化后的增量同步——网关按 ref 建/断，避免无关连接抖动。
 */
@Injectable()
export class BotGatewayService {
  constructor(@Inject(GATEWAYS) private readonly gateways: ChannelGateway[]) {}

  async reload(): Promise<AggregatedReloadResult> {
    return this.aggregate((g) => g.reload());
  }

  async sync(refs: string[]): Promise<AggregatedReloadResult> {
    return this.aggregate((g) => (g.sync ? g.sync(refs) : g.reload()));
  }

  private async aggregate(
    invoke: (gateway: ChannelGateway) => Promise<GatewayReloadResult>,
  ): Promise<AggregatedReloadResult> {
    const channels: Record<string, GatewayReloadResult> = {};
    const results = await Promise.all(
      this.gateways.map(async (g) => {
        try {
          const r = await invoke(g);
          channels[g.channel] = r;
          return r;
        } catch (e) {
          const r: GatewayReloadResult = { ok: false, started: false, detail: (e as Error).message };
          channels[g.channel] = r;
          return r;
        }
      }),
    );
    const started = results.some((r) => r.started);
    const failed = results.filter((r) => !r.ok);
    const detail = failed.length
      ? `${failed.length} 个渠道重载失败：${failed.map((r) => r.detail).join('；')}`
      : results.map((r) => r.detail).filter(Boolean).join('；') || (started ? '已重连' : '无可用连接');
    return { ok: failed.length === 0, started, detail, channels };
  }

  /** 所有渠道的连接快照。 */
  listConnections(): AggregatedConnection[] {
    return this.gateways.flatMap((g) =>
      g.listConnections().map((c) => ({ ...c, channel: g.channel })),
    );
  }

  /** 是否至少有一个渠道真实建立连接。 */
  isConnected(): boolean {
    return this.gateways.some((g) => g.isConnected());
  }
}
