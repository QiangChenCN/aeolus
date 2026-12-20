import { describe, expect, it, vi } from 'vitest';
import { fetchSessionMessages, resetSessionContext } from '../../src/features/bot-console/bot-api.js';

const { requestMock } = vi.hoisted(() => ({
  requestMock: vi.fn(async () => ({ ok: true })),
}));

vi.mock('@shared/api/request.js', () => ({
  request: requestMock,
}));

/**
 * 会话接口的 URL 口径（对齐 LangBot）。
 *
 * 上游 LangBot 把 session id 放在 query / body 里，不参与路由分段：
 *   GET  /monitoring/messages              → ?sessionId=…
 *   POST /monitoring/sessions/reset-context → body.session_id
 *
 * 钉钉 conversationId 是 base64 风格、可能含 '/'，群会话 id 还会把它带进
 * groupmember_<len>_<base64>_<userId>；放进路径段会被中间层解码成两段而 404。
 */

const lastCall = () => requestMock.mock.calls[requestMock.mock.calls.length - 1];

describe('会话接口 URL 口径（对齐 LangBot）', () => {
  it('拉消息：session id 进 query，路径段里不出现 session id', async () => {
    const sid = 'groupmember_27_ciduthYrLpCwomCf90e1nnSFQ==_01296463521217010';
    await fetchSessionMessages(sid, 50, 0, 'bot-1');

    const [path] = lastCall();
    expect(path.startsWith('/bot/sessions/messages?')).toBe(true);
    const q = new URLSearchParams(path.split('?')[1]);
    expect(q.get('sessionId')).toBe(sid);
    expect(q.get('limit')).toBe('50');
    expect(q.get('offset')).toBe('0');
    expect(q.get('botId')).toBe('bot-1');
    expect(path).not.toContain('/bot/sessions/groupmember');
  });

  it('拉消息：含斜杠的 session id 也不会落进路径段', async () => {
    await fetchSessionMessages('group_cid/a', 50, 0);

    const [path] = lastCall();
    expect(path.startsWith('/bot/sessions/messages?')).toBe(true);
    expect(path).not.toContain('/group_cid');
    expect(new URLSearchParams(path.split('?')[1]).get('sessionId')).toBe('group_cid/a');
  });

  it('重置上下文：走 body，session id 不进路径', async () => {
    await resetSessionContext('bot-1', 'group_cid/a');

    const [path, opts] = lastCall();
    expect(path).toBe('/bot/sessions/reset-context');
    expect(opts.method).toBe('POST');
    expect(JSON.parse(String(opts.body))).toEqual({ bot_id: 'bot-1', session_id: 'group_cid/a' });
  });
});
