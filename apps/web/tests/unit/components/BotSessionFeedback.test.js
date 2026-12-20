import { describe, it, expect } from 'vitest';
import {
  feedbackTypeLabel, normalizeFeedbackStats, normalizeSessionFeedback,
} from '../../../src/features/bot-console/session-monitor.js';

/**
 * 会话反馈的归一（对齐 LangBot 的 FeedbackRecord / FeedbackStats）。
 *
 * 反馈没有就保持空态，不伪造。
 */
describe('会话反馈模型', () => {
  it('归一反馈记录', () => {
    const out = normalizeSessionFeedback([
      {
        id: 'r1',
        timestamp: '2026-01-01T00:00:00.000Z',
        feedback_id: 'f1',
        feedback_type: 1,
        feedback_content: '很准',
        user_name: '张三',
        message_id: 'm1',
        stream_id: 's1',
      },
    ]);
    expect(out).toHaveLength(1);
    expect(out[0].feedback_id).toBe('f1');
    expect(out[0].feedback_type).toBe(1);
    expect(out[0].feedback_content).toBe('很准');
    expect(out[0].inaccurate_reasons).toBeNull();
    // 关联键都要保留：stream_id 优先，退化到 message_id
    expect(out[0].stream_id).toBe('s1');
    expect(out[0].message_id).toBe('m1');
  });

  it('空反馈保持空数组', () => {
    expect(normalizeSessionFeedback(undefined)).toEqual([]);
    expect(normalizeSessionFeedback(null)).toEqual([]);
  });

  it('归一反馈统计，兼容 LangBot 的驼峰字段', () => {
    const camel = normalizeFeedbackStats({
      totalFeedback: 4,
      totalLikes: 3,
      totalDislikes: 1,
      satisfactionRate: 0.75,
    });
    expect(camel.total_feedback).toBe(4);
    expect(camel.total_likes).toBe(3);
    expect(camel.satisfaction_rate).toBe(0.75);

    const snake = normalizeFeedbackStats({
      total_feedback: 2,
      total_likes: 1,
      total_dislikes: 1,
      satisfaction_rate: 0.5,
    });
    expect(snake.total_feedback).toBe(2);
    expect(snake.satisfaction_rate).toBe(0.5);
  });

  it('无统计时全为 0', () => {
    const out = normalizeFeedbackStats(null);
    expect(out.total_feedback).toBe(0);
    expect(out.total_likes).toBe(0);
    expect(out.total_dislikes).toBe(0);
    expect(out.satisfaction_rate).toBe(0);
  });

  it('反馈类型中文标签', () => {
    expect(feedbackTypeLabel(1)).toBe('点赞');
    expect(feedbackTypeLabel(2)).toBe('点踩');
    expect(feedbackTypeLabel(9)).toBe('未知');
  });
});
