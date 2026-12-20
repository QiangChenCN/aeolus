import { describe, it, expect } from 'vitest';
import {
  DEFAULT_LOG_LEVELS, LOG_LEVELS, LOG_TEXT_LIMIT, filterEventsByLevel, formatLogTime,
  logCardText, logLevelFilterLabel, logLevelTagType, needsLogExpand, normalizeBotLogs,
} from '../../src/features/bot-console/log-levels.js';

/**
 * 日志级别筛选（对齐 LangBot 的 BotLogListComponent）。
 *
 * 级别取值 debug / info / warning / error，显示名是英文大写；默认选中
 * info + warning + error，一个都不选等价于显示全部。
 */
const events = [
  { level: 'error', message: 'a' },
  { level: 'warning', message: 'b' },
  { level: 'info', message: 'c' },
  { level: 'debug', message: 'd' },
];

describe('日志级别筛选', () => {
  it('级别清单与默认值对齐 LangBot', () => {
    expect(LOG_LEVELS.map((l) => l.value)).toEqual(['error', 'warning', 'info', 'debug']);
    expect(DEFAULT_LOG_LEVELS).toEqual(['info', 'warning', 'error']);
  });

  it('按选中的级别过滤', () => {
    expect(filterEventsByLevel(events, ['error'])).toHaveLength(1);
    expect(filterEventsByLevel(events, ['error', 'warning'])).toHaveLength(2);
  });

  it('一个级别都没选时显示全部', () => {
    expect(filterEventsByLevel(events, [])).toHaveLength(4);
  });

  it('筛选按钮文案随选择变化', () => {
    expect(logLevelFilterLabel([])).toBe('选择级别');
    expect(logLevelFilterLabel(['error', 'warning', 'info', 'debug'])).toBe('全部级别');
    expect(logLevelFilterLabel(['error', 'warning', 'info'])).toBe('3 个级别已选');
    expect(logLevelFilterLabel(['error', 'warning'])).toBe('ERROR, WARNING');
  });

  it('级别对应标签色', () => {
    expect(logLevelTagType('error')).toBe('danger');
    expect(logLevelTagType('warning')).toBe('warning');
    expect(logLevelTagType('info')).toBe('primary');
    expect(logLevelTagType('debug')).toBe('info');
  });
});

describe('LangBot 日志卡片', () => {
  it('诊断事件归一为 BotLog 字段', () => {
    const [log] = normalizeBotLogs([{
      seqId: 3, ts: '2026-01-01T00:00:00.000Z', level: 'warning',
      message: '警告', sessionId: 'person_u1', detail: { a: 1 },
    }]);
    expect(log.seq_id).toBe(3);
    expect(log.text).toBe('警告');
    expect(log.message_session_id).toBe('person_u1');
    expect(log.metadata).toEqual({ a: 1 });
    expect(log.images).toEqual([]);
  });

  it('长正文才显示详情，折叠时截断', () => {
    const short = { text: 'x'.repeat(LOG_TEXT_LIMIT) };
    const long = { text: 'x'.repeat(LOG_TEXT_LIMIT + 1), images: [] };
    expect(needsLogExpand(short)).toBe(false);
    expect(needsLogExpand(long)).toBe(true);
    expect(logCardText(long, false)).toHaveLength(LOG_TEXT_LIMIT + 3);
    expect(logCardText(long, true)).toHaveLength(LOG_TEXT_LIMIT + 1);
  });

  it('今天的时间显示 HH:mm', () => {
    expect(formatLogTime(Math.floor(Date.now() / 1000))).toMatch(/^\d{2}:\d{2}$/);
  });

  it('跨年之前的日志显示「更久之前」而不是「更早」', () => {
    const old = Math.floor(Date.parse('2020-01-01T00:00:00Z') / 1000);
    expect(formatLogTime(old)).toBe('更久之前');
  });
});
