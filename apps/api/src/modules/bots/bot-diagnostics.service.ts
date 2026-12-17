import { Injectable } from '@nestjs/common';

/** 可观测事件类型：覆盖消息入口、分发、回复、异常、去重、连接与配置变更。 */
export type BotEventKind =
  | 'message_in'
  | 'dispatch'
  | 'reply'
  | 'error'
  | 'duplicate'
  | 'connection'
  | 'config';

export interface BotEvent {
  ts: string;
  kind: BotEventKind;
  message: string;
  channel?: string;
  ref?: string;
  botId?: string;
  detail?: Record<string, unknown>;
}

export interface BotEventStats {
  messages: number;
  replies: number;
  errors: number;
  duplicates: number;
}

const MAX_EVENTS = 200;

/**
 * 轻量诊断服务：进程内环形缓冲 + 计数，不引入额外存储。
 *
 * 借鉴 LangBot 的 EventLogger / MonitoringService：把「消息有没有进来、
 * 交给谁、回复了什么、哪里报错」变成可查询的数据，配合 /api/bot/diagnostics
 * 暴露给管理端。进程重启后清空是有意设计——它不是审计日志。
 */
@Injectable()
export class BotDiagnosticsService {
  private readonly events: BotEvent[] = [];
  private readonly stats: BotEventStats = { messages: 0, replies: 0, errors: 0, duplicates: 0 };

  record(
    kind: BotEventKind,
    message: string,
    meta: { channel?: string; ref?: string; botId?: string; detail?: Record<string, unknown> } = {},
  ): void {
    const event: BotEvent = {
      ts: new Date().toISOString(),
      kind,
      message,
      ...(meta.channel ? { channel: meta.channel } : {}),
      ...(meta.ref ? { ref: meta.ref } : {}),
      ...(meta.botId ? { botId: meta.botId } : {}),
      ...(meta.detail ? { detail: meta.detail } : {}),
    };
    this.events.unshift(event);
    if (this.events.length > MAX_EVENTS) this.events.length = MAX_EVENTS;
    if (kind === 'message_in') this.stats.messages++;
    else if (kind === 'reply') this.stats.replies++;
    else if (kind === 'error') this.stats.errors++;
    else if (kind === 'duplicate') this.stats.duplicates++;
  }

  list(limit = 100): BotEvent[] {
    const n = Math.max(0, Math.min(MAX_EVENTS, Math.floor(limit)));
    return this.events.slice(0, n).map((e) => ({ ...e }));
  }

  snapshot(limit = 100): { events: BotEvent[]; stats: BotEventStats } {
    return { events: this.list(limit), stats: { ...this.stats } };
  }
}
