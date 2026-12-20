import { describe, it, expect } from 'vitest';
import { applyQrCredentials } from '../../src/features/bot-console/qr-credentials.js';

/**
 * 扫码成功后的凭据回填。
 * 后端契约（apps/api/src/modules/bots/qr-login/contract.spec.ts）保证上游只会
 * 返回渠道清单声明过的键；这里守住前端的落点规则：
 *   clientId → adapter_config.clientId，secret → draft.secret，其余 → extra。
 */
const FIELDS = [
  { key: 'clientId', label: '应用 ID', type: 'text' },
  { key: 'secret', label: '应用密钥', type: 'password' },
  { key: 'aiCardTyping', label: '使用卡片回复', type: 'boolean' },
  { key: 'token', label: '机器人令牌', type: 'password' },
  { key: 'base_url', label: 'API 基础地址', type: 'text' },
  { key: 'account_id', label: '账号标识', type: 'text' },
];

const emptyDraft = () => ({
  adapter_config: { clientId: '', type: 'dingtalk', aiCardTyping: false, extra: {} },
  secret: '',
});

describe('applyQrCredentials', () => {
  it('应用 ID 与应用密钥落到内置槽位', () => {
    const draft = emptyDraft();
    const { filled } = applyQrCredentials(draft, { clientId: 'cli_1', secret: 'sec_1' }, FIELDS);

    expect(draft.adapter_config.clientId).toBe('cli_1');
    expect(draft.secret).toBe('sec_1');
    expect(filled).toEqual(['clientId', 'secret']);
  });

  it('动态字段落到 extra（个人微信的令牌 / 地址 / 账号标识）', () => {
    const draft = emptyDraft();
    applyQrCredentials(draft, { token: 'tok', base_url: 'https://ilinkai.weixin.qq.com', account_id: 'acct' }, FIELDS);

    expect(draft.adapter_config.extra).toEqual({
      token: 'tok', base_url: 'https://ilinkai.weixin.qq.com', account_id: 'acct',
    });
    // 内置槽位不受影响
    expect(draft.adapter_config.clientId).toBe('');
    expect(draft.secret).toBe('');
  });

  it('布尔开关按布尔写入', () => {
    const draft = emptyDraft();
    applyQrCredentials(draft, { aiCardTyping: '1' }, FIELDS);
    expect(draft.adapter_config.aiCardTyping).toBe(true);
  });

  it('清单未声明的键不写进配置，但会被记录下来', () => {
    const draft = emptyDraft();
    const { filled, skipped } = applyQrCredentials(draft, { clientId: 'cli_1', unknown_key: 'x' }, FIELDS);

    expect(draft.adapter_config.clientId).toBe('cli_1');
    expect(draft.adapter_config.extra.unknown_key).toBeUndefined();
    expect(filled).toEqual(['clientId']);
    expect(skipped).toEqual(['unknown_key']);
  });

  it('空值不覆盖已有配置', () => {
    const draft = emptyDraft();
    draft.adapter_config.clientId = 'keep';
    const { filled } = applyQrCredentials(draft, { clientId: '', secret: '' }, FIELDS);

    expect(draft.adapter_config.clientId).toBe('keep');
    expect(draft.secret).toBe('');
    expect(filled).toEqual([]);
  });

  it('extra 缺失时自动补齐', () => {
    const draft = { adapter_config: { clientId: '' }, secret: '' };
    applyQrCredentials(draft, { token: 'tok' }, FIELDS);
    expect(draft.adapter_config.extra.token).toBe('tok');
  });

  it('adapter_config 整体缺失时自动补齐', () => {
    const draft = { secret: '' };
    applyQrCredentials(draft, { clientId: 'cli_1' }, FIELDS);
    expect(draft.adapter_config.clientId).toBe('cli_1');
  });

  it('没有凭据时安全返回', () => {
    const draft = emptyDraft();
    expect(applyQrCredentials(draft, undefined, FIELDS)).toEqual({ filled: [], skipped: [] });
    expect(applyQrCredentials(draft, null, FIELDS)).toEqual({ filled: [], skipped: [] });
    expect(applyQrCredentials(draft, {}, undefined)).toEqual({ filled: [], skipped: [] });
  });
});
