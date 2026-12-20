/**
 * 渠道清单（Manifest）：渠道能力、凭据表单与实现状态的可查询单一来源。
 *
 * 借鉴 LangBot 的「组件清单驱动」设计：渠道不再靠多份手写常量各自声明，
 * 后端统一给出 label / 分类 / 帮助链接 / 动态凭据字段 / 是否实现，前端据此渲染
 * 新建表单与凭据表单，避免「声明了 feishu 但没有网关实现」这类静默失败。
 */
import { LANGBOT_CATALOG } from './langbot-adapters';
import { LANGBOT_PLATFORMS } from './langbot-adapters.generated';
import { QR_LOGIN_PLATFORMS } from './qr-login/types';

/**
 * 字段类型：对齐 LangBot 的动态表单类型枚举（web/src/app/infra/entities/form/dynamic.ts）。
 *
 * 保留上游语义而不是压扁成 text/password，是为了让前端渲染器能按同一套规则分发控件
 * （LangBot 的 string 是单行、text 是多行、secret 是带眼睛按钮的密文框…）。
 * 末尾几个是本项目历史用过的类型，保留以兼容存量清单与外部调用。
 */
export type CredentialFieldType =
  | 'string' | 'secret' | 'text' | 'boolean'
  | 'integer' | 'float' | 'number' | 'select'
  | 'array[string]' | 'array[file]' | 'json' | 'file'
  | 'webhook-url' | 'qr-code-login' | 'embed-code' | 'download-link'
  | 'unknown'
  | 'password' | 'textarea' | 'webhook' | 'array' | 'info';

export type CredentialFieldValue = string | boolean | number | string[];

export interface CredentialFieldOption {
  value: string | boolean | number;
  label: string;
}

/** 条件表达式（LangBot show_if / disable_if）：eq / neq / in。 */
export interface CredentialFieldShowIf {
  field: string;
  operator?: 'eq' | 'neq' | 'ne' | 'in';
  value: CredentialFieldValue;
}

export interface CredentialFieldDef {
  /** 字段名：clientId / secret / aiCardTyping 为内置字段，其余写入 extra。 */
  key: string;
  label: string;
  type: CredentialFieldType;
  required?: boolean;
  placeholder?: string;
  /** 是否为敏感字段：对外只回显占位符，提交时由后端恢复旧值。 */
  secret?: boolean;
  description?: string;
  default?: CredentialFieldValue;
  options?: CredentialFieldOption[];
  /** 条件显示：命中才渲染。 */
  showIf?: CredentialFieldShowIf;
  /** 条件禁用：命中则只读但保留可见（配 disabledTooltip 说明原因）。 */
  disableIf?: CredentialFieldShowIf;
  /** 禁用原因提示文案。 */
  disabledTooltip?: string;
  /** 允许在给定选项之外自定义取值（LangBot allow_custom）。 */
  allowCustom?: boolean;
  /** 只读展示项（LangBot 的 `__system.` 命名空间）：不进配置，只展示运行时值。 */
  readonly?: boolean;
  /** LangBot 一键创建/绑定入口标识；本项目不执行外部登录，仅展示说明。 */
  loginPlatform?: string;
  /** LangBot manifest 中的原始键名，便于回查与映射。 */
  langbotKey?: string;
  /** 展示型字段的补充信息（LangBot url / download_filename / accept / help_links）。 */
  url?: string;
  downloadFilename?: string;
  accept?: string;
  helpLinks?: { zh?: string; en?: string };
}

/** 展示型字段类型：值来自运行时上下文或上游回调，不是用户填写的凭据。 */
const DISPLAY_FIELD_TYPES = new Set<CredentialFieldType>([
  'info', 'qr-code-login', 'webhook-url', 'embed-code', 'download-link',
]);

/** 该字段是否只展示、不进配置（LangBot 的展示型字段 + `__system.` 只读项）。 */
export function isDisplayField(f: CredentialFieldDef): boolean {
  return !!f.readonly || DISPLAY_FIELD_TYPES.has(f.type);
}

export interface ChannelManifest {
  type: string;
  /** 对应 LangBot manifest.name；本项目原生渠道为 dingtalk / wecom。 */
  langbotName?: string;
  /** 兼容别名： normalizeChannelType 会归一到 type。 */
  aliases?: string[];
  label: string;
  description: string;
  categories?: string[];
  helpLinks?: { zh?: string; en?: string };
  icon?: string;
  communityMaintained?: boolean;
  /** 旧版适配器（LangBot spec.legacy）：前端归入「旧版适配器」折叠分组。 */
  legacy?: boolean;
  /**
   * 该平台支持的事件（LangBot spec.supported_events）。
   * 路由规则的事件选择器、「支持的事件」弹窗都以此为数据源。
   */
  supportedEvents?: string[];
  /** 通用 API 能力（LangBot spec.supported_apis）。 */
  supportedApis?: { required: string[]; optional: string[] };
  /** 平台特有 API（LangBot spec.platform_specific_apis）。 */
  platformSpecificApis?: Array<{ action: string; description?: string }>;
  /** 是否有真实网关实现；false 的渠道只保存定义，禁止建连。 */
  supported: boolean;
  /** 是否出现在新建机器人选择器中；false 用于保留历史渠道。 */
  selectable?: boolean;
  /** 已接入扫码登录的平台（后端有对应扫码代理）；由 loginPlatform 字段推导。 */
  qrLoginSupported?: boolean;
  /** 回复能力：text/markdown/card/stream，供前端解释实例参数适用性。 */
  capabilities: string[];
  credentialFields: CredentialFieldDef[];
}

/** 已接入扫码登录的平台（与 manifest 里 loginPlatform 的取值一致）。 */
export { QR_LOGIN_PLATFORMS };
export type { QrLoginPlatform } from './qr-login/types';

/**
 * 个人微信渠道的 type（本项目的原生渠道标识）。
 *
 * 上游 LangBot 的平台键是 openclaw-weixin，本项目用它当别名——
 * 凭据分组、网关渠道标识、DTO 校验都以本项目的 type 为准，
 * 别名只在读历史配置时归一过来（normalizeChannelType）。
 */
export const WEIXIN_CHANNEL_TYPE = 'weixin';

/**
 * 原生渠道（钉钉 / 企微 / 个人微信）与 LangBot 平台的对应关系。
 *
 * 平台元数据与平台能力（支持的事件、API、图标、帮助链接）全部取自 LangBot manifest
 * ——由 apps/api/scripts/gen-langbot-fields.mjs 生成到 langbot-adapters.generated.ts。
 * 本项目只保留三件「产品决策」：
 *  1. 用本项目的渠道 type（dingtalk / wecom / weixin）代表同一个平台，避免下拉里出现两条同名渠道；
 *  2. 声明网关能力（能不能建连、支持哪些回复形态）；
 *  3. 剔除本项目网关没有实现的字段（能填但不生效的输入框是最容易误导人的静默失败）。
 */
const NATIVE_PLATFORM_SOURCES = {
  dingtalk: 'dingtalk-omni',
  wecom: 'wecombot-omni',
  weixin: 'openclaw-weixin',
} as const;

/**
 * 本项目网关未实现的 LangBot 字段（按平台）——从原生渠道的凭据表单里剔除。
 *
 * 钉钉的 4 个字段全部可用（与 LangBot 一致）。
 * 企微只保留长连接模式真正用到的三项：LangBot 里 webhook 模式那套字段
 * （enable-webhook / webhook_url / Corpid / Token / EncodingAESKey）本项目网关没有实现，
 * 留在这里等于「能填但不生效」。
 * 个人微信只用文本回复：LangBot 的语音发送方式（voice_delivery）本项目没有实现，同样剔除。
 */
const NATIVE_UNSUPPORTED_FIELDS: Record<string, string[]> = {
  'wecombot-omni': [
    '__system.outbound_ips',
    'robot_name',
    'enable-webhook',
    'webhook_url',
    'Corpid',
    'Token',
    'EncodingAESKey',
    'enable-stream-reply',
    'voice_delivery',
  ],
  'openclaw-weixin': [
    'voice_delivery',
  ],
};

/** 原生渠道字段的输入提示（LangBot 的 manifest 不带 placeholder）。 */
const NATIVE_FIELD_PLACEHOLDERS: Record<string, Record<string, string>> = {
  'dingtalk-omni': { clientId: '钉钉应用 AppKey', secret: '钉钉应用 AppSecret' },
  'wecombot-omni': { clientId: '企微智能机器人 BotID', secret: '长连接专用 Secret' },
  'openclaw-weixin': {
    base_url: '微信助手 API 基础地址（默认 https://ilinkai.weixin.qq.com）',
    token: '扫码登录后拿到的 Bearer 令牌',
  },
};

/**
 * 扫码入口的补充说明（LangBot 的描述之外，本项目要额外提醒的点）。
 * 钉钉扫码会由服务端推送一段默认欢迎语，文案不可控，只能提前说明。
 */
const NATIVE_LOGIN_NOTES: Record<string, string> = {
  'dingtalk-omni':
    '钉钉会随后向扫码账号推送一段默认欢迎语，其中显示的接入方名称来自钉钉接入方标识'
    + '（当前为 DING_DWS_CLAW）；若不想收到该推送，可跳过扫码，直接在上方填写自建应用的 AppKey / AppSecret。',
};

/** 生成原生渠道的凭据字段：取 LangBot 字段集，剔除网关未实现的，并清理随之失效的条件。 */
function nativeCredentialFields(platformName: string): CredentialFieldDef[] {
  const def = LANGBOT_PLATFORMS[platformName];
  const dropped = new Set(NATIVE_UNSUPPORTED_FIELDS[platformName] || []);
  const placeholders = NATIVE_FIELD_PLACEHOLDERS[platformName] || {};
  const note = NATIVE_LOGIN_NOTES[platformName];
  return (def?.fields || [])
    .filter((f) => !dropped.has(f.key))
    .map((f) => {
      const showIf = f.showIf && dropped.has(f.showIf.field) ? undefined : f.showIf;
      const disableIf = f.disableIf && dropped.has(f.disableIf.field) ? undefined : f.disableIf;
      const placeholder = placeholders[f.key];
      const description = f.loginPlatform && note ? `${f.description || ''}\n${note}` : f.description;
      return {
        ...f,
        showIf,
        disableIf,
        placeholder: placeholder || f.placeholder,
        description,
      };
    });
}

/** 组装一条原生渠道：元数据取自 LangBot manifest，能力与凭据由本项目决定。 */
function nativeManifest(
  type: keyof typeof NATIVE_PLATFORM_SOURCES,
  aliases: string[],
  capabilities: string[],
): ChannelManifest {
  const platformName = NATIVE_PLATFORM_SOURCES[type];
  const def = LANGBOT_PLATFORMS[platformName];
  return {
    type,
    langbotName: platformName,
    aliases,
    label: def.label,
    description: def.description,
    icon: def.icon,
    categories: def.categories,
    helpLinks: def.helpLinks,
    communityMaintained: def.communityMaintained ?? false,
    supported: true,
    selectable: true,
    capabilities,
    // 平台能力：路由规则的事件选择器（「支持的事件」弹窗）据此渲染。
    supportedEvents: def.supportedEvents,
    supportedApis: def.supportedApis,
    platformSpecificApis: def.platformSpecificApis,
    credentialFields: nativeCredentialFields(platformName),
  };
}

/** 本项目已有真实网关的三条渠道；平台元数据与事件能力都来自 LangBot manifest。 */
const NATIVE_MANIFESTS: ChannelManifest[] = [
  nativeManifest('dingtalk', ['dingtalk-omni'], ['text', 'markdown', 'card', 'stream']),
  nativeManifest('wecom', ['wecombot-omni', 'wecombot'], ['text', 'markdown']),
  // 个人微信（微信官方个人助手）：扫码登录 + 长轮询消息运行时，只有文本回复。
  nativeManifest(WEIXIN_CHANNEL_TYPE, ['openclaw-weixin'], ['text']),
];

/** 历史渠道：保留旧数据可读，但不再出现在新建选择器中。 */
const LEGACY_MANIFESTS: ChannelManifest[] = [
  {
    type: 'feishu',
    label: '飞书（旧）',
    description: '历史渠道标识，请使用 lark-omni；网关实现中，暂不可配置',
    // 历史渠道＝旧版适配器：前端据此归入「旧版适配器」分组并打「过时」标记，
    // 存量机器人打开配置页时仍能在下拉里看到自己正在用的渠道。
    legacy: true,
    supported: false,
    selectable: false,
    capabilities: [],
    credentialFields: [
      { key: 'clientId', label: 'AppID', type: 'string', required: true, placeholder: '飞书自建应用 AppID' },
      { key: 'secret', label: 'AppSecret', type: 'secret', required: true, secret: true, placeholder: '飞书 AppSecret' },
      { key: 'extra.encryptKey', label: 'Encrypt Key', type: 'string', placeholder: '事件加密密钥（可选）', secret: true },
    ],
  },
];

export const CHANNEL_MANIFESTS: ChannelManifest[] = [
  ...NATIVE_MANIFESTS,
  ...LEGACY_MANIFESTS,
  ...LANGBOT_CATALOG,
];

/** 含兼容别名，供 DTO 校验与历史数据读取使用。 */
export const CHANNEL_TYPES = Array.from(new Set(
  CHANNEL_MANIFESTS.flatMap((m) => [m.type, ...(m.aliases || [])]),
));

export function isChannelType(v: unknown): boolean {
  return typeof v === 'string' && CHANNEL_TYPES.includes(v.trim());
}

export function channelManifest(type: string | undefined): ChannelManifest | undefined {
  if (typeof type !== 'string') return undefined;
  const key = type.trim();
  return CHANNEL_MANIFESTS.find((m) => m.type === key || (m.aliases || []).includes(key));
}

export function listChannelManifests(): ChannelManifest[] {
  return CHANNEL_MANIFESTS.map((m) => ({
    ...m,
    aliases: m.aliases ? [...m.aliases] : undefined,
    categories: m.categories ? [...m.categories] : undefined,
    credentialFields: m.credentialFields.map((f) => ({ ...f })),
    // 扫码登录入口（loginPlatform 字段）是否已接入后端扫码代理：
    // 前端据此决定按钮是「开始扫码」还是「按文档自行创建应用」。
    qrLoginSupported: m.credentialFields.some(
      (f) => !!f.loginPlatform && (QR_LOGIN_PLATFORMS as readonly string[]).includes(f.loginPlatform),
    ),
  }));
}
