import { BotDiagnosticsService } from './bot-diagnostics.service.js';
import {
  aggregateRouteStatuses, aggregateRouteCounts, RouteTrace, ROUTE_FAILURE_TEXT, traceDetail,
} from './bot-route-status.js';

const trace = (over: Partial<RouteTrace>): RouteTrace => ({
  botId: 'bot-1',
  status: 'matched',
  eventType: 'message.received',
  seqId: 0,
  timestamp: 100,
  level: 'info',
  ...over,
});

describe('bot-route-status 路由状态聚合（对齐 LangBot event_route_trace）', () => {
  describe('aggregateRouteStatuses', () => {
    const bindings = [
      { id: 'r1', event_pattern: 'message.received', target_uuid: 'std', enabled: true, order: 0 },
      { id: 'r2', event_pattern: 'message.received', target_uuid: 'std', enabled: true, order: 1 },
    ];

    it('当前 binding 用最新 trace 覆盖，未处理的 binding 保留空状态骨架', () => {
      const r = aggregateRouteStatuses([
        trace({ bindingId: 'r1', status: 'matched', seqId: 1, timestamp: 100 }),
        trace({ bindingId: 'r1', status: 'delivered', seqId: 3, timestamp: 200 }),
        trace({ bindingId: 'r2', status: 'matched', seqId: 2, timestamp: 150 }),
      ], bindings);

      expect(r.routes).toHaveLength(2);
      expect(r.routes[0].last_status).toBe('delivered');
      expect(r.routes[0].seq_id).toBe(3);
      expect(r.routes[0].current).toBe(true);
      // 顺序仍按 binding 骨架，而不是 trace 时间
      expect(r.routes[1].binding_id).toBe('r2');
    });

    it('失败的路由带本地化原因（对齐 routeFailure 文案）', () => {
      const r = aggregateRouteStatuses([
        trace({ bindingId: 'r1', status: 'failed', failureCode: 'processor_not_found', seqId: 1 }),
      ], bindings);
      expect(r.routes[0].failure_text).toBe(ROUTE_FAILURE_TEXT.processor_not_found);
    });

    it('unmatched_events 取最近 10 条 not_matched，按时间倒序', () => {
      const items = Array.from({ length: 12 }, (_, i) =>
        trace({ status: 'not_matched', failureCode: 'route_not_found', seqId: i, timestamp: i }));
      const r = aggregateRouteStatuses(items, bindings);
      expect(r.unmatched_events).toHaveLength(10);
      expect(r.unmatched_events[0].timestamp).toBe(11);
      expect(r.unmatched_events[9].timestamp).toBe(2);
    });

    it('当前配置已删除的 binding 归入 stale_routes 并标记 current=false', () => {
      const r = aggregateRouteStatuses([
        trace({ bindingId: 'old-route', status: 'delivered', seqId: 9, timestamp: 50 }),
      ], bindings);
      expect(r.stale_routes).toHaveLength(1);
      expect(r.stale_routes[0].binding_id).toBe('old-route');
      expect(r.stale_routes[0].current).toBe(false);
      expect(r.routes.every((x) => x.last_status === null)).toBe(true);
    });
  });

  describe('BotDiagnosticsService.recordRouteTrace', () => {
    it('双写：trace 可按 bot 取出，同时作为 route-trace 日志进日志面板', () => {
      const diag = new BotDiagnosticsService();
      diag.recordRouteTrace({
        botId: 'bot-1', status: 'matched', eventType: 'message.received',
        bindingId: 'r1', eventPattern: 'message.received', targetUuid: 'std',
      });

      const traces = diag.routeTracesFor('bot-1');
      expect(traces).toHaveLength(1);
      expect(traces[0].status).toBe('matched');
      expect(traces[0].targetUuid).toBe('std');

      const { logs } = diag.logsForBot('bot-1', []);
      expect(logs).toHaveLength(1);
      expect(logs[0].metadata?.kind).toBe('event_route_trace');
    });

    it('trace 上限 200、重启清空语义（进程内滚动，不落库）', () => {
      const diag = new BotDiagnosticsService();
      for (let i = 0; i < 205; i += 1) {
        diag.recordRouteTrace({ botId: 'bot-1', status: 'matched', eventType: 'message.received' });
      }
      expect(diag.routeTracesFor('bot-1')).toHaveLength(200);
    });

    it('失败/拒绝状态记为 error 级，未命中记为 warning 级', () => {
      const diag = new BotDiagnosticsService();
      diag.recordRouteTrace({ botId: 'b', status: 'failed' });
      diag.recordRouteTrace({ botId: 'b', status: 'not_matched' });
      diag.recordRouteTrace({ botId: 'b', status: 'denied' });
      const traces = diag.routeTracesFor('b');
      expect(traces[0].level).toBe('error'); // denied
      expect(traces[1].level).toBe('warning'); // not_matched
      expect(traces[2].level).toBe('error'); // failed
    });
  });

  describe('近 24h 四类计数（对齐 LangBot route_counts_24h）', () => {
    const now = 1_700_000_000_000;
    const entry = (over = {}) => ({
      msgId: 'm', botId: 'bot-1', bindingId: 'r1', category: 'ai', ts: now - 1000, ...over,
    });

    it('按 binding 分组统计四类，滚动 24h 排除窗口外条目', () => {
      const counts = aggregateRouteCounts([
        entry({ msgId: '1', category: 'ai' }),
        entry({ msgId: '2', category: 'command' }),
        entry({ msgId: '3', category: 'plugin' }),
        entry({ msgId: '4', category: 'policy' }),
        entry({ msgId: '5', bindingId: 'r2', category: 'ai' }),
        entry({ msgId: '6', ts: now - 25 * 3600 * 1000, category: 'ai' }), // 窗口外
      ], now);
      expect(counts.r1).toEqual({ ai: 1, command: 1, plugin: 1, policy: 1 });
      expect(counts.r2).toEqual({ ai: 1, command: 0, plugin: 0, policy: 0 });
    });

    it('routeCountsForAsync 优先读 PG，PG 空/无 PG 时回落内存桶', async () => {
      const mem = new BotDiagnosticsService();
      mem.recordRouteCount({ msgId: 'm1', botId: 'bot-1', bindingId: 'r1', category: 'plugin' });
      // 无 store → 直接读内存
      expect(await mem.routeCountsForAsync('bot-1')).toEqual({
        r1: { ai: 0, command: 0, plugin: 1, policy: 0 },
      });

      // 有 store 且 PG 有数据 → 用 PG（重启后仍准）
      const store = {
        record: jest.fn().mockResolvedValue(undefined),
        countsByBinding: jest.fn().mockResolvedValue({
          r1: { ai: 5, command: 0, plugin: 0, policy: 0 },
        }),
      };
      const diag = new BotDiagnosticsService(store as never);
      expect(await diag.routeCountsForAsync('bot-1')).toEqual({
        r1: { ai: 5, command: 0, plugin: 0, policy: 0 },
      });

      // PG 空 → 回落内存（双写写入内存桶）
      store.countsByBinding.mockResolvedValue({});
      diag.recordRouteCount({ msgId: 'm1', botId: 'bot-1', bindingId: 'r1', category: 'ai' });
      expect(await diag.routeCountsForAsync('bot-1')).toEqual({
        r1: { ai: 1, command: 0, plugin: 0, policy: 0 },
      });
      // 双写触发 PG record（带 ts）
      expect(store.record).toHaveBeenCalledWith(expect.objectContaining({
        msgId: 'm1', botId: 'bot-1', bindingId: 'r1', category: 'ai',
      }));
    });

    it('diag.recordRouteCount 按 msgId 去重、后写覆盖前写', () => {
      const diag = new BotDiagnosticsService();
      diag.recordRouteCount({ msgId: 'm1', botId: 'bot-1', bindingId: 'r1', category: 'plugin' });
      diag.recordRouteCount({ msgId: 'm1', botId: 'bot-1', bindingId: 'r1', category: 'ai' });
      diag.recordRouteCount({ msgId: 'm2', botId: 'bot-1', bindingId: 'r1', category: 'command' });
      expect(diag.routeCountsFor('bot-1')).toEqual({
        r1: { ai: 1, command: 1, plugin: 0, policy: 0 },
      });
    });

    it('聚合把 counts_24h 补齐到每条 route（含零值）', () => {
      const r = aggregateRouteStatuses([], [{ id: 'r1' }, { id: 'r2' }], { r1: { ai: 3, command: 0, plugin: 0, policy: 0 } });
      expect(r.routes[0].counts_24h).toEqual({ ai: 3, command: 0, plugin: 0, policy: 0 });
      expect(r.routes[1].counts_24h).toEqual({ ai: 0, command: 0, plugin: 0, policy: 0 });
    });
  });

  it('traceDetail 的 metadata.kind 与字段对齐 LangBot', () => {
    const d = traceDetail({
      botId: 'b', status: 'delivered', eventType: 'message.received',
      bindingId: 'r1', targetUuid: 'std', failureCode: null,
    });
    expect(d.kind).toBe('event_route_trace');
    expect(d.event_type).toBe('message.received');
    expect(d.status).toBe('delivered');
    expect(d.binding_id).toBe('r1');
    expect(d.target_uuid).toBe('std');
    expect(d).toHaveProperty('run_id', null);
  });
});
