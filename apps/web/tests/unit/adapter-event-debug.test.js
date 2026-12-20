import { describe, it, expect } from 'vitest';
import {
  ADAPTER_EVENT_METADATA_KIND,
  MAX_VISIBLE_EVENTS,
  POLL_INTERVAL_MS,
  eventPatternDescription,
  eventPatternLabel,
  findEventPreview,
  latestSeqId,
  mergeObservedEvents,
  observedEventFromLog,
  selectNewAdapterEvents,
} from '../../src/features/bot-console/adapter-event-debug.js';

/**
 * 平台事件调试（对齐 LangBot 的 AdapterEventDebugDialog）。
 *
 * 口径：轮询 1200ms、请求 { from_index: -1, max_count: 100 }、
 * 只认 metadata.kind === 'adapter_event_received'、最多留 50 条并降序。
 */
function adapterLog(seqId, eventType = 'message.received', eventData = {}) {
  return {
    seq_id: seqId,
    timestamp: 1700000000,
    level: 'debug',
    text: `平台适配器收到 ${eventType}`,
    metadata: {
      kind: ADAPTER_EVENT_METADATA_KIND,
      event_type: eventType,
      event_data: eventData,
    },
  };
}

describe('平台事件调试', () => {
  it('轮询间隔与展示上限与 LangBot 一致', () => {
    expect(POLL_INTERVAL_MS).toBe(1200);
    expect(MAX_VISIBLE_EVENTS).toBe(50);
  });

  it('只从 adapter_event_received 的日志里提取事件', () => {
    const event = observedEventFromLog(adapterLog(7, 'message.received', { text: 'hi' }));
    expect(event).toEqual({
      seqId: 7,
      timestamp: 1700000000,
      eventType: 'message.received',
      eventData: { text: 'hi' },
    });
  });

  it('seq_id 为 0 时直接保留数值，不被吞掉', () => {
    expect(observedEventFromLog(adapterLog(0)).seqId).toBe(0);
    expect(latestSeqId([{ seq_id: 0 }, { seq_id: -1 }])).toBe(0);
  });

  it('普通日志与缺 event_type 的日志都被忽略', () => {
    expect(observedEventFromLog({ seq_id: 1, metadata: null })).toBeNull();
    expect(observedEventFromLog({ seq_id: 1, metadata: { kind: 'other' } })).toBeNull();
    expect(observedEventFromLog({
      seq_id: 1,
      metadata: { kind: ADAPTER_EVENT_METADATA_KIND },
    })).toBeNull();
  });

  it('取日志里的最大 seq_id', () => {
    expect(latestSeqId([])).toBe(-1);
    expect(latestSeqId([{ seq_id: 3 }, { seq_id: 9 }, { seq_id: 5 }])).toBe(9);
  });

  it('只取基线之后新增的适配器事件', () => {
    const logs = [adapterLog(1), adapterLog(2), { seq_id: 3, metadata: null }];
    const events = selectNewAdapterEvents(logs, 1);
    expect(events).toHaveLength(1);
    expect(events[0].seqId).toBe(2);
  });

  it('seq_id 为 0 的事件仍能被基线 0 之后筛出', () => {
    const events = selectNewAdapterEvents([adapterLog(0), adapterLog(1)], -1);
    expect(events.map((e) => e.seqId)).toEqual([0, 1]);
  });

  it('合并后按 seq_id 降序并去重', () => {
    const merged = mergeObservedEvents(
      [{ seqId: 1 }, { seqId: 3 }],
      [{ seqId: 3 }, { seqId: 2 }],
    );
    expect(merged.map((e) => e.seqId)).toEqual([3, 2, 1]);
  });

  it('超过上限时只保留最新的 50 条', () => {
    const many = Array.from({ length: 60 }, (_, i) => ({ seqId: i + 1 }));
    const merged = mergeObservedEvents([], many);
    expect(merged).toHaveLength(MAX_VISIBLE_EVENTS);
    expect(merged[0].seqId).toBe(60);
  });

  it('事件预览优先取 message_text / text / action', () => {
    expect(findEventPreview({ text: '在吗' })).toBe('在吗');
    expect(findEventPreview({ message_text: '你好' })).toBe('你好');
    expect(findEventPreview({ action: 'click' })).toBe('click');
    expect(findEventPreview({ other: 'x' })).toBeNull();
  });

  it('预览会递归进嵌套对象', () => {
    expect(findEventPreview({ payload: { text: '深层' } })).toBe('深层');
  });

  it('过长的预览被截断', () => {
    const long = 'a'.repeat(200);
    const preview = findEventPreview({ text: long });
    expect(preview.length).toBe(161);
    expect(preview.endsWith('…')).toBe(true);
  });
});

describe('事件标签与说明（对齐 eventPatternLabel/eventPatternDescription）', () => {
  it('支持 * 与 ns.* 通配', () => {
    expect(eventPatternLabel('*')).toBe('全部事件');
    expect(eventPatternDescription('*')).toBe('匹配此适配器收到的全部事件。');
    expect(eventPatternLabel('message.*')).toBe('message.*');
    expect(eventPatternDescription('message.*')).toBe('匹配消息接收、编辑、删除和表态事件。');
    expect(eventPatternDescription('unknown.*')).toBe('匹配所有unknown事件。');
  });

  it('全量 eventNames / eventDescriptions 都可用', () => {
    expect(eventPatternLabel('message.received')).toBe('收到消息');
    expect(eventPatternDescription('message.received')).toBe('用户或群组向机器人发送新消息。');
    expect(eventPatternLabel('friend_request.received')).toBe('收到好友请求');
    expect(eventPatternDescription('bot.muted')).toBe('机器人在群组中被禁言。');
  });

  it('未知事件回退原字符串与自定义说明', () => {
    expect(eventPatternLabel('MessageReceived')).toBe('MessageReceived');
    expect(eventPatternDescription('MessageReceived')).toBe('自定义或暂未提供说明的事件。');
  });
});
