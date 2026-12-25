import { createHmac } from 'node:crypto';
import {
  PUSH_ERROR_CODES,
  PushAdmission,
  PushError,
  TOKEN_PATTERN,
  checkSignature,
  convertPushMessage,
  newSecret,
  newToken,
} from './bot-push-webhook.js';

/**
 * 会话推送 webhook 的数据面（对齐 LangBot 的 session_push + PushIngress）。
 *
 * 覆盖：token 生成、飞书式签名校验、消息解析、限流准入。
 */
function sign(timestamp: string, secret: string): string {
  return createHmac('sha256', `${timestamp}\n${secret}`).update('').digest('base64');
}

describe('会话推送 webhook', () => {
  describe('token 与密钥', () => {
    it('token 是 32 位 URL-safe 字符', () => {
      const token = newToken();
      expect(token).toHaveLength(32);
      expect(TOKEN_PATTERN.test(token)).toBe(true);
      expect(newToken()).not.toBe(token);
    });

    it('签名密钥同规格', () => {
      expect(newSecret()).toHaveLength(32);
    });
  });

  describe('签名校验', () => {
    const secret = 's3cret';

    it('签名正确时通过', () => {
      const timestamp = String(Math.floor(Date.now() / 1000));
      expect(() => checkSignature({ timestamp, sign: sign(timestamp, secret) }, secret)).not.toThrow();
    });

    it('签名不对时报 19021', () => {
      const timestamp = String(Math.floor(Date.now() / 1000));
      expect(() => checkSignature({ timestamp, sign: 'wrong' }, secret)).toThrow(
        expect.objectContaining({ code: PUSH_ERROR_CODES.INVALID_SIGNATURE }),
      );
    });

    it('时间戳过期时报 19021', () => {
      const timestamp = String(Math.floor(Date.now() / 1000) - 7200);
      expect(() => checkSignature({ timestamp, sign: sign(timestamp, secret) }, secret)).toThrow(
        expect.objectContaining({ code: PUSH_ERROR_CODES.INVALID_SIGNATURE }),
      );
    });

    it('时间戳不是数字时报 19021', () => {
      expect(() => checkSignature({ timestamp: 'abc', sign: 'x' }, secret)).toThrow(PushError);
    });
  });

  describe('消息解析', () => {
    it('text 类型取正文', () => {
      const msg = convertPushMessage({ msg_type: 'text', content: { text: '你好' } });
      expect(msg.text).toBe('你好');
      expect(msg.parts[0]).toEqual({ type: 'plain', text: '你好' });
    });

    it('langbot 类型走原生消息链', () => {
      const msg = convertPushMessage({
        msg_type: 'langbot',
        content: { message_chain: [{ type: 'Plain', text: '你好' }, { type: 'AtAll' }] },
      });
      expect(msg.text).toBe('你好@all');
    });

    it('post 类型抽纯文本', () => {
      const msg = convertPushMessage({
        msg_type: 'post',
        content: {
          post: {
            zh_cn: {
              title: '标题',
              content: [[{ tag: 'text', text: '正文' }]],
            },
          },
        },
      });
      expect(msg.text).toContain('标题');
      expect(msg.text).toContain('正文');
    });

    it('interactive 类型抽卡片文本', () => {
      const msg = convertPushMessage({
        msg_type: 'interactive',
        card: { header: { title: { tag: 'plain_text', content: '卡片' } }, body: { elements: [] } },
      });
      expect(msg.text).toContain('卡片');
    });

    it('image 类型明确报错', () => {
      expect(() => convertPushMessage({ msg_type: 'image', content: { image_key: 'x' } })).toThrow(
        expect.objectContaining({ code: PUSH_ERROR_CODES.INVALID_BODY }),
      );
    });

    it('未知类型明确报错', () => {
      expect(() => convertPushMessage({ msg_type: 'whatever' })).toThrow(
        expect.objectContaining({ code: PUSH_ERROR_CODES.INVALID_BODY }),
      );
    });

    it('正文为空时报错', () => {
      expect(() => convertPushMessage({ msg_type: 'text', content: { text: '   ' } })).toThrow(
        expect.objectContaining({ code: PUSH_ERROR_CODES.INVALID_BODY }),
      );
    });
  });

  describe('限流准入', () => {
    it('1 秒内第 6 次就触发限流', () => {
      const admission = new PushAdmission();
      for (let i = 0; i < 5; i += 1) admission.admit('t1');
      expect(() => admission.admit('t1')).toThrow(
        expect.objectContaining({ code: PUSH_ERROR_CODES.RATE_LIMITED }),
      );
    });

    it('60 秒内超过 100 次触发限流', () => {
      const base = 1_700_000_000_000;
      const spy = jest.spyOn(Date, 'now').mockReturnValue(base);
      try {
        const admission = new PushAdmission();
        // 每次调用后把时钟推进 0.5 秒：躲开「1 秒 5 次」，只留 60 秒 100 次这条线。
        for (let i = 0; i < 100; i += 1) {
          admission.admit('t2');
          spy.mockReturnValue(base + (i + 1) * 500);
        }
        expect(() => admission.admit('t2')).toThrow(
          expect.objectContaining({ code: PUSH_ERROR_CODES.RATE_LIMITED }),
        );
      } finally {
        spy.mockRestore();
      }
    });

    it('不同 token 各自计数', () => {
      const admission = new PushAdmission();
      for (let i = 0; i < 5; i += 1) admission.admit('t3');
      expect(() => admission.admit('t4')).not.toThrow();
    });
  });
});
