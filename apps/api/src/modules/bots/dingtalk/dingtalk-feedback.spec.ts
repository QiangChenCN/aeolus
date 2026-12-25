import { cardCallbackToFeedback, parseFeedbackType } from './dingtalk-feedback.js';

/**
 * 钉钉卡片回调 → 用户反馈（对齐 LangBot 的 card_callback_to_feedback）。
 *
 * 卡片回调里混着很多非反馈动作，认错动作就会把别的交互记成赞/踩，
 * 故这里覆盖动作识别、字段取值与无法识别时的忽略。
 */
describe('钉钉卡片回调转反馈', () => {
  it('识别赞/踩/取消的动作名', () => {
    expect(parseFeedbackType('like')).toBe(1);
    expect(parseFeedbackType('thumb_up')).toBe(1);
    expect(parseFeedbackType('good')).toBe(1);
    expect(parseFeedbackType('dislike')).toBe(2);
    expect(parseFeedbackType('thumb_down')).toBe(2);
    expect(parseFeedbackType('bad')).toBe(2);
    expect(parseFeedbackType('cancel')).toBe(3);
    expect(parseFeedbackType('remove')).toBe(3);
  });

  it('数字 1/2/3 直接对应赞/踩/取消', () => {
    expect(parseFeedbackType(1)).toBe(1);
    expect(parseFeedbackType(2)).toBe(2);
    expect(parseFeedbackType(3)).toBe(3);
    expect(parseFeedbackType(4)).toBeNull();
  });

  it('认不出的动作返回 null', () => {
    expect(parseFeedbackType('openUrl')).toBeNull();
    expect(parseFeedbackType('')).toBeNull();
    expect(parseFeedbackType(undefined)).toBeNull();
  });

  it('从 content.action 取动作并组装反馈', () => {
    const fb = cardCallbackToFeedback({
      content: { action: 'like', feedback_content: '很准' },
      userId: 'u1',
      openSpaceId: 'dtv1.card//IM_GROUP.g1',
      outTrackId: 'card-1',
    });
    expect(fb).toEqual({
      feedbackId: 'card-1',
      feedbackType: 1,
      feedbackContent: '很准',
      inaccurateReasons: null,
      userId: 'u1',
      sessionId: 'dtv1.card//IM_GROUP.g1',
      messageId: null,
      streamId: null,
    });
  });

  it('content 是 JSON 字符串时也能解析', () => {
    const fb = cardCallbackToFeedback({
      content: JSON.stringify({ actionKey: 'dislike', reason: '答非所问' }),
      outTrackId: 'card-2',
    });
    expect(fb?.feedbackType).toBe(2);
    expect(fb?.feedbackContent).toBe('答非所问');
  });

  it('extension 里的 action 也认', () => {
    const fb = cardCallbackToFeedback({ extension: { action: 'like' }, outTrackId: 'c3' });
    expect(fb?.feedbackType).toBe(1);
  });

  it('没有反馈动作时返回 null（不落库）', () => {
    expect(cardCallbackToFeedback({ content: { action: 'openUrl' }, outTrackId: 'c4' })).toBeNull();
    expect(cardCallbackToFeedback({})).toBeNull();
    expect(cardCallbackToFeedback(null)).toBeNull();
  });

  it('inaccurate_reasons 支持数组与 JSON 字符串', () => {
    expect(
      cardCallbackToFeedback({ content: { action: 'dislike', inaccurate_reasons: ['不准确'] }, outTrackId: 'c5' })
        ?.inaccurateReasons,
    ).toEqual(['不准确']);
    expect(
      cardCallbackToFeedback({
        content: { action: 'dislike', inaccurateReasons: JSON.stringify(['过期']) },
        outTrackId: 'c6',
      })?.inaccurateReasons,
    ).toEqual(['过期']);
  });

  it('取消反馈（type=3）也能识别出来', () => {
    expect(cardCallbackToFeedback({ content: { action: 'cancel' }, outTrackId: 'c7' })?.feedbackType).toBe(3);
  });
});
