import { describe, it, expect } from 'vitest';
import {
  normalizeRouteStatuses, routeStatusLabel, routeStatusDetail, formatRouteStatusTime,
} from '../../src/features/bot-console/bot-route-status.js';

describe('路由状态记录展示（对齐 LangBot matchRecords）', () => {
  const rec = (over = {}) => ({
    binding_id: 'r1', last_status: 'delivered', timestamp: 100, seq_id: 3, ...over,
  });

  it('合并三态、丢弃从未运行的空骨架、按时间倒序', () => {
    const payload = {
      routes: [
        rec({ binding_id: 'r1', last_status: 'delivered', timestamp: 100 }),
        rec({ binding_id: 'r2', last_status: null, timestamp: null, seq_id: null }),
      ],
      stale_routes: [rec({ binding_id: 'old', last_status: 'matched', timestamp: 200 })],
      unmatched_events: [rec({ binding_id: null, status: 'not_matched', last_status: 'not_matched', timestamp: 150 })],
    };
    const out = normalizeRouteStatuses(payload);
    expect(out).toHaveLength(3);
    expect(out.map((x) => x.timestamp)).toEqual([200, 150, 100]);
    expect(out.every((x) => !!x.key)).toBe(true);
  });

  it('空 payload 返回空列表', () => {
    expect(normalizeRouteStatuses()).toEqual([]);
  });

  it('五态文案逐字对齐，未知状态回退原文', () => {
    expect(routeStatusLabel('matched')).toBe('已命中');
    expect(routeStatusLabel('delivered')).toBe('已投递');
    expect(routeStatusLabel('not_matched')).toBe('未命中');
    expect(routeStatusLabel('denied')).toBe('denied');
    expect(routeStatusLabel(undefined)).toBe('暂无运行记录');
  });

  it('失败码本地化原因优先于通用详情', () => {
    expect(routeStatusDetail({ last_status: 'failed', failure_text: '所选处理器不可用。' }))
      .toBe('所选处理器不可用。');
    expect(routeStatusDetail({ last_status: 'matched' })).toBe('此路由已命中事件。');
  });

  it('时间戳按本地化格式输出', () => {
    expect(formatRouteStatusTime(0)).toBe('');
    expect(formatRouteStatusTime(1700000000)).toBe(new Date(1700000000 * 1000).toLocaleString());
  });
});
