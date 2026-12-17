/**
 * 渠道清单（Manifest）：渠道能力、凭据表单与实现状态的可查询单一来源。
 *
 * 借鉴 LangBot 的「组件清单驱动」设计：渠道不再靠多份手写常量各自声明，
 * 后端统一给出 label / 能力 / 凭据字段 / 是否实现，前端据此动态渲染表单，
 * 避免「声明了 feishu 但没有网关实现」这类静默失败。
 */

export interface CredentialFieldDef {
  /** 字段名：clientId / secret 为内置字段，其余写入 extra。 */
  key: string;
  label: string;
  type: 'text' | 'password';
  required?: boolean;
  placeholder?: string;
  /** 是否为敏感字段：对外只回显占位符，提交时由后端恢复旧值。 */
  secret?: boolean;
}

export interface ChannelManifest {
  type: string;
  label: string;
  description: string;
  /** 是否有真实网关实现；false 的渠道仅在清单中展示，禁止配置保存。 */
  supported: boolean;
  /** 回复能力：text/markdown/card/stream，供前端解释实例参数适用性。 */
  capabilities: string[];
  credentialFields: CredentialFieldDef[];
}

export const CHANNEL_MANIFESTS: ChannelManifest[] = [
  {
    type: 'dingtalk',
    label: '钉钉',
    description: '钉钉 Stream 长连接，支持 AI 卡片打字效果',
    supported: true,
    capabilities: ['text', 'markdown', 'card', 'stream'],
    credentialFields: [
      { key: 'clientId', label: 'AppKey', type: 'text', required: true, placeholder: '钉钉应用 AppKey' },
      { key: 'secret', label: 'AppSecret', type: 'password', required: true, secret: true, placeholder: '钉钉应用 AppSecret' },
    ],
  },
  {
    type: 'wecom',
    label: '企业微信',
    description: '企业微信智能机器人长连接（文本 + markdown）',
    supported: true,
    capabilities: ['text', 'markdown'],
    credentialFields: [
      { key: 'clientId', label: 'BotID', type: 'text', required: true, placeholder: '企微智能机器人 BotID' },
      { key: 'secret', label: 'Secret', type: 'password', required: true, secret: true, placeholder: '长连接专用 Secret' },
    ],
  },
  {
    type: 'feishu',
    label: '飞书',
    description: '飞书自建应用（网关实现中，暂不可配置）',
    supported: false,
    capabilities: [],
    credentialFields: [
      { key: 'clientId', label: 'AppID', type: 'text', required: true, placeholder: '飞书自建应用 AppID' },
      { key: 'secret', label: 'AppSecret', type: 'password', required: true, secret: true, placeholder: '飞书 AppSecret' },
      { key: 'extra.encryptKey', label: 'Encrypt Key', type: 'text', placeholder: '事件加密密钥（可选）' },
    ],
  },
];

/** 与旧 CHANNEL_TYPES 兼容的类型集合，从清单派生。 */
export const CHANNEL_TYPES = CHANNEL_MANIFESTS.map((m) => m.type);

export function isChannelType(v: unknown): boolean {
  return typeof v === 'string' && CHANNEL_TYPES.includes(v);
}

export function channelManifest(type: string | undefined): ChannelManifest | undefined {
  return CHANNEL_MANIFESTS.find((m) => m.type === type);
}

export function listChannelManifests(): ChannelManifest[] {
  return CHANNEL_MANIFESTS.map((m) => ({ ...m, credentialFields: m.credentialFields.map((f) => ({ ...f })) }));
}
