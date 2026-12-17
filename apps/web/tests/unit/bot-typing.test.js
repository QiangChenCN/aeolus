import { describe, it, expect } from 'vitest';
import { canCardTyping, useBotConfig } from '@shared/composables/useBotConfig.js';

/** 打字效果按渠道能力门控：接口未加载清单时静态兜底元数据同样生效。 */
describe('打字效果渠道能力门控', () => {
  it('只有具备 stream 能力的渠道可配置', () => {
    expect(canCardTyping('dingtalk')).toBe(true);
    expect(canCardTyping('wecom')).toBe(false);
    expect(canCardTyping('feishu')).toBe(false);
  });

  it('提交凭据时仅钉钉带 aiCardTyping', () => {
    const { credToPayload } = useBotConfig();
    const ding = credToPayload({ id: 'd', clientId: 'k', secret: '', enabled: true, type: 'dingtalk', extra: {}, aiCardTyping: false });
    expect(ding.aiCardTyping).toBe(false);
    const wc = credToPayload({ id: 'w', clientId: 'k', secret: '', enabled: true, type: 'wecom', extra: {}, aiCardTyping: false });
    expect('aiCardTyping' in wc).toBe(false);
  });
});
