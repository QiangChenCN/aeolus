import { Injectable } from '@nestjs/common';
import { BotDiagnosticsService } from './bot-diagnostics.service.js';
import {
  BotMonitoringStoreService, type BotErrorRecord, type BotLlmCallRecord,
} from './bot-monitoring-store.service.js';
import { BotToolCallService } from './bot-tool-call.service.js';

/**
 * 一条流水线运行日志（按消息聚合）。
 *
 * 对齐 LangBot 的 PipelineMonitoringTab：按 pipeline 过滤最近消息，展示命中/投递/
 * 失败与耗时。本项目的对应数据来源：
 *  - 命中/投递/失败：路由 trace（target_type='pipeline' + target_uuid=流水线 id）；
 *  - 耗时/处理器调用：工具调用记录（处理器执行本身记为一次工具调用）；
 *  - 消息正文：会话监控消息；错误/模型调用：监控库里 pipeline_id 匹配的记录。
 */
export interface PipelineRunRecord {
  id: string;
  timestamp: string;
  messageId: string;
  sessionId: string;
  text: string;
  status: 'success' | 'failed';
  /** 命中的路由数。 */
  hit: number;
  /** 成功投递给处理器的次数。 */
  delivered: number;
  /** 失败的路由数。 */
  failure: number;
  /** 处理器执行耗时之和（毫秒）。 */
  durationMs: number;
  reason: string;
}

export interface PipelineRunOverview {
  total: number;
  success: number;
  failed: number;
  /** 成功率 0–100（保留一位小数）。 */
  successRate: number;
  /** 平均耗时（毫秒）。 */
  avgDurationMs: number;
}

export interface PipelineRunView {
  overview: PipelineRunOverview;
  runs: PipelineRunRecord[];
  errors: BotErrorRecord[];
  llmCalls: BotLlmCallRecord[];
}

@Injectable()
export class BotPipelineRunsService {
  constructor(
    private readonly diag: BotDiagnosticsService,
    private readonly monitor: BotMonitoringStoreService,
    private readonly toolCalls: BotToolCallService,
  ) {}

  /** 某条流水线最近的运行日志（先聚合全部算总览，再截取 limit 条展示）。 */
  async view(pipelineId: string, limit = 50): Promise<PipelineRunView> {
    const id = String(pipelineId || '');
    const n = Math.max(1, Math.min(200, Number(limit) || 50));
    const [messages, tools, errors, llmCalls, traces] = await Promise.all([
      this.monitor.listMessages({ pipelineId: id }),
      this.toolCalls.list({ pipelineId: id, limit: 500 }),
      this.monitor.listErrors({ pipelineId: id }),
      this.monitor.listLlmCalls({ pipelineId: id }),
      Promise.resolve(this.diag.routeTracesForPipeline(id)),
    ]);

    const byMessage = new Map<string, PipelineRunRecord>();
    const touch = (
      messageId: string, sessionId: string, ts: number, text = '',
    ): PipelineRunRecord => {
      const key = messageId || `${sessionId || 'unknown'}:${ts}`;
      let row = byMessage.get(key);
      if (!row) {
        row = {
          id: key,
          timestamp: new Date(ts).toISOString(),
          messageId,
          sessionId,
          text,
          status: 'success',
          hit: 0,
          delivered: 0,
          failure: 0,
          durationMs: 0,
          reason: '',
        };
        byMessage.set(key, row);
      } else if (text && !row.text) {
        row.text = text;
      }
      return row;
    };

    for (const m of messages) {
      touch(m.id, m.session_id, m.ts, m.message_content);
    }
    for (const t of tools.records) {
      const ts = Date.parse(t.timestamp);
      const row = touch(t.message_id, t.session_id, Number.isFinite(ts) ? ts : 0);
      row.durationMs += Number(t.duration) || 0;
      if (t.status === 'error') {
        row.status = 'failed';
        row.reason = row.reason || t.error_message || '处理器执行失败';
      }
    }
    for (const tr of traces) {
      const row = touch(
        String(tr.details?.messageId || ''),
        String(tr.details?.sessionId || ''),
        tr.timestamp * 1000,
      );
      if (tr.status === 'matched') row.hit += 1;
      else if (tr.status === 'delivered') row.delivered += 1;
      else if (tr.status === 'failed') {
        row.failure += 1;
        row.status = 'failed';
        row.reason = row.reason || tr.reason || tr.failureCode || '';
      }
    }
    for (const e of errors) {
      const row = touch(e.message_id, e.session_id, e.ts);
      row.status = 'failed';
      row.reason = row.reason || e.error_message;
    }

    const all = [...byMessage.values()].sort(
      (a, b) => Date.parse(b.timestamp) - Date.parse(a.timestamp),
    );
    const total = all.length;
    const failed = all.filter((r) => r.status === 'failed').length;
    const totalDuration = all.reduce((sum, r) => sum + r.durationMs, 0);
    return {
      overview: {
        total,
        success: total - failed,
        failed,
        successRate: total ? Math.round(((total - failed) / total) * 1000) / 10 : 0,
        avgDurationMs: total ? Math.round(totalDuration / total) : 0,
      },
      runs: all.slice(0, n),
      errors: errors.slice(-n).reverse(),
      llmCalls: llmCalls.slice(-n).reverse(),
    };
  }
}
