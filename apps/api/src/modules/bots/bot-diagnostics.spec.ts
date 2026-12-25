import {
  ADAPTER_EVENT_METADATA_KIND,
  BotDiagnosticsService,
  compactEventData,
  EVENT_DATA_MAX_STRING_BYTES,
  MAX_LOG_TEXT_CHARS,
} from './bot-diagnostics.service.js';
import { BotMonitoringStoreService } from './bot-monitoring-store.service.js';

/**
 * 平台事件调试的数据面（对齐 LangBot 的 _record_adapter_event / logger.get_logs）。
 *
 * 覆盖三件事：原始事件数据的裁剪规则、适配器事件的落库形状、按机器人过滤的日志分页。
 */
describe('平台适配器原始事件', () => {
  let diag: BotDiagnosticsService;

  beforeEach(() => {
    diag = new BotDiagnosticsService();
  });

  describe('compactEventData', () => {
    it('跳过私有字段与平台对象', () => {
      const out = compactEventData({
        _private: 'x',
        source_platform_object: { a: 1 },
        keep: 'yes',
      });
      expect(out).toEqual({ keep: 'yes' });
    });

    it('保留布尔与数字，原样返回', () => {
      const out = compactEventData({ ok: true, count: 3, ratio: 1.5, empty: null });
      expect(out).toEqual({ ok: true, count: 3, ratio: 1.5, empty: null });
    });

    it('超长字符串按 UTF-8 字节数丢弃', () => {
      const long = '字'.repeat(EVENT_DATA_MAX_STRING_BYTES);
      const out = compactEventData({ long, short: 'ok' });
      expect(out.short).toBe('ok');
      expect(out.long).toBeUndefined();
    });

    it('多字节字符按字节而非字符计数', () => {
      // 200 个汉字 = 600 字节 > 512，应被丢弃
      const out = compactEventData({ text: '汉'.repeat(200) });
      expect(out.text).toBeUndefined();
    });

    it('对象按序列化后的字节数判断', () => {
      const out = compactEventData({
        small: { a: 1 },
        big: { a: 'x'.repeat(600) },
      });
      expect(out.small).toEqual({ a: 1 });
      expect(out.big).toBeUndefined();
    });

    it('无法序列化的值被跳过而不是抛错', () => {
      const circular: Record<string, unknown> = {};
      circular.self = circular;
      const out = compactEventData({ circular, ok: 1 });
      expect(out.ok).toBe(1);
      expect(out.circular).toBeUndefined();
    });
  });

  describe('recordAdapterEvent', () => {
    it('写入 debug 级事件，metadata 结构与 LangBot 一致', () => {
      diag.recordAdapterEvent({
        eventType: 'MessageReceived',
        eventData: { text: '在吗' },
        adapter: 'dingtalk',
        ref: 'dingtalk:abc',
        sessionId: 'c1',
      });
      const [event] = diag.list(10);
      expect(event.kind).toBe('adapter-event');
      expect(event.level).toBe('debug');
      expect(event.ref).toBe('dingtalk:abc');
      expect(event.detail).toEqual({
        kind: ADAPTER_EVENT_METADATA_KIND,
        event_type: 'MessageReceived',
        event_data: { text: '在吗' },
        adapter: 'dingtalk',
        bot_uuid: '',
      });
    });
  });

  describe('logsForBot', () => {
    beforeEach(() => {
      diag.record('message_in', '收到消息 m1', { botId: 'bot-a', ref: 'r1' });
      diag.recordAdapterEvent({
        eventType: 'MessageReceived',
        eventData: { text: 'hi' },
        adapter: 'dingtalk',
        ref: 'r1',
      });
      diag.record('reply', '回复 ok', { botId: 'bot-a', ref: 'r1' });
      diag.record('message_in', '别人的消息', { botId: 'bot-b', ref: 'r2' });
    });

    it('seq_id 从 0 开始（对齐 LangBot logger.py）', () => {
      const { logs } = diag.logsForBot('bot-a', ['r1'], -1, 100);
      expect(logs[0].seq_id).toBe(0);
      expect(logs.map((l) => l.seq_id)).toEqual([0, 1, 2]);
    });

    it('默认 max_count 为 10（对齐 LangBot bots.py:204-205）', () => {
      const fresh = new BotDiagnosticsService();
      for (let i = 0; i < 12; i += 1) fresh.record('message_in', `m${i}`, { botId: 'bot-def' });
      const { logs, total_count } = fresh.logsForBot('bot-def', []);
      expect(total_count).toBe(12);
      expect(logs).toHaveLength(10);
      expect(logs[0].text).toBe('m2');
      expect(logs[9].text).toBe('m11');
    });

    it('只返回本机器人的日志与其凭据分组上的适配器原始事件', () => {
      const { logs } = diag.logsForBot('bot-a', ['r1'], -1, 100);
      const texts = logs.map((l) => l.text);
      expect(texts).toContain('收到消息 m1');
      expect(texts).toContain('平台适配器收到 MessageReceived');
      expect(texts).toContain('回复 ok');
      expect(texts).not.toContain('别人的消息');
    });

    it('输出字段名对齐 LangBot 的 BotLog', () => {
      const { logs, total_count } = diag.logsForBot('bot-a', ['r1'], -1, 100);
      expect(total_count).toBe(3);
      expect(Object.keys(logs[0]).sort()).toEqual(
        ['images', 'level', 'message_session_id', 'metadata', 'seq_id', 'text', 'timestamp'].sort(),
      );
      expect(typeof logs[0].timestamp).toBe('number');
    });

    it('按 max_count 截断并保留最新的条目', () => {
      const { logs } = diag.logsForBot('bot-a', ['r1'], -1, 1);
      expect(logs).toHaveLength(1);
      expect(logs[0].text).toBe('回复 ok');
    });

    it('from_index 指定起点时只返回该序号及之前', () => {
      const all = diag.logsForBot('bot-a', ['r1'], -1, 100).logs;
      const mid = all[1].seq_id;
      const { logs } = diag.logsForBot('bot-a', ['r1'], mid, 100);
      expect(logs.every((l) => l.seq_id <= mid)).toBe(true);
    });

    it('max_count 为 0 时只回总数', () => {
      const { logs, total_count } = diag.logsForBot('bot-a', ['r1'], -1, 0);
      expect(logs).toHaveLength(0);
      expect(total_count).toBe(3);
    });

    it('未知机器人返回空列表', () => {
      const { logs, total_count } = diag.logsForBot('nobody', [], -1, 100);
      expect(logs).toHaveLength(0);
      expect(total_count).toBe(0);
    });

    it('超长日志按 LangBot 上限截断并带标记', () => {
      diag.record('message_in', 'x'.repeat(MAX_LOG_TEXT_CHARS + 100), { botId: 'bot-long' });
      const { logs } = diag.logsForBot('bot-long', [], -1, 10);
      expect(logs[0].text.length).toBe(MAX_LOG_TEXT_CHARS);
      expect(logs[0].text.endsWith('\n[log truncated]')).toBe(true);
    });
  });

  describe('错误落进监控表', () => {
    it('error / llm-error 事件写成一条错误记录，带会话与机器人归属', async () => {
      const store = new BotMonitoringStoreService({ isEnabled: false, query: async () => [] } as never);
      const d = new BotDiagnosticsService(undefined, store);
      d.record('error', '消息处理异常: boom', {
        botId: 'bot-1', sessionId: 'person_u1',
        detail: { messageId: 'm1', botName: '机器人一' },
      });
      d.record('llm-error', '模型调用失败: HTTP 500', {
        sessionId: 'person_u2', detail: { session: 'person_u2' },
      });
      // 普通事件不写错误表。
      d.record('reply', '回复 ok', { botId: 'bot-1' });

      const errors = await store.listErrors({});
      expect(errors).toHaveLength(2);
      const first = errors.find((e) => e.session_id === 'person_u1');
      expect(first?.error_type).toBe('error');
      expect(first?.error_message).toContain('boom');
      expect(first?.bot_id).toBe('bot-1');
      expect(first?.bot_name).toBe('机器人一');
      expect(first?.message_id).toBe('m1');
      const second = errors.find((e) => e.session_id === 'person_u2');
      expect(second?.error_type).toBe('llm-error');
    });
  });
});
