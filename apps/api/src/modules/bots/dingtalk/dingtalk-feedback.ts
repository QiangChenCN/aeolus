/**
 * 钉钉卡片回调 → 用户反馈（对齐 LangBot 的 DingTalkEventConverter.card_callback_to_feedback）。
 *
 * 卡片回调的原始负载（钉钉 Stream /v1.0/card/instances/callback）：
 *   {
 *     content: string | object,   // 按钮动作内容（字符串时按 JSON 解析）
 *     extension: string | object, // 扩展数据
 *     outTrackId: string,         // 卡片实例 id
 *     corpId, userId,
 *     openSpaceId | spaceId       // 会话空间（群/单聊）
 *   }
 *
 * 反馈类型：1=赞 2=踩 3=取消。识别不出动作的回调返回 null（不落库）。
 */

/** 解析后的反馈。 */
export interface DingtalkFeedback {
  feedbackId: string;
  /** 1=赞 2=踩 3=取消。 */
  feedbackType: number;
  feedbackContent?: string | null;
  inaccurateReasons?: string[] | null;
  userId?: string | null;
  sessionId?: string | null;
  messageId?: string | null;
  streamId?: string | null;
}

/** JSON 字符串安全解析；失败按空对象处理。 */
function parseMaybeJson(v: unknown): Record<string, unknown> {
  if (v && typeof v === 'object') return v as Record<string, unknown>;
  if (typeof v !== 'string' || !v.trim()) return {};
  try {
    const parsed = JSON.parse(v);
    return parsed && typeof parsed === 'object' ? (parsed as Record<string, unknown>) : {};
  } catch {
    return {};
  }
}

/**
 * 识别反馈类型（对齐 LangBot 的 _feedback_type）。
 *
 * 接受数字 1/2/3 与一组同义字符串；认不出来返回 null。
 */
export function parseFeedbackType(value: unknown): number | null {
  if (typeof value === 'number' && [1, 2, 3].includes(value)) return value;
  const normalized = String(value ?? '').trim().toLowerCase();
  if (['1', 'like', 'liked', 'thumb_up', 'thumbup', 'up', 'good'].includes(normalized)) return 1;
  if (['2', 'dislike', 'disliked', 'thumb_down', 'thumbdown', 'down', 'bad'].includes(normalized)) return 2;
  if (['3', 'cancel', 'remove', 'removed', 'clear'].includes(normalized)) return 3;
  return null;
}

/** 把卡片回调负载转成反馈记录；识别不出动作时返回 null。 */
export function cardCallbackToFeedback(raw: unknown): DingtalkFeedback | null {
  const payload = (raw && typeof raw === 'object' ? raw : {}) as Record<string, unknown>;
  const content = parseMaybeJson(payload.content);
  const extension = parseMaybeJson(payload.extension);

  const action = String(
    content.action || content.actionKey || content.value || extension.action || '',
  ).toLowerCase();
  const feedbackType = parseFeedbackType(
    action || content.feedback_type || content.feedbackType,
  );
  if (feedbackType === null) return null;

  const feedbackId = String(
    content.feedback_id || content.feedbackId || payload.outTrackId || payload.userId || '',
  );
  if (!feedbackId) return null;

  const reasonsRaw = content.inaccurate_reasons || content.inaccurateReasons;
  let inaccurateReasons: string[] | null = null;
  if (Array.isArray(reasonsRaw)) inaccurateReasons = reasonsRaw.map(String);
  else if (typeof reasonsRaw === 'string' && reasonsRaw.trim()) {
    const parsed = parseMaybeJson(reasonsRaw);
    inaccurateReasons = Array.isArray(parsed) ? parsed.map(String) : [reasonsRaw];
  }

  const contentText = content.feedback_content || content.feedbackContent || content.reason;

  return {
    feedbackId,
    feedbackType,
    feedbackContent: contentText ? String(contentText) : null,
    inaccurateReasons,
    userId: payload.userId ? String(payload.userId) : null,
    sessionId: (payload.openSpaceId || payload.spaceId)
      ? String(payload.openSpaceId || payload.spaceId)
      : null,
    messageId: content.message_id || content.messageId
      ? String(content.message_id || content.messageId)
      : null,
    streamId: content.stream_id || content.streamId
      ? String(content.stream_id || content.streamId)
      : null,
  };
}
