/**
 * LangBot 渠道定义（平台元数据 + 凭据字段）—— 自动生成，请勿手工编辑。
 *
 * 生成器：apps/api/scripts/gen-langbot-fields.mjs
 * 源：.langbot-reference/src/langbot/pkg/platform/{adapters/*\/manifest.yaml,sources/*.yaml}
 *
 * type 保留 LangBot 原始语义；key 为本项目配置键（原始名见 langbotKey）。
 * 产品决策（是否支持 / 是否可选 / 能力标签）不在本文件，见 langbot-adapters.ts。
 */
import type { CredentialFieldDef } from './channel-manifest.js';

export interface LangBotPlatformDef {
  label: string;
  description: string;
  icon?: string;
  categories: string[];
  helpLinks?: { zh?: string; en?: string };
  /** 旧版 source 名等兼容别名。 */
  aliases: string[];
  /** 旧版条目指向的上游平台名（图标、文档按它取）。 */
  langbotName?: string;
  /** 该平台支持的事件：路由规则的事件选择器数据源。 */
  supportedEvents?: string[];
  /** 通用 API 能力（对齐 LangBot spec.supported_apis）。 */
  supportedApis?: { required: string[]; optional: string[] };
  /** 平台特有 API（对齐 LangBot spec.platform_specific_apis）。 */
  platformSpecificApis?: Array<{ action: string; description?: string }>;
  /**
   * 机器人能否主动发消息（对齐 LangBot proactive_info，注入到 spec.proactive）。
   * level=yes 显示「允许」；limited 显示限制说明；unknown/缺失不显示。
   * notes 已取简体中文；checked 为官方规则核对日期；source 为规则来源链接。
   */
  proactive?: { level: string; notes: string[]; source?: string; checked?: string };
  /** 旧版适配器：前端归入「旧版适配器」折叠分组。 */
  legacy?: boolean;
  /** 社区维护适配器。 */
  communityMaintained?: boolean;
  /**
   * 由本项目原生渠道承载的平台（钉钉 / 企微）：渠道清单里不再单列一条，
   * 但 supportedEvents 等平台能力仍以本条为准。
   */
  nativeCovered?: boolean;
  fields: CredentialFieldDef[];
}

export const LANGBOT_PLATFORMS: Record<string, LangBotPlatformDef> =   {
  "aiocqhttp-legacy": {
    "label": "OneBot v11",
    "description": "OneBot v11 适配器，用于接入 QQ 机器人协议端，请查看文档了解使用方式",
    "icon": "onebot.png",
    "categories": [
      "popular",
      "protocol"
    ],
    "helpLinks": {
      "zh": "https://langbot.app/docs/zh/usage/platforms/qq/aiocqhttp/napcat",
      "en": "https://langbot.app/docs/en/usage/platforms/qq/aiocqhttp/napcat"
    },
    "aliases": [],
    "langbotName": "aiocqhttp",
    "proactive": {
      "level": "yes",
      "notes": [
        "非官方客户端：没有公开限额，但频繁主动发消息可能导致 QQ 账号被风控。"
      ],
      "checked": "2026-12-02"
    },
    "legacy": true,
    "fields": [
      {
        "key": "host",
        "label": "主机",
        "type": "string",
        "required": true,
        "description": "OneBot v11 监听的反向 WS 主机，除非你知道自己在做什么，否则请写 0.0.0.0",
        "default": "0.0.0.0"
      },
      {
        "key": "port",
        "label": "端口",
        "type": "integer",
        "required": true,
        "description": "监听的端口",
        "default": 2280
      },
      {
        "key": "access-token",
        "label": "访问令牌",
        "type": "string",
        "description": "自定义的与协议端的连接令牌，若协议端未设置，则不填",
        "secret": true
      }
    ]
  },
  "dingtalk-omni": {
    "label": "钉钉",
    "description": "钉钉适配器，支持事件驱动编排",
    "icon": "dingtalk.svg",
    "categories": [
      "popular",
      "china"
    ],
    "helpLinks": {
      "zh": "https://langbot.app/docs/zh/usage/platforms/dingtalk",
      "en": "https://langbot.app/docs/en/usage/platforms/dingtalk"
    },
    "aliases": [],
    "supportedEvents": [
      "message.received",
      "feedback.received",
      "group.member_joined",
      "group.member_left",
      "group.info_updated",
      "dingtalk.card_action",
      "platform.specific",
      "interaction.callback"
    ],
    "supportedApis": {
      "required": [
        "send_message",
        "reply_message"
      ],
      "optional": [
        "get_message",
        "get_group_info",
        "get_group_list",
        "get_group_member_info",
        "get_user_info",
        "get_friend_list",
        "get_file_url",
        "call_platform_api",
        "send_interaction",
        "get_interaction_capabilities",
        "update_interaction"
      ]
    },
    "platformSpecificApis": [
      {
        "action": "check_access_token",
        "description": "检查当前钉钉 access token 是否可用"
      },
      {
        "action": "refresh_access_token",
        "description": "刷新钉钉 access token"
      },
      {
        "action": "get_file_url",
        "description": "将钉钉 downloadCode 解析为文件 URL"
      },
      {
        "action": "get_audio_base64",
        "description": "通过 downloadCode 下载钉钉语音并转为 base64"
      },
      {
        "action": "download_image_base64",
        "description": "通过 downloadCode 下载钉钉图片并转为 base64"
      }
    ],
    "proactive": {
      "level": "yes",
      "notes": [
        "机器人需要已安装到组织并开启单聊能力。",
        "群自定义机器人（Webhook）：每分钟最多 20 条，超出后限流 10 分钟。"
      ],
      "source": "https://open.dingtalk.com/document/orgapp/custom-robots-send-group-messages",
      "checked": "2026-12-02"
    },
    "nativeCovered": true,
    "fields": [
      {
        "key": "one-click-create",
        "label": "一键创建应用",
        "type": "qr-code-login",
        "description": "使用钉钉扫码创建应用并自动填写凭据，机器人身份会自动识别。",
        "loginPlatform": "dingtalk"
      },
      {
        "key": "clientId",
        "label": "客户端ID",
        "type": "string",
        "langbotKey": "client_id",
        "required": true
      },
      {
        "key": "secret",
        "label": "客户端密钥",
        "type": "string",
        "langbotKey": "client_secret",
        "required": true,
        "secret": true
      },
      {
        "key": "aiCardTyping",
        "label": "使用卡片回复",
        "type": "boolean",
        "langbotKey": "markdown_card",
        "description": "使用内置 A2UI 卡片提供 Markdown、流式回复和交互能力，无需配置卡片模板。应用必须开通 AICard.Instance.Write 权限。",
        "default": true
      }
    ]
  },
  "discord-legacy": {
    "label": "Discord",
    "description": "Discord 适配器，需要可连接 Discord 服务器的网络环境",
    "icon": "discord.svg",
    "categories": [
      "popular",
      "global"
    ],
    "helpLinks": {
      "zh": "https://langbot.app/docs/zh/usage/platforms/discord",
      "en": "https://langbot.app/docs/en/usage/platforms/discord"
    },
    "aliases": [],
    "langbotName": "discord",
    "proactive": {
      "level": "yes",
      "notes": [
        "可以发到机器人有权限的频道；用户不接受私信时私信会失败。",
        "每个机器人每秒最多 50 次请求；各频道的限额随响应返回。"
      ],
      "source": "https://docs.discord.com/developers/topics/rate-limits",
      "checked": "2026-12-02"
    },
    "legacy": true,
    "fields": [
      {
        "key": "clientId",
        "label": "客户端ID",
        "type": "string",
        "langbotKey": "client_id",
        "required": true
      },
      {
        "key": "token",
        "label": "令牌",
        "type": "string",
        "required": true,
        "secret": true
      }
    ]
  },
  "discord-omni": {
    "label": "Discord",
    "description": "Discord 适配器，支持事件驱动编排",
    "icon": "discord.svg",
    "categories": [
      "popular",
      "global"
    ],
    "helpLinks": {
      "zh": "https://langbot.app/docs/zh/usage/platforms/discord",
      "en": "https://langbot.app/docs/en/usage/platforms/discord"
    },
    "aliases": [
      "discord"
    ],
    "supportedEvents": [
      "message.received",
      "message.edited",
      "message.deleted",
      "message.reaction",
      "group.member_joined",
      "group.member_left",
      "bot.invited_to_group",
      "bot.removed_from_group",
      "platform.specific",
      "interaction.callback"
    ],
    "supportedApis": {
      "required": [
        "send_message",
        "reply_message"
      ],
      "optional": [
        "edit_message",
        "delete_message",
        "forward_message",
        "get_group_info",
        "get_group_member_list",
        "get_group_member_info",
        "get_user_info",
        "get_file_url",
        "mute_member",
        "unmute_member",
        "kick_member",
        "leave_group",
        "call_platform_api",
        "send_interaction",
        "update_interaction",
        "get_interaction_capabilities"
      ]
    },
    "platformSpecificApis": [
      {
        "action": "get_channel",
        "description": "获取频道信息"
      },
      {
        "action": "get_guild",
        "description": "获取服务器信息"
      },
      {
        "action": "get_guild_channels",
        "description": "获取服务器频道列表"
      },
      {
        "action": "get_guild_roles",
        "description": "获取服务器角色列表"
      },
      {
        "action": "create_invite",
        "description": "创建频道邀请链接"
      },
      {
        "action": "pin_message",
        "description": "置顶消息"
      },
      {
        "action": "unpin_message",
        "description": "取消置顶消息"
      },
      {
        "action": "add_reaction",
        "description": "添加表情回应"
      },
      {
        "action": "remove_reaction",
        "description": "移除表情回应"
      },
      {
        "action": "typing",
        "description": "发送正在输入状态"
      }
    ],
    "proactive": {
      "level": "yes",
      "notes": [
        "可以发到机器人有权限的频道；用户不接受私信时私信会失败。",
        "每个机器人每秒最多 50 次请求；各频道的限额随响应返回。"
      ],
      "source": "https://docs.discord.com/developers/topics/rate-limits",
      "checked": "2026-12-02"
    },
    "fields": [
      {
        "key": "clientId",
        "label": "客户端 ID",
        "type": "string",
        "langbotKey": "client_id",
        "required": true
      },
      {
        "key": "token",
        "label": "令牌",
        "type": "string",
        "required": true,
        "secret": true
      }
    ]
  },
  "http_bot": {
    "label": "HTTP 通用接入",
    "description": "通过 HTTP 接入后端系统，以签名 Webhook 发送消息，通过回调接收回复。",
    "icon": "http_bot.svg",
    "categories": [
      "popular",
      "global"
    ],
    "helpLinks": {
      "zh": "https://langbot.app/docs/zh/platforms/http-bot",
      "en": "https://langbot.app/docs/en/platforms/http-bot"
    },
    "aliases": [],
    "supportedEvents": [
      "message.received"
    ],
    "supportedApis": {
      "required": [
        "send_message",
        "reply_message"
      ],
      "optional": []
    },
    "proactive": {
      "level": "yes",
      "notes": [
        "发送到你的回调地址，没有平台限额。"
      ],
      "checked": "2026-12-02"
    },
    "fields": [
      {
        "key": "webhook_url",
        "label": "入站 Webhook 地址",
        "type": "webhook-url",
        "description": "复制此地址。你的后端将消息以签名方式 POST 到这里。"
      },
      {
        "key": "inbound_secret",
        "label": "入站签名密钥",
        "type": "string",
        "required": true,
        "description": "你的后端用于对入站请求做 HMAC-SHA256 签名的密钥；LangBot 据此校验每个入站 POST。",
        "secret": true
      },
      {
        "key": "callback_url",
        "label": "出站回调地址",
        "type": "string",
        "required": true,
        "description": "LangBot 将回复 POST 到此地址。一轮对话可能触发多次回调（一问多答）。出于安全考虑，回调地址只取自此配置，不允许逐条消息覆盖。"
      },
      {
        "key": "outbound_secret",
        "label": "出站签名密钥",
        "type": "string",
        "description": "LangBot 用于对出站回调签名的密钥，供你的接收端校验。留空时回退使用入站密钥。",
        "secret": true
      },
      {
        "key": "default_session_type",
        "label": "默认会话类型",
        "type": "select",
        "description": "入站消息未携带 session_type 时使用的会话类型。",
        "default": "person",
        "options": [
          {
            "value": "person",
            "label": "个人（一对一）"
          },
          {
            "value": "group",
            "label": "群组"
          }
        ]
      },
      {
        "key": "signature_required",
        "label": "强制入站签名校验",
        "type": "boolean",
        "description": "开启（推荐）后，每个入站 POST 都必须带有效签名。仅在受信任内网的本地开发时关闭。",
        "default": true
      },
      {
        "key": "callback_timeout",
        "label": "回调超时（秒）",
        "type": "integer",
        "description": "单次回调的 HTTP 超时时间。",
        "default": 15
      },
      {
        "key": "callback_max_retries",
        "label": "回调最大重试次数",
        "type": "integer",
        "description": "超时或 5xx 时按指数退避重试的次数。",
        "default": 3
      }
    ]
  },
  "kook-legacy": {
    "label": "KOOK",
    "description": "KOOK 适配器(原开黑啦)，支持频道消息和私聊消息",
    "icon": "kook.png",
    "categories": [
      "china"
    ],
    "helpLinks": {
      "zh": "https://langbot.app/docs/zh/usage/platforms/kook",
      "en": "https://langbot.app/docs/en/usage/platforms/kook"
    },
    "aliases": [],
    "langbotName": "kook",
    "proactive": {
      "level": "yes",
      "notes": [
        "每个开发者账号每天最多 10000 条，所有机器人共用。"
      ],
      "source": "https://developer.kookapp.cn/doc/rate-limit",
      "checked": "2026-12-02"
    },
    "legacy": true,
    "communityMaintained": true,
    "fields": [
      {
        "key": "token",
        "label": "机器人令牌",
        "type": "string",
        "required": true,
        "secret": true
      }
    ]
  },
  "kook-omni": {
    "label": "KOOK",
    "description": "KOOK 适配器，支持事件驱动编排、频道消息和私聊消息。",
    "icon": "kook.png",
    "categories": [
      "global"
    ],
    "helpLinks": {
      "zh": "https://langbot.app/docs/zh/usage/platforms/kook",
      "en": "https://langbot.app/docs/en/usage/platforms/kook"
    },
    "aliases": [
      "kook"
    ],
    "supportedEvents": [
      "message.received",
      "platform.specific"
    ],
    "supportedApis": {
      "required": [
        "send_message",
        "reply_message"
      ],
      "optional": [
        "get_message",
        "get_group_info",
        "get_group_list",
        "get_group_member_info",
        "get_user_info",
        "get_friend_list",
        "upload_file",
        "get_file_url",
        "delete_message",
        "forward_message",
        "call_platform_api"
      ]
    },
    "platformSpecificApis": [
      {
        "action": "get_current_user",
        "description": "获取当前机器人用户"
      },
      {
        "action": "get_user",
        "description": "获取用户信息"
      },
      {
        "action": "get_channel",
        "description": "获取频道信息"
      },
      {
        "action": "get_guild",
        "description": "获取服务器信息"
      },
      {
        "action": "get_gateway",
        "description": "获取 WebSocket 网关地址"
      },
      {
        "action": "send_direct_message",
        "description": "发送 KOOK 私聊消息"
      }
    ],
    "proactive": {
      "level": "yes",
      "notes": [
        "每个开发者账号每天最多 10000 条，所有机器人共用。"
      ],
      "source": "https://developer.kookapp.cn/doc/rate-limit",
      "checked": "2026-12-02"
    },
    "communityMaintained": true,
    "fields": [
      {
        "key": "token",
        "label": "Bot Token",
        "type": "string",
        "required": true,
        "secret": true
      },
      {
        "key": "enable-stream-reply",
        "label": "启用流式回复",
        "type": "boolean",
        "required": true,
        "description": "用于聊天和插件主动发起的流式回复。",
        "default": false
      }
    ]
  },
  "lark-legacy": {
    "label": "飞书",
    "description": "飞书适配器，支持长连接和 Webhook 两种接入方式，请查看文档了解使用方式",
    "icon": "lark.svg",
    "categories": [
      "popular",
      "china",
      "global"
    ],
    "helpLinks": {
      "zh": "https://langbot.app/docs/zh/usage/platforms/lark",
      "en": "https://langbot.app/docs/en/usage/platforms/lark"
    },
    "aliases": [],
    "langbotName": "lark",
    "proactive": {
      "level": "yes",
      "notes": [
        "对应用可用范围内的用户；群聊中机器人需要在群里且允许发言。",
        "每个用户、每个群每秒最多 5 条。"
      ],
      "source": "https://open.feishu.cn/document/server-docs/im-v1/message/create",
      "checked": "2026-12-02"
    },
    "legacy": true,
    "fields": [
      {
        "key": "domain",
        "label": "平台域名",
        "type": "select",
        "description": "选择开放平台域名，国内使用飞书，海外使用 Lark",
        "default": "https://open.feishu.cn",
        "options": [
          {
            "value": "https://open.feishu.cn",
            "label": "飞书 (open.feishu.cn)"
          },
          {
            "value": "https://open.larksuite.com",
            "label": "Lark (open.larksuite.com)"
          },
          {
            "value": "custom",
            "label": "自定义"
          }
        ]
      },
      {
        "key": "custom_domain",
        "label": "自定义域名",
        "type": "string",
        "description": "输入完整的域名 URL，例如 https://open.example.com",
        "showIf": {
          "field": "domain",
          "operator": "eq",
          "value": "custom"
        }
      },
      {
        "key": "one-click-create",
        "label": "一键创建应用",
        "type": "qr-code-login",
        "description": "扫码自动创建飞书应用并填写凭据",
        "loginPlatform": "feishu"
      },
      {
        "key": "clientId",
        "label": "应用ID",
        "type": "string",
        "langbotKey": "app_id",
        "required": true
      },
      {
        "key": "secret",
        "label": "应用密钥",
        "type": "string",
        "langbotKey": "app_secret",
        "required": true,
        "secret": true
      },
      {
        "key": "bot_name",
        "label": "机器人名称",
        "type": "string",
        "required": true,
        "description": "必须与飞书机器人名称一致，否则机器人将无法在群内正常接收消息"
      },
      {
        "key": "enable-webhook",
        "label": "启用Webhook模式",
        "type": "boolean",
        "required": true,
        "description": "如果启用，机器人将使用 Webhook 模式接收消息。否则，将使用 WS 长连接模式",
        "default": false
      },
      {
        "key": "webhook_url",
        "label": "Webhook 回调地址",
        "type": "webhook-url",
        "description": "复制此地址并粘贴到飞书应用的 Webhook 配置中",
        "showIf": {
          "field": "enable-webhook",
          "operator": "eq",
          "value": true
        }
      },
      {
        "key": "verification-token",
        "label": "验证令牌（Verification Token）",
        "type": "string",
        "description": "从飞书事件订阅配置复制；Encrypt Key 为空时必填。",
        "showIf": {
          "field": "enable-webhook",
          "operator": "eq",
          "value": true
        },
        "secret": true
      },
      {
        "key": "encrypt-key",
        "label": "加密密钥",
        "type": "string",
        "description": "仅在启用 Webhook 模式时有效，请填写加密密钥",
        "showIf": {
          "field": "enable-webhook",
          "operator": "eq",
          "value": true
        },
        "secret": true
      },
      {
        "key": "enable-stream-reply",
        "label": "启用飞书流式回复模式",
        "type": "boolean",
        "required": true,
        "description": "用于流水线和插件主动发起的流式回复。如果启用，将使用飞书流式方式来回复内容",
        "default": false
      },
      {
        "key": "app_type",
        "label": "应用类型",
        "type": "select",
        "description": "默认为企业自建应用，参考 https://open.feishu.cn/document/platform-overveiw/overview",
        "default": "self",
        "options": [
          {
            "value": "self",
            "label": "自建应用"
          },
          {
            "value": "isv",
            "label": "商店应用"
          }
        ]
      },
      {
        "key": "bot_added_welcome",
        "label": "机器人进群欢迎语",
        "type": "text",
        "description": "机器人进群欢迎语，支持 Markdown 格式"
      }
    ]
  },
  "lark-omni": {
    "label": "飞书",
    "description": "飞书适配器，支持事件驱动编排、自建/商店应用和长连接/Webhook 两种通信模式。",
    "icon": "lark.svg",
    "categories": [
      "popular",
      "china",
      "global"
    ],
    "helpLinks": {
      "zh": "https://langbot.app/docs/zh/usage/platforms/lark",
      "en": "https://langbot.app/docs/en/usage/platforms/lark"
    },
    "aliases": [
      "lark"
    ],
    "supportedEvents": [
      "message.received",
      "bot.invited_to_group",
      "bot.removed_from_group",
      "group.member_joined",
      "group.member_left",
      "group.info_updated",
      "message.deleted",
      "message.reaction",
      "platform.specific",
      "interaction.callback"
    ],
    "supportedApis": {
      "required": [
        "send_message",
        "reply_message"
      ],
      "optional": [
        "get_message",
        "get_group_info",
        "get_group_member_info",
        "get_user_info",
        "get_file_url",
        "call_platform_api",
        "send_interaction",
        "update_interaction",
        "get_interaction_capabilities"
      ]
    },
    "platformSpecificApis": [
      {
        "action": "check_tenant_access_token",
        "description": "检查 tenant access token 是否可获取"
      },
      {
        "action": "refresh_app_access_token",
        "description": "刷新商店应用 app access token"
      },
      {
        "action": "refresh_tenant_access_token",
        "description": "刷新商店应用 tenant access token"
      },
      {
        "action": "get_chat",
        "description": "获取飞书会话信息"
      },
      {
        "action": "get_message",
        "description": "获取飞书消息"
      },
      {
        "action": "get_message_resource",
        "description": "下载消息图片/文件资源"
      }
    ],
    "proactive": {
      "level": "yes",
      "notes": [
        "对应用可用范围内的用户；群聊中机器人需要在群里且允许发言。",
        "每个用户、每个群每秒最多 5 条。"
      ],
      "source": "https://open.feishu.cn/document/server-docs/im-v1/message/create",
      "checked": "2026-12-02"
    },
    "fields": [
      {
        "key": "domain",
        "label": "平台域名",
        "type": "select",
        "description": "选择开放平台域名，国内使用飞书，海外使用 Lark",
        "default": "https://open.feishu.cn",
        "options": [
          {
            "value": "https://open.feishu.cn",
            "label": "飞书 (open.feishu.cn)"
          },
          {
            "value": "https://open.larksuite.com",
            "label": "Lark (open.larksuite.com)"
          },
          {
            "value": "custom",
            "label": "自定义"
          }
        ]
      },
      {
        "key": "custom_domain",
        "label": "自定义域名",
        "type": "string",
        "description": "输入完整的域名 URL，例如 https://open.example.com",
        "showIf": {
          "field": "domain",
          "operator": "eq",
          "value": "custom"
        }
      },
      {
        "key": "one-click-create",
        "label": "一键创建应用",
        "type": "qr-code-login",
        "description": "扫码自动创建飞书应用并填写凭据",
        "loginPlatform": "feishu"
      },
      {
        "key": "clientId",
        "label": "应用ID",
        "type": "string",
        "langbotKey": "app_id",
        "required": true,
        "description": "从飞书开放平台应用的「凭证与基础信息」复制 App ID，用于标识此机器人使用的应用。"
      },
      {
        "key": "secret",
        "label": "应用密钥",
        "type": "string",
        "langbotKey": "app_secret",
        "required": true,
        "description": "从同一应用的「凭证与基础信息」复制 App Secret，与 App ID 配合获取 API 访问令牌；它不是 Webhook 的 Encrypt Key。",
        "secret": true
      },
      {
        "key": "enable-webhook",
        "label": "启用 Webhook 模式",
        "type": "boolean",
        "required": true,
        "description": "启用 Request URL 回调模式。关闭时使用 WebSocket 长连接模式。",
        "default": false
      },
      {
        "key": "webhook_url",
        "label": "Webhook 回调地址",
        "type": "webhook-url",
        "description": "复制此地址并粘贴到飞书应用事件订阅的 Request URL 中。",
        "showIf": {
          "field": "enable-webhook",
          "operator": "eq",
          "value": true
        }
      },
      {
        "key": "verification-token",
        "label": "验证令牌（Verification Token）",
        "type": "string",
        "description": "从飞书开放平台应用的「事件与回调 → 加密策略」复制 Verification Token。Encrypt Key 为空时必填，明文回调仅在令牌一致时接受；设置 Encrypt Key 后仍必须通过签名校验，不能用此令牌替代。",
        "showIf": {
          "field": "enable-webhook",
          "operator": "eq",
          "value": true
        },
        "secret": true
      },
      {
        "key": "encrypt-key",
        "label": "加密密钥",
        "type": "string",
        "description": "从飞书开放平台应用的「事件与回调 → 加密策略」复制 Encrypt Key，两边必须一致，用于回调签名校验和加密正文解密。两边均留空时，需填写 Verification Token 校验明文回调。",
        "showIf": {
          "field": "enable-webhook",
          "operator": "eq",
          "value": true
        },
        "secret": true
      },
      {
        "key": "enable-stream-reply",
        "label": "启用飞书流式回复模式",
        "type": "boolean",
        "required": true,
        "description": "用于聊天和插件主动发起的流式回复。如果启用，将使用可更新的飞书卡片进行流式回复。",
        "default": false
      },
      {
        "key": "app_type",
        "label": "应用类型",
        "type": "select",
        "description": "与飞书开放平台中的应用类型保持一致；企业内部使用的应用选择「自建应用」，通过应用商店分发的 ISV 应用选择「商店应用」。",
        "default": "self",
        "options": [
          {
            "value": "self",
            "label": "自建应用"
          },
          {
            "value": "isv",
            "label": "商店应用"
          }
        ]
      },
      {
        "key": "bot_added_welcome",
        "label": "机器人进群欢迎语",
        "type": "text",
        "description": "机器人加入群聊时发送的可选文本，可自行填写欢迎语，并在飞书订阅 im.chat.member.bot.added_v1 事件；留空则不发送。"
      }
    ]
  },
  "LINE-legacy": {
    "label": "LINE",
    "description": "LINE适配器，需要公网地址以接收 LINE 消息推送，请查看文档了解使用方式",
    "icon": "line.png",
    "categories": [
      "popular",
      "global"
    ],
    "helpLinks": {
      "zh": "https://langbot.app/docs/zh/usage/platforms/line",
      "en": "https://langbot.app/docs/en/usage/platforms/line"
    },
    "aliases": [],
    "langbotName": "LINE",
    "proactive": {
      "level": "limited",
      "notes": [
        "只能发给加了好友且没有屏蔽账号的用户。",
        "主动推送占用 LINE 套餐的每月额度（日本免费方案每月 200 条）；回复不计数。"
      ],
      "source": "https://developers.line.biz/en/docs/messaging-api/pricing/",
      "checked": "2026-12-02"
    },
    "legacy": true,
    "fields": [
      {
        "key": "webhook_url",
        "label": "Webhook 回调地址",
        "type": "webhook-url",
        "description": "复制此地址并粘贴到 LINE 频道的 Webhook 配置中"
      },
      {
        "key": "channel_access_token",
        "label": "频道访问令牌",
        "type": "string",
        "required": true,
        "secret": true
      },
      {
        "key": "channel_secret",
        "label": "消息密钥",
        "type": "string",
        "required": true,
        "description": "请填写加密密钥",
        "secret": true
      }
    ]
  },
  "line-omni": {
    "label": "LINE",
    "description": "LINE 适配器，支持事件驱动编排，通过统一 Webhook 接收消息。",
    "icon": "line.png",
    "categories": [
      "popular",
      "global"
    ],
    "helpLinks": {
      "zh": "https://langbot.app/docs/zh/usage/platforms/line",
      "en": "https://langbot.app/docs/en/usage/platforms/line"
    },
    "aliases": [
      "line",
      "LINE"
    ],
    "supportedEvents": [
      "message.received",
      "message.deleted",
      "group.member_joined",
      "group.member_left",
      "bot.invited_to_group",
      "bot.removed_from_group",
      "platform.specific"
    ],
    "supportedApis": {
      "required": [
        "send_message",
        "reply_message"
      ],
      "optional": [
        "get_user_info",
        "get_group_info",
        "leave_group",
        "call_platform_api"
      ]
    },
    "platformSpecificApis": [
      {
        "action": "get_bot_info",
        "description": "返回 LINE 官方账号资料"
      },
      {
        "action": "get_profile",
        "description": "调用 LINE 用户资料接口"
      },
      {
        "action": "get_group_summary",
        "description": "调用 LINE 群组摘要接口"
      }
    ],
    "proactive": {
      "level": "limited",
      "notes": [
        "只能发给加了好友且没有屏蔽账号的用户。",
        "主动推送占用 LINE 套餐的每月额度（日本免费方案每月 200 条）；回复不计数。"
      ],
      "source": "https://developers.line.biz/en/docs/messaging-api/pricing/",
      "checked": "2026-12-02"
    },
    "fields": [
      {
        "key": "webhook_url",
        "label": "Webhook 回调地址",
        "type": "webhook-url",
        "description": "将此地址填入 LINE Developers 控制台的 Webhook 设置，并启用「Use webhook」。"
      },
      {
        "key": "channel_access_token",
        "label": "频道访问令牌",
        "type": "string",
        "required": true,
        "description": "用于发送消息的长期频道访问令牌。",
        "secret": true
      },
      {
        "key": "channel_secret",
        "label": "频道密钥",
        "type": "string",
        "required": true,
        "description": "用于校验入站 Webhook 的 X-Line-Signature 的频道密钥。",
        "secret": true
      }
    ]
  },
  "matrix": {
    "label": "Matrix",
    "description": "Matrix 协议适配器，支持自建 Synapse 服务器及任何 Matrix 兼容的 Homeserver",
    "icon": "matrix.png",
    "categories": [
      "global",
      "protocol"
    ],
    "aliases": [],
    "proactive": {
      "level": "yes",
      "notes": [
        "机器人已加入的房间；受 Homeserver 限流（Synapse 默认约每 5 秒 1 条，可突发 10 条）。"
      ],
      "source": "https://element-hq.github.io/synapse/latest/usage/configuration/config_documentation.html",
      "checked": "2026-12-02"
    },
    "communityMaintained": true,
    "fields": [
      {
        "key": "homeserver_url",
        "label": "Homeserver 地址",
        "type": "string",
        "required": true,
        "description": "Matrix Homeserver 的地址，例如 http://localhost:8008",
        "default": "http://localhost:8008"
      },
      {
        "key": "user_id",
        "label": "机器人用户 ID",
        "type": "string",
        "required": true,
        "description": "完整的 Matrix 用户 ID，例如 @bot:localhost",
        "default": "@langbot:localhost"
      },
      {
        "key": "access_token",
        "label": "访问令牌",
        "type": "string",
        "required": true,
        "description": "通过 Matrix Client API 登录获取的访问令牌",
        "secret": true
      },
      {
        "key": "bridge_user_id",
        "label": "桥机器人用户 ID（单桥兼容）",
        "type": "string",
        "description": "单桥机器人用户 ID（旧格式兼容）。推荐使用 bridges 配置多桥。例如 @discordbot:localhost"
      },
      {
        "key": "bridge_login_command",
        "label": "桥登录命令（单桥兼容）",
        "type": "string",
        "description": "单桥登录命令（旧格式兼容）。例如 !discord login"
      },
      {
        "key": "bridge_login_success_keyword",
        "label": "桥登录成功关键词（单桥兼容）",
        "type": "string",
        "description": "单桥登录成功关键词（旧格式兼容）。例如 Successfully logged in",
        "default": "Successfully logged in"
      },
      {
        "key": "bridges",
        "label": "桥配置（多桥）",
        "type": "string",
        "description": "JSON 数组格式的多桥配置。每个桥: {\"user_id\": \"@bot:host\", \"login_command\": \"!xx login\", \"success_keyword\": \"logged in\", \"check_command\": \"!xx ping\"}。 示例: [{\"user_id\":\"@discordbot:localhost\",\"login_command\":\"!discord login\",\"success_keyword\":\"logged in\"}, {\"user_id\":\"@telegrambot:localhost\",\"login_command\":\"!tg login\",\"success_keyword\":\"logged in\"}]\n"
      }
    ]
  },
  "mattermost": {
    "label": "Mattermost",
    "description": "使用 Mattermost v4 REST API 与 WebSocket 的 Bot Account 适配器。请将我添加到您想要我互动的团队与频道。请使用浏览器或桌面应用进行操作。",
    "icon": "mattermost.svg",
    "categories": [
      "global"
    ],
    "aliases": [],
    "proactive": {
      "level": "yes",
      "notes": [
        "服务器限流默认关闭；开启后默认每秒 10 次请求。"
      ],
      "source": "https://docs.mattermost.com/administration-guide/configure/rate-limiting-configuration-settings.html",
      "checked": "2026-12-02"
    },
    "communityMaintained": true,
    "fields": [
      {
        "key": "server_url",
        "label": "Mattermost 服务器地址",
        "type": "string",
        "required": true,
        "description": "Mattermost 服务器基础地址，例如 https://mattermost.example.com"
      },
      {
        "key": "access_token",
        "label": "Bot 访问令牌",
        "type": "string",
        "required": true,
        "description": "为 Mattermost Bot Account 生成的个人访问令牌",
        "secret": true
      },
      {
        "key": "enable_stream_reply",
        "label": "启用流式回复",
        "type": "boolean",
        "description": "用于流水线和插件主动发起的流式回复。在 LangBot 生成回复时持续更新同一条 Mattermost 消息",
        "default": true
      }
    ]
  },
  "officialaccount-legacy": {
    "label": "微信公众号",
    "description": "微信公众号适配器，需要公网地址以接收消息推送，请查看文档了解使用方式",
    "icon": "officialaccount.png",
    "categories": [
      "china"
    ],
    "helpLinks": {
      "zh": "https://langbot.app/docs/zh/usage/platforms/wxoa",
      "en": "https://langbot.app/docs/en/usage/platforms/wxoa"
    },
    "aliases": [],
    "langbotName": "officialaccount",
    "proactive": {
      "level": "limited",
      "notes": [
        "客服消息：用户发消息后 48 小时内最多 5 条；点击菜单、关注或扫码后 1 分钟内最多 3 条。",
        "超出这个时间窗后，只有认证服务号能发送模板消息或用户订阅过的通知。"
      ],
      "source": "https://developers.weixin.qq.com/doc/service/api/customer/message/api_sendcustommessage.html",
      "checked": "2026-12-02"
    },
    "legacy": true,
    "fields": [
      {
        "key": "webhook_url",
        "label": "Webhook 回调地址",
        "type": "webhook-url",
        "description": "复制此地址并粘贴到微信公众号的 Webhook 配置中"
      },
      {
        "key": "__system.outbound_ips",
        "label": "IP 白名单",
        "type": "array[string]",
        "description": "请将这些 LangBot 服务器的出网 IP 添加到微信公众平台「基本配置」中的 IP 白名单",
        "default": [],
        "readonly": true
      },
      {
        "key": "token",
        "label": "令牌",
        "type": "unknown",
        "required": true,
        "secret": true
      },
      {
        "key": "EncodingAESKey",
        "label": "消息加解密密钥",
        "type": "string",
        "required": true,
        "secret": true
      },
      {
        "key": "clientId",
        "label": "应用ID",
        "type": "string",
        "langbotKey": "AppID",
        "required": true
      },
      {
        "key": "secret",
        "label": "应用密钥",
        "type": "string",
        "langbotKey": "AppSecret",
        "required": true,
        "secret": true
      },
      {
        "key": "Mode",
        "label": "接入模式",
        "type": "string",
        "required": true,
        "default": "drop"
      },
      {
        "key": "LoadingMessage",
        "label": "加载消息",
        "type": "string",
        "required": true,
        "default": "AI正在思考中，请发送任意内容获取回复。"
      },
      {
        "key": "api_base_url",
        "label": "API 基础 URL",
        "type": "string",
        "description": "可选，若您部署在内网环境并通过反向代理访问微信公众号 API，可根据文档修改此项",
        "default": "https://api.weixin.qq.com"
      }
    ]
  },
  "officialaccount-omni": {
    "label": "微信公众号",
    "description": "微信公众号适配器，支持事件驱动编排，通过统一 Webhook 接收公众号消息。send_message 仅在 Mode=auto 时可用，其他模式抛出 NotSupportedError。",
    "icon": "officialaccount.png",
    "categories": [
      "china"
    ],
    "helpLinks": {
      "zh": "https://langbot.app/docs/zh/usage/platforms/wxoa",
      "en": "https://langbot.app/docs/en/usage/platforms/wxoa"
    },
    "aliases": [
      "officialaccount"
    ],
    "supportedEvents": [
      "message.received",
      "platform.specific"
    ],
    "supportedApis": {
      "required": [
        "reply_message"
      ],
      "optional": [
        "get_message",
        "get_user_info",
        "get_friend_list",
        "call_platform_api",
        "send_message"
      ]
    },
    "platformSpecificApis": [
      {
        "action": "get_mode",
        "description": "返回当前微信公众号回复模式"
      },
      {
        "action": "get_cached_response_status",
        "description": "查看被动回复缓存状态，用于诊断"
      },
      {
        "action": "menu.get",
        "description": "返回 LangBot 中保存的自定义菜单和微信当前生效的菜单"
      },
      {
        "action": "menu.import_console",
        "description": "读取公众号当前菜单，包括在公众平台网页中编辑的菜单"
      },
      {
        "action": "menu.publish",
        "description": "发布已保存的自定义菜单，或通过 menu 参数发布原始微信菜单"
      },
      {
        "action": "menu.delete",
        "description": "删除通过接口发布的自定义菜单"
      }
    ],
    "proactive": {
      "level": "limited",
      "notes": [
        "客服消息：用户发消息后 48 小时内最多 5 条；点击菜单、关注或扫码后 1 分钟内最多 3 条。",
        "超出这个时间窗后，只有认证服务号能发送模板消息或用户订阅过的通知。"
      ],
      "source": "https://developers.weixin.qq.com/doc/service/api/customer/message/api_sendcustommessage.html",
      "checked": "2026-12-02"
    },
    "fields": [
      {
        "key": "__system.outbound_ips",
        "label": "IP 白名单",
        "type": "array[string]",
        "description": "请将这些 LangBot 服务器的出网 IP 添加到微信公众平台「基本配置」中的 IP 白名单",
        "default": [],
        "readonly": true
      },
      {
        "key": "clientId",
        "label": "应用 ID",
        "type": "string",
        "langbotKey": "AppID",
        "required": true
      },
      {
        "key": "secret",
        "label": "应用密钥",
        "type": "string",
        "langbotKey": "AppSecret",
        "required": true,
        "secret": true
      },
      {
        "key": "webhook_url",
        "label": "Webhook 回调地址",
        "type": "webhook-url",
        "description": "复制此地址并粘贴到微信公众号的 Webhook 配置中。"
      },
      {
        "key": "token",
        "label": "令牌",
        "type": "string",
        "required": true,
        "secret": true
      },
      {
        "key": "EncodingAESKey",
        "label": "消息加解密密钥",
        "type": "string",
        "required": true,
        "secret": true
      },
      {
        "key": "Mode",
        "label": "接入模式",
        "type": "select",
        "required": true,
        "description": "自动模式在生成完成后通过客服接口回复；无权限、超出回复窗口或额度不足时，改为下一条消息领取。passive 始终由下一条消息领取；drop 需要在 5 秒内完成回复。客服接口通常需企业主体认证，以微信实际权限为准。",
        "default": "drop",
        "options": [
          {
            "value": "auto",
            "label": "自动回复，受限时转为领取（auto）"
          },
          {
            "value": "drop",
            "label": "当前回调内回复（drop）"
          },
          {
            "value": "passive",
            "label": "下一条消息时返回回复（passive）"
          }
        ]
      },
      {
        "key": "LoadingMessage",
        "label": "加载消息",
        "type": "string",
        "default": "AI正在思考中，请发送任意内容获取回复。"
      },
      {
        "key": "api_base_url",
        "label": "API 基础 URL",
        "type": "string",
        "description": "可选，若通过反向代理访问微信公众号 API，可修改此项。",
        "default": "https://api.weixin.qq.com"
      }
    ]
  },
  "onebot-v11": {
    "label": "OneBot v11",
    "description": "OneBot v11 适配器，用于接入 QQ 兼容协议端，支持事件驱动编排",
    "icon": "onebot.png",
    "categories": [
      "popular",
      "protocol"
    ],
    "helpLinks": {
      "zh": "https://langbot.app/docs/zh/usage/platforms/qq/aiocqhttp/napcat",
      "en": "https://langbot.app/docs/en/usage/platforms/qq/aiocqhttp/napcat"
    },
    "aliases": [
      "aiocqhttp"
    ],
    "supportedEvents": [
      "message.received",
      "message.deleted",
      "group.member_joined",
      "group.member_left",
      "group.member_banned",
      "friend.request_received",
      "friend.added",
      "bot.invited_to_group",
      "bot.removed_from_group",
      "bot.muted",
      "bot.unmuted",
      "platform.specific"
    ],
    "supportedApis": {
      "required": [
        "send_message",
        "reply_message"
      ],
      "optional": [
        "delete_message",
        "forward_message",
        "get_message",
        "get_group_info",
        "get_group_list",
        "get_group_member_list",
        "get_group_member_info",
        "set_group_name",
        "get_user_info",
        "get_friend_list",
        "approve_friend_request",
        "approve_group_invite",
        "mute_member",
        "unmute_member",
        "kick_member",
        "leave_group",
        "call_platform_api"
      ]
    },
    "platformSpecificApis": [
      {
        "action": "get_login_info",
        "description": "获取当前机器人账号信息"
      },
      {
        "action": "get_status",
        "description": "获取协议端状态"
      },
      {
        "action": "get_version_info",
        "description": "获取协议端版本信息"
      },
      {
        "action": "get_group_honor_info",
        "description": "获取群荣誉信息"
      },
      {
        "action": "set_group_card",
        "description": "设置群名片"
      },
      {
        "action": "set_group_special_title",
        "description": "设置群专属头衔"
      },
      {
        "action": "set_group_admin",
        "description": "设置群管理员"
      },
      {
        "action": "set_group_whole_ban",
        "description": "设置全员禁言"
      },
      {
        "action": "send_group_forward_msg",
        "description": "发送合并转发消息"
      },
      {
        "action": "get_forward_msg",
        "description": "获取合并转发消息内容"
      },
      {
        "action": "get_record",
        "description": "获取语音文件"
      },
      {
        "action": "get_image",
        "description": "获取图片文件"
      },
      {
        "action": "can_send_image",
        "description": "检查是否可以发送图片"
      },
      {
        "action": "can_send_record",
        "description": "检查是否可以发送语音"
      }
    ],
    "proactive": {
      "level": "yes",
      "notes": [
        "非官方客户端：没有公开限额，但频繁主动发消息可能导致 QQ 账号被风控。"
      ],
      "checked": "2026-12-02"
    },
    "fields": [
      {
        "key": "connection_mode",
        "label": "连接模式",
        "type": "select",
        "required": true,
        "description": "反向 WS 由协议端连接 LangBot 主服务端口，无需额外监听端口；正向 WS 由 LangBot 连接可访问的协议端。不支持 HTTP。",
        "default": "reverse_ws",
        "options": [
          {
            "value": "reverse_ws",
            "label": "反向 WS — 协议端连接 LangBot"
          },
          {
            "value": "forward_ws",
            "label": "正向 WS — LangBot 连接协议端"
          }
        ]
      },
      {
        "key": "__system.onebot_ws_url",
        "label": "协议端连接地址",
        "type": "string",
        "description": "保存机器人后，将此地址填入协议端的 WebSocket 客户端（Universal）配置。旧 host/port 配置不再生效，请同步修改协议端地址。",
        "showIf": {
          "field": "connection_mode",
          "operator": "eq",
          "value": "reverse_ws"
        },
        "readonly": true
      },
      {
        "key": "ws_url",
        "label": "协议端 WebSocket 地址",
        "type": "string",
        "required": true,
        "description": "LangBot 将主动连接此 ws:// 或 wss:// 地址，使用协议端同时提供事件和 API 的 Universal 端点。请确保 LangBot 能访问它。",
        "showIf": {
          "field": "connection_mode",
          "operator": "eq",
          "value": "forward_ws"
        }
      },
      {
        "key": "access-token",
        "label": "访问令牌",
        "type": "string",
        "required": true,
        "description": "两种模式均必填。在 LangBot 与协议端设置相同的保密令牌，连接时使用 Authorization Bearer 验证。",
        "secret": true
      },
      {
        "key": "self_id",
        "label": "预期机器人账号（可选）",
        "type": "string",
        "description": "拒绝其他账号的连接或事件。"
      }
    ]
  },
  "openclaw-weixin": {
    "label": "个人微信机器人",
    "description": "微信官方个人助手，扫码即可登录使用",
    "icon": "wechat.png",
    "categories": [
      "popular",
      "china"
    ],
    "helpLinks": {
      "zh": "https://langbot.app/docs/zh/usage/platforms/wechat/weixin",
      "en": "https://langbot.app/docs/en/usage/platforms/readme"
    },
    "aliases": [],
    "proactive": {
      "level": "yes",
      "notes": [
        "非官方协议：主动发消息可能导致微信账号受限。"
      ],
      "checked": "2026-12-02"
    },
    "nativeCovered": true,
    "fields": [
      {
        "key": "base_url",
        "label": "API 基础地址",
        "type": "string",
        "required": true,
        "description": "OpenClaw 微信后端 API 的基础地址",
        "default": "https://ilinkai.weixin.qq.com"
      },
      {
        "key": "qr-login",
        "label": "扫码登录",
        "type": "qr-code-login",
        "description": "使用微信扫码授权，自动填写令牌",
        "loginPlatform": "weixin"
      },
      {
        "key": "token",
        "label": "令牌",
        "type": "string",
        "description": "扫码登录授权后获取的 Bearer 令牌。请留空并保存，将在启动时输出二维码到日志，扫码后即可自动登录。",
        "secret": true
      },
      {
        "key": "account_id",
        "label": "账号标识",
        "type": "string",
        "description": "此微信账号的标识（用于显示）",
        "default": "openclaw-weixin"
      },
      {
        "key": "poll_timeout",
        "label": "轮询超时（秒）",
        "type": "integer",
        "description": "getUpdates 长轮询超时时间，服务端最多持有请求的时长",
        "default": 35
      },
      {
        "key": "voice_delivery",
        "label": "语音发送方式",
        "type": "select",
        "description": "选择以可播放音频文件卡片发送（推荐，微信官方个人助手常静默丢弃机器人的原生语音条），或尝试原生 SILK 语音条。",
        "default": "file",
        "options": [
          {
            "value": "file",
            "label": "可播放音频文件（推荐，稳定投递）"
          },
          {
            "value": "voice",
            "label": "原生语音条（实验性，可能被微信平台静默拦截）"
          }
        ]
      }
    ]
  },
  "qqofficial-legacy": {
    "label": "QQ 官方 API",
    "description": "QQ 官方 API，支持 Webhook 和 WebSocket 两种连接模式",
    "icon": "qqofficial.svg",
    "categories": [
      "china"
    ],
    "helpLinks": {
      "zh": "https://langbot.app/docs/zh/usage/platforms/qq/official_webhook",
      "en": "https://langbot.app/docs/en/usage/platforms/qq/official_webhook"
    },
    "aliases": [],
    "langbotName": "qqofficial",
    "proactive": {
      "level": "limited",
      "notes": [
        "收到消息后 60 分钟内可以回复（私聊最多 4 条，群聊 5 条）。",
        "私聊：之后只能在用户最后一次发言后 30 天内按时间段各发 1 条召回消息；用户可以关闭主动消息。",
        "群聊：每个群每分钟最多 20 条、每天 1000 条。腾讯一直在收紧主动消息，请用自己的机器人实测。"
      ],
      "source": "https://bot.q.qq.com/wiki/develop/api-v2/server-inter/message/overview.html",
      "checked": "2026-12-02"
    },
    "legacy": true,
    "fields": [
      {
        "key": "__system.outbound_ips",
        "label": "IP 白名单",
        "type": "array[string]",
        "description": "请将这些 LangBot 服务器的出网 IP 添加到 QQ 开放平台开发设置中的 IP 白名单",
        "default": [],
        "readonly": true
      },
      {
        "key": "one-click-bind",
        "label": "一键扫码绑定",
        "type": "qr-code-login",
        "description": "使用手机 QQ 扫码绑定，自动填写 AppID 和密钥（当前未使用 Token，可留空）",
        "loginPlatform": "qqofficial"
      },
      {
        "key": "clientId",
        "label": "应用ID",
        "type": "string",
        "langbotKey": "appid",
        "required": true
      },
      {
        "key": "secret",
        "label": "密钥",
        "type": "string",
        "required": true,
        "secret": true
      },
      {
        "key": "token",
        "label": "令牌",
        "type": "string",
        "description": "可选。扫码绑定无法获取该字段，当前适配器实现也未使用该字段，留空即可。",
        "secret": true
      },
      {
        "key": "enable-webhook",
        "label": "启用Webhook模式",
        "type": "boolean",
        "required": true,
        "description": "如果启用，机器人将使用 Webhook 模式接收消息。否则，将使用 WebSocket 模式",
        "default": false
      },
      {
        "key": "enable-stream-reply",
        "label": "启用流式回复模式",
        "type": "boolean",
        "required": true,
        "description": "用于流水线和插件主动发起的流式回复。如果启用，机器人将使用流式方式回复消息（仅私聊）",
        "default": false
      },
      {
        "key": "enable-markdown-rendering",
        "label": "启用 Markdown 渲染",
        "type": "boolean",
        "required": true,
        "description": "将非流式 C2C 私聊和 QQ 群聊文本回复渲染为 Markdown。频道消息始终以纯文本发送，不受此设置影响。",
        "default": false
      },
      {
        "key": "webhook_url",
        "label": "Webhook 回调地址",
        "type": "webhook-url",
        "description": "复制此地址并粘贴到 QQ 官方 API 的 Webhook 配置中",
        "showIf": {
          "field": "enable-webhook",
          "operator": "eq",
          "value": true
        }
      }
    ]
  },
  "qqofficial-omni": {
    "label": "QQ 官方 API",
    "description": "QQ 官方 API 适配器，支持事件驱动编排、Webhook 和 WebSocket 两种连接模式。",
    "icon": "qqofficial.svg",
    "categories": [
      "china"
    ],
    "helpLinks": {
      "zh": "https://langbot.app/docs/zh/usage/platforms/qq/official_webhook",
      "en": "https://langbot.app/docs/en/usage/platforms/qq/official_webhook"
    },
    "aliases": [
      "qqofficial"
    ],
    "supportedEvents": [
      "message.received",
      "message.reaction",
      "group.member_joined",
      "group.member_left",
      "bot.invited_to_group",
      "bot.removed_from_group",
      "platform.specific",
      "interaction.callback"
    ],
    "supportedApis": {
      "required": [
        "send_message",
        "reply_message"
      ],
      "optional": [
        "get_message",
        "get_user_info",
        "get_friend_list",
        "get_group_info",
        "get_group_member_list",
        "get_group_member_info",
        "call_platform_api",
        "send_interaction",
        "update_interaction",
        "get_interaction_capabilities"
      ]
    },
    "platformSpecificApis": [
      {
        "action": "check_access_token",
        "description": "检查当前缓存的 QQ 官方 access token 是否可用"
      },
      {
        "action": "refresh_access_token",
        "description": "强制刷新 QQ 官方 access token"
      },
      {
        "action": "get_gateway_url",
        "description": "获取 QQ 官方 WebSocket 网关地址"
      },
      {
        "action": "get_mode",
        "description": "返回适配器接收模式和流式回复模式"
      }
    ],
    "proactive": {
      "level": "limited",
      "notes": [
        "收到消息后 60 分钟内可以回复（私聊最多 4 条，群聊 5 条）。",
        "私聊：之后只能在用户最后一次发言后 30 天内按时间段各发 1 条召回消息；用户可以关闭主动消息。",
        "群聊：每个群每分钟最多 20 条、每天 1000 条。腾讯一直在收紧主动消息，请用自己的机器人实测。"
      ],
      "source": "https://bot.q.qq.com/wiki/develop/api-v2/server-inter/message/overview.html",
      "checked": "2026-12-02"
    },
    "fields": [
      {
        "key": "__system.outbound_ips",
        "label": "IP 白名单",
        "type": "array[string]",
        "description": "请将这些 LangBot 服务器的出网 IP 添加到 QQ 开放平台开发设置中的 IP 白名单",
        "default": [],
        "readonly": true
      },
      {
        "key": "one-click-bind",
        "label": "一键扫码绑定",
        "type": "qr-code-login",
        "description": "使用手机 QQ 扫码绑定，自动填写 AppID 和密钥（当前未使用 Token，可留空）",
        "loginPlatform": "qqofficial"
      },
      {
        "key": "enable-markdown-rendering",
        "label": "启用 Markdown 渲染",
        "type": "boolean",
        "required": true,
        "description": "将非流式 C2C 私聊和 QQ 群聊文本回复渲染为 Markdown。群聊 At 组件需使用 Markdown；纯文本群聊回复会省略 At，避免显示原始标签。请确认机器人有 Markdown 权限后开启。频道消息始终以纯文本发送，不受此设置影响。",
        "default": false
      },
      {
        "key": "clientId",
        "label": "应用 ID",
        "type": "string",
        "langbotKey": "appid",
        "required": true
      },
      {
        "key": "secret",
        "label": "密钥",
        "type": "string",
        "required": true,
        "secret": true
      },
      {
        "key": "token",
        "label": "令牌",
        "type": "string",
        "secret": true
      },
      {
        "key": "enable-webhook",
        "label": "启用 Webhook 模式",
        "type": "boolean",
        "required": true,
        "description": "启用后，机器人通过 LangBot 统一 Webhook 接收消息；否则使用 QQ WebSocket 网关。",
        "default": false
      },
      {
        "key": "enable-stream-reply",
        "label": "启用流式回复模式",
        "type": "boolean",
        "required": true,
        "description": "用于聊天和插件主动发起的流式回复。启用后，适配器会对 C2C 私聊使用 QQ 官方流式回复。",
        "default": false
      },
      {
        "key": "webhook_url",
        "label": "Webhook 回调地址",
        "type": "webhook-url",
        "description": "复制此地址并粘贴到 QQ 官方 API 的 Webhook 配置中。",
        "showIf": {
          "field": "enable-webhook",
          "operator": "eq",
          "value": true
        }
      }
    ]
  },
  "satori": {
    "label": "Satori",
    "description": "Satori 协议适配器，支持多种平台的接入，请查看文档了解使用方式",
    "icon": "satori.png",
    "categories": [
      "protocol"
    ],
    "helpLinks": {
      "zh": "https://langbot.app/docs/zh/usage/platforms/readme",
      "en": "https://langbot.app/docs/en/usage/platforms/readme"
    },
    "aliases": [],
    "proactive": {
      "level": "yes",
      "notes": [
        "遵循 Satori 服务后端所连平台的规则。"
      ],
      "source": "https://satori.js.org/en-US/advanced/passive.html",
      "checked": "2026-12-02"
    },
    "communityMaintained": true,
    "fields": [
      {
        "key": "platform",
        "label": "平台名称",
        "type": "string",
        "required": true,
        "description": "平台名称（如 llonebot, discord, telegram）",
        "default": "llonebot"
      },
      {
        "key": "host",
        "label": "主机地址",
        "type": "string",
        "required": true,
        "description": "LLOneBot Satori服务器的主机地址（如 127.0.0.1, localhost, 192.168.1.100）",
        "default": "127.0.0.1"
      },
      {
        "key": "port",
        "label": "监听端口",
        "type": "integer",
        "required": true,
        "default": 5600
      },
      {
        "key": "satori_api_base_url",
        "label": "Satori API 终结点",
        "type": "string",
        "required": true,
        "default": "http://localhost:5600/v1"
      },
      {
        "key": "satori_endpoint",
        "label": "Satori WebSocket 终结点",
        "type": "string",
        "required": true,
        "default": "ws://localhost:5600/v1/events"
      },
      {
        "key": "token",
        "label": "令牌",
        "type": "string",
        "required": true,
        "secret": true
      }
    ]
  },
  "slack-legacy": {
    "label": "Slack",
    "description": "Slack 适配器，支持 Webhook 和无需公网地址的长连接，请查看文档了解使用方式",
    "icon": "slack.png",
    "categories": [
      "popular",
      "global"
    ],
    "helpLinks": {
      "zh": "https://langbot.app/docs/zh/usage/platforms/slack",
      "en": "https://langbot.app/docs/en/usage/platforms/slack"
    },
    "aliases": [],
    "langbotName": "slack",
    "proactive": {
      "level": "yes",
      "notes": [
        "机器人需要在频道中；每个频道约每秒 1 条。"
      ],
      "source": "https://docs.slack.dev/reference/methods/chat.postMessage",
      "checked": "2026-12-02"
    },
    "legacy": true,
    "fields": [
      {
        "key": "quick_setup",
        "label": "Slack 快速配置",
        "type": "qr-code-login",
        "description": "填入配置令牌，自动创建应用并配置权限，授权后填入凭据。",
        "loginPlatform": "slack"
      },
      {
        "key": "socket_mode",
        "label": "长连接模式",
        "type": "boolean",
        "default": false
      },
      {
        "key": "app_token",
        "label": "App-Level Token",
        "type": "string",
        "description": "在 Basic Information 中生成带 connections:write 权限的 xapp- 令牌。",
        "showIf": {
          "field": "socket_mode",
          "operator": "eq",
          "value": true
        },
        "secret": true
      },
      {
        "key": "webhook_url",
        "label": "Webhook 回调地址",
        "type": "webhook-url",
        "description": "复制此地址并粘贴到 Slack 应用的事件订阅配置中",
        "showIf": {
          "field": "socket_mode",
          "operator": "eq",
          "value": false
        }
      },
      {
        "key": "bot_token",
        "label": "机器人令牌",
        "type": "string",
        "required": true,
        "secret": true
      },
      {
        "key": "signing_secret",
        "label": "密钥",
        "type": "string",
        "showIf": {
          "field": "socket_mode",
          "operator": "eq",
          "value": false
        },
        "secret": true
      }
    ]
  },
  "slack-omni": {
    "label": "Slack",
    "description": "Slack 适配器，支持事件驱动编排，可使用 Webhook 或无需公网地址的长连接。",
    "icon": "slack.png",
    "categories": [
      "popular",
      "global"
    ],
    "helpLinks": {
      "zh": "https://langbot.app/docs/zh/usage/platforms/slack",
      "en": "https://langbot.app/docs/en/usage/platforms/slack"
    },
    "aliases": [
      "slack"
    ],
    "supportedEvents": [
      "message.received",
      "message.edited",
      "message.deleted",
      "message.reaction",
      "group.member_joined",
      "group.member_left",
      "group.info_updated",
      "bot.invited_to_group",
      "bot.removed_from_group",
      "platform.specific"
    ],
    "supportedApis": {
      "required": [
        "send_message",
        "reply_message"
      ],
      "optional": [
        "get_message",
        "get_user_info",
        "get_friend_list",
        "get_group_info",
        "get_group_list",
        "get_group_member_list",
        "get_group_member_info",
        "call_platform_api"
      ]
    },
    "platformSpecificApis": [
      {
        "action": "get_mode",
        "description": "返回适配器 Webhook 模式"
      },
      {
        "action": "auth_test",
        "description": "使用配置的机器人令牌调用 Slack auth.test"
      }
    ],
    "proactive": {
      "level": "yes",
      "notes": [
        "机器人需要在频道中；每个频道约每秒 1 条。"
      ],
      "source": "https://docs.slack.dev/reference/methods/chat.postMessage",
      "checked": "2026-12-02"
    },
    "fields": [
      {
        "key": "quick_setup",
        "label": "Slack 快速配置",
        "type": "qr-code-login",
        "description": "填入配置令牌，自动创建应用并配置权限，授权后填入凭据。",
        "loginPlatform": "slack"
      },
      {
        "key": "socket_mode",
        "label": "长连接模式",
        "type": "boolean",
        "default": false
      },
      {
        "key": "app_token",
        "label": "App-Level Token",
        "type": "string",
        "description": "在 Basic Information 中生成带 connections:write 权限的 xapp- 令牌。",
        "showIf": {
          "field": "socket_mode",
          "operator": "eq",
          "value": true
        },
        "secret": true
      },
      {
        "key": "webhook_url",
        "label": "Webhook 回调地址",
        "type": "webhook-url",
        "description": "复制此地址并粘贴到 Slack 应用的事件订阅配置中。",
        "showIf": {
          "field": "socket_mode",
          "operator": "eq",
          "value": false
        }
      },
      {
        "key": "bot_token",
        "label": "机器人令牌",
        "type": "string",
        "required": true,
        "secret": true
      },
      {
        "key": "signing_secret",
        "label": "签名密钥",
        "type": "string",
        "showIf": {
          "field": "socket_mode",
          "operator": "eq",
          "value": false
        },
        "secret": true
      }
    ]
  },
  "telegram-legacy": {
    "label": "电报",
    "description": "Telegram 适配器，请查看文档了解使用方式",
    "icon": "telegram.svg",
    "categories": [
      "popular",
      "global"
    ],
    "helpLinks": {
      "zh": "https://langbot.app/docs/zh/usage/platforms/telegram",
      "en": "https://langbot.app/docs/en/usage/platforms/telegram"
    },
    "aliases": [],
    "langbotName": "telegram",
    "proactive": {
      "level": "limited",
      "notes": [
        "用户需要先启动机器人或把它拉进群，机器人才能发消息。",
        "每个会话约每秒 1 条，每个群每分钟 20 条，总计每秒约 30 条。"
      ],
      "source": "https://core.telegram.org/bots/faq",
      "checked": "2026-12-02"
    },
    "legacy": true,
    "fields": [
      {
        "key": "token",
        "label": "令牌",
        "type": "string",
        "required": true,
        "default": "token_from_botfather",
        "secret": true
      },
      {
        "key": "markdown_card",
        "label": "是否使用 Markdown 卡片",
        "type": "boolean",
        "default": true
      },
      {
        "key": "enable-stream-reply",
        "label": "启用电报流式回复模式",
        "type": "boolean",
        "required": true,
        "description": "用于流水线和插件主动发起的流式回复。如果启用，将使用电报流式方式来回复内容",
        "default": false
      }
    ]
  },
  "telegram-omni": {
    "label": "电报",
    "description": "电报 Bot 适配器，支持事件驱动编排",
    "icon": "telegram.svg",
    "categories": [
      "popular",
      "global"
    ],
    "helpLinks": {
      "zh": "https://langbot.app/docs/zh/usage/platforms/telegram",
      "en": "https://langbot.app/docs/en/usage/platforms/telegram"
    },
    "aliases": [
      "telegram"
    ],
    "supportedEvents": [
      "message.received",
      "message.edited",
      "message.reaction",
      "group.member_joined",
      "group.member_left",
      "group.member_banned",
      "bot.invited_to_group",
      "bot.removed_from_group",
      "bot.muted",
      "bot.unmuted",
      "platform.specific",
      "interaction.callback"
    ],
    "supportedApis": {
      "required": [
        "send_message",
        "reply_message"
      ],
      "optional": [
        "edit_message",
        "delete_message",
        "forward_message",
        "get_group_info",
        "get_group_member_list",
        "get_group_member_info",
        "get_user_info",
        "get_file_url",
        "mute_member",
        "unmute_member",
        "kick_member",
        "leave_group",
        "call_platform_api",
        "send_interaction",
        "update_interaction",
        "get_interaction_capabilities"
      ]
    },
    "platformSpecificApis": [
      {
        "action": "pin_message",
        "description": "置顶消息"
      },
      {
        "action": "unpin_message",
        "description": "取消置顶"
      },
      {
        "action": "unpin_all_messages",
        "description": "取消所有置顶"
      },
      {
        "action": "get_chat_administrators",
        "description": "获取群管理员列表"
      },
      {
        "action": "set_chat_title",
        "description": "修改群名称"
      },
      {
        "action": "set_chat_description",
        "description": "修改群描述"
      },
      {
        "action": "get_chat_member_count",
        "description": "获取群成员数量"
      },
      {
        "action": "send_chat_action",
        "description": "发送聊天动作"
      },
      {
        "action": "create_chat_invite_link",
        "description": "创建邀请链接"
      },
      {
        "action": "answer_callback_query",
        "description": "应答回调查询"
      }
    ],
    "proactive": {
      "level": "limited",
      "notes": [
        "用户需要先启动机器人或把它拉进群，机器人才能发消息。",
        "每个会话约每秒 1 条，每个群每分钟 20 条，总计每秒约 30 条。"
      ],
      "source": "https://core.telegram.org/bots/faq",
      "checked": "2026-12-02"
    },
    "fields": [
      {
        "key": "token",
        "label": "令牌",
        "type": "string",
        "required": true,
        "secret": true
      },
      {
        "key": "markdown_card",
        "label": "是否使用 Markdown 卡片",
        "type": "boolean",
        "default": true
      },
      {
        "key": "enable-stream-reply",
        "label": "启用电报流式回复模式",
        "type": "boolean",
        "required": true,
        "description": "用于聊天和插件主动发起的流式回复。如果启用，将使用电报流式方式来回复内容",
        "default": false
      }
    ]
  },
  "web_page_bot": {
    "label": "页面机器人",
    "description": "通过一行脚本标签将聊天组件嵌入到任何网站",
    "icon": "webpage.webp",
    "categories": [
      "popular"
    ],
    "aliases": [],
    "proactive": {
      "level": "limited",
      "notes": [
        "只能送达当时开着聊天页面的访客。"
      ],
      "checked": "2026-12-02"
    },
    "fields": [
      {
        "key": "title",
        "label": "组件标题",
        "type": "string",
        "description": "显示在聊天组件顶部的标题",
        "default": "LangBot"
      },
      {
        "key": "bubble_icon",
        "label": "气泡图标",
        "type": "select",
        "description": "浮动聊天气泡上显示的图标",
        "default": "logo",
        "options": [
          {
            "value": "logo",
            "label": "LangBot 图标"
          },
          {
            "value": "chat",
            "label": "聊天气泡"
          },
          {
            "value": "robot",
            "label": "机器人"
          },
          {
            "value": "headset",
            "label": "客服耳机"
          },
          {
            "value": "sparkle",
            "label": "星光"
          },
          {
            "value": "message",
            "label": "消息"
          }
        ]
      },
      {
        "key": "language",
        "label": "组件语言",
        "type": "select",
        "description": "聊天组件的显示语言",
        "default": "en_US",
        "options": [
          {
            "value": "en_US",
            "label": "English"
          },
          {
            "value": "zh_Hans",
            "label": "简体中文"
          },
          {
            "value": "zh_Hant",
            "label": "繁體中文"
          },
          {
            "value": "ja_JP",
            "label": "日本語"
          },
          {
            "value": "es_ES",
            "label": "Español"
          },
          {
            "value": "ru_RU",
            "label": "Русский"
          },
          {
            "value": "th_TH",
            "label": "ไทย"
          },
          {
            "value": "vi_VN",
            "label": "Tiếng Việt"
          },
          {
            "value": "pt_BR",
            "label": "Português (Brasil)"
          }
        ]
      },
      {
        "key": "embed_code",
        "label": "嵌入代码",
        "type": "embed-code",
        "description": "复制此代码并粘贴到你的网站 HTML 中。保存后将自动生成。"
      },
      {
        "key": "turnstile_site_key",
        "label": "Turnstile 站点密钥",
        "type": "string",
        "description": "Cloudflare Turnstile 站点密钥，用于防止机器人滥用。在 Cloudflare 控制台（Turnstile > 添加站点）中获取。留空则不启用。",
        "secret": true
      },
      {
        "key": "turnstile_secret_key",
        "label": "Turnstile 服务端密钥",
        "type": "string",
        "description": "Cloudflare Turnstile 服务端密钥，用于服务端验证令牌。与站点密钥一起在 Cloudflare 控制台中获取。设置了站点密钥时必填。",
        "secret": true
      }
    ]
  },
  "wechatpad": {
    "label": "WeChatPad（个人微信ipad）",
    "description": "WeChatPad 适配器，基于WeChatPad的个人微信解决方案，请查看文档了解使用方式",
    "icon": "wechatpad.png",
    "categories": [
      "china"
    ],
    "helpLinks": {
      "zh": "https://langbot.app/docs/zh/usage/platforms/wechat/wechatpad",
      "en": "https://langbot.app/docs/en/usage/platforms/readme"
    },
    "aliases": [],
    "proactive": {
      "level": "yes",
      "notes": [
        "非官方协议：主动发消息可能导致微信账号受限。"
      ],
      "checked": "2026-12-02"
    },
    "fields": [
      {
        "key": "wechatpad_url",
        "label": "WeChatPad URL",
        "type": "string",
        "required": true
      },
      {
        "key": "wechatpad_ws",
        "label": "WeChatPad_Ws",
        "type": "string",
        "required": true
      },
      {
        "key": "admin_key",
        "label": "管理員密鑰",
        "type": "string",
        "required": true,
        "secret": true
      },
      {
        "key": "token",
        "label": "令牌",
        "type": "string",
        "required": true,
        "secret": true
      },
      {
        "key": "wxid",
        "label": "wxid",
        "type": "string",
        "required": true
      }
    ]
  },
  "wecom-omni": {
    "label": "企业微信",
    "description": "通过企业自建应用，为内部员工提供服务",
    "icon": "wecom.png",
    "categories": [
      "popular",
      "china"
    ],
    "helpLinks": {
      "zh": "https://langbot.app/docs/zh/usage/platforms/wecom/wecom",
      "en": "https://langbot.app/docs/en/usage/platforms/wecom/wecom"
    },
    "aliases": [],
    "supportedEvents": [
      "message.received",
      "platform.specific"
    ],
    "supportedApis": {
      "required": [
        "send_message",
        "reply_message"
      ],
      "optional": [
        "get_message",
        "get_user_info",
        "get_friend_list",
        "call_platform_api"
      ]
    },
    "platformSpecificApis": [
      {
        "action": "check_access_token",
        "description": "检查当前企业微信 access token 是否可用"
      },
      {
        "action": "refresh_access_token",
        "description": "刷新企业微信 access token"
      },
      {
        "action": "get_user_info",
        "description": "按用户 ID 获取企业微信用户信息"
      },
      {
        "action": "send_to_all",
        "description": "使用配置的通讯录密钥向可见成员群发应用文本消息"
      }
    ],
    "proactive": {
      "level": "yes",
      "notes": [
        "应用可见范围内的成员：同一成员每分钟最多 30 条、每小时 1000 条，超出的消息会被丢弃。",
        "每个应用每天：账号席位数 × 200 人次。"
      ],
      "source": "https://developer.work.weixin.qq.com/document/path/90236",
      "checked": "2026-12-02"
    },
    "fields": [
      {
        "key": "__system.outbound_ips",
        "label": "企业可信 IP",
        "type": "array[string]",
        "description": "请将这些 LangBot 服务器的出网 IP 添加到企业微信管理后台应用详情页的「企业可信 IP」中",
        "default": [],
        "readonly": true
      },
      {
        "key": "webhook_url",
        "label": "Webhook 回调地址",
        "type": "webhook-url",
        "description": "复制此地址并粘贴到企业微信应用的 Webhook 配置中"
      },
      {
        "key": "corpid",
        "label": "企业ID",
        "type": "string",
        "required": true
      },
      {
        "key": "secret",
        "label": "密钥 (Secret)",
        "type": "string",
        "required": true,
        "secret": true
      },
      {
        "key": "token",
        "label": "令牌 (Token)",
        "type": "string",
        "required": true,
        "secret": true
      },
      {
        "key": "EncodingAESKey",
        "label": "消息加解密密钥 (EncodingAESKey)",
        "type": "string",
        "required": true,
        "secret": true
      },
      {
        "key": "contacts_secret",
        "label": "通讯录密钥",
        "type": "string",
        "secret": true
      },
      {
        "key": "api_base_url",
        "label": "API 基础 URL",
        "type": "string",
        "description": "可选，若部署在内网环境并通过反向代理访问企业微信 API，可根据文档填写此项",
        "default": "https://qyapi.weixin.qq.com/cgi-bin"
      }
    ]
  },
  "wecombot-omni": {
    "label": "企业微信智能机器人",
    "description": "在企业微信单聊和群聊中提供智能问答与协作",
    "icon": "wecombot.png",
    "categories": [
      "china"
    ],
    "helpLinks": {
      "zh": "https://langbot.app/docs/zh/usage/platforms/wecom/wecombot",
      "en": "https://langbot.app/docs/en/usage/platforms/wecom/wecombot"
    },
    "aliases": [],
    "supportedEvents": [
      "message.received",
      "feedback.received",
      "wecombot.enter_chat",
      "wecombot.template_card_event",
      "platform.specific",
      "interaction.callback"
    ],
    "supportedApis": {
      "required": [
        "send_message",
        "reply_message"
      ],
      "optional": [
        "get_message",
        "get_user_info",
        "get_friend_list",
        "get_group_info",
        "get_group_member_info",
        "get_group_member_list",
        "call_platform_api",
        "send_interaction",
        "update_interaction",
        "get_interaction_capabilities"
      ]
    },
    "platformSpecificApis": [
      {
        "action": "is_websocket_mode",
        "description": "返回当前适配器是否使用 WebSocket 长连接模式"
      },
      {
        "action": "get_stream_session_status",
        "description": "按接收消息 ID 查看流式会话状态"
      },
      {
        "action": "send_markdown",
        "description": "在 WebSocket 模式下主动发送 Markdown 文本"
      }
    ],
    "proactive": {
      "level": "limited",
      "notes": [
        "仅长连接模式可用，且只能发到用户已经给机器人发过消息的会话。",
        "每个会话每分钟最多 30 条、每小时 1000 条，与回复共用。"
      ],
      "source": "https://developer.work.weixin.qq.com/document/path/101463",
      "checked": "2026-12-02"
    },
    "nativeCovered": true,
    "fields": [
      {
        "key": "one-click-create",
        "label": "一键创建机器人",
        "type": "qr-code-login",
        "description": "使用企业微信扫码自动创建机器人并填写 BotId 和 Secret。",
        "loginPlatform": "wecombot"
      },
      {
        "key": "__system.outbound_ips",
        "label": "企业可信 IP",
        "type": "array[string]",
        "description": "请将这些 LangBot 服务器的出网 IP 添加到企业微信管理后台智能机器人配置的「企业可信 IP」中",
        "default": [],
        "readonly": true
      },
      {
        "key": "clientId",
        "label": "机器人ID (BotId)",
        "type": "string",
        "langbotKey": "BotId",
        "required": true
      },
      {
        "key": "robot_name",
        "label": "机器人名称",
        "type": "string",
        "description": "可选。仅用于清理群消息中的 @名称 文本，机器人提及通过 BotId 识别。"
      },
      {
        "key": "enable-webhook",
        "label": "启用 Webhook 模式",
        "type": "boolean",
        "required": true,
        "description": "如果启用，机器人将使用 Webhook 模式；否则使用 WebSocket 长连接模式，不需要配置 webhook URL。",
        "default": false
      },
      {
        "key": "webhook_url",
        "label": "Webhook 回调地址",
        "type": "webhook-url",
        "description": "仅在启用 Webhook 模式时复制此地址到企业微信智能机器人回调配置中。",
        "showIf": {
          "field": "enable-webhook",
          "operator": "eq",
          "value": true
        }
      },
      {
        "key": "secret",
        "label": "机器人密钥 (Secret)",
        "type": "string",
        "langbotKey": "Secret",
        "description": "使用 WebSocket 长连接模式时必填。",
        "showIf": {
          "field": "enable-webhook",
          "operator": "neq",
          "value": true
        },
        "secret": true
      },
      {
        "key": "Corpid",
        "label": "企业ID",
        "type": "string",
        "description": "使用 Webhook 模式时必填。",
        "showIf": {
          "field": "enable-webhook",
          "operator": "eq",
          "value": true
        }
      },
      {
        "key": "Token",
        "label": "令牌 (Token)",
        "type": "string",
        "description": "使用 Webhook 模式时必填。",
        "showIf": {
          "field": "enable-webhook",
          "operator": "eq",
          "value": true
        },
        "secret": true
      },
      {
        "key": "EncodingAESKey",
        "label": "消息加解密密钥 (EncodingAESKey)",
        "type": "string",
        "description": "Webhook 模式必填。长连接模式使用消息自带的解密密钥。",
        "showIf": {
          "field": "enable-webhook",
          "operator": "eq",
          "value": true
        },
        "secret": true
      },
      {
        "key": "enable-stream-reply",
        "label": "启用流式回复",
        "type": "boolean",
        "description": "用于聊天和插件主动发起的流式回复。如果启用，机器人将使用企业微信智能机器人流式回复。",
        "default": true
      },
      {
        "key": "voice_delivery",
        "label": "语音发送模式",
        "type": "select",
        "description": "选择语音回复的发送方式。'voice' 为企微原生语音条（默认自动转码为 SILK），'file' 为音频文件卡片。",
        "default": "voice",
        "options": [
          {
            "value": "voice",
            "label": "原生语音条（推荐）"
          },
          {
            "value": "file",
            "label": "音频文件"
          }
        ]
      }
    ]
  },
  "wecomcs-legacy": {
    "label": "企业微信客服",
    "description": "企业微信对外客服机器人，需要公网地址以接收消息推送，请查看文档了解使用方式",
    "icon": "wecom.png",
    "categories": [
      "china"
    ],
    "helpLinks": {
      "zh": "https://langbot.app/docs/zh/usage/platforms/wecom/wecomcs",
      "en": "https://langbot.app/docs/en/usage/platforms/wecom/wecomcs"
    },
    "aliases": [],
    "langbotName": "wecomcs",
    "proactive": {
      "level": "limited",
      "notes": [
        "只能在客户最后一次发消息后 48 小时内发送，最多 5 条。"
      ],
      "source": "https://developer.work.weixin.qq.com/document/path/94677",
      "checked": "2026-12-02"
    },
    "legacy": true,
    "fields": [
      {
        "key": "webhook_url",
        "label": "Webhook 回调地址",
        "type": "webhook-url",
        "description": "复制此地址并粘贴到企业微信客服的 Webhook 配置中"
      },
      {
        "key": "__system.outbound_ips",
        "label": "企业可信 IP",
        "type": "array[string]",
        "description": "请将这些 LangBot 服务器的出网 IP 添加到企业微信管理后台微信客服的「企业可信 IP」中",
        "default": [],
        "readonly": true
      },
      {
        "key": "corpid",
        "label": "企业ID",
        "type": "string",
        "required": true
      },
      {
        "key": "secret",
        "label": "密钥",
        "type": "string",
        "required": true,
        "secret": true
      },
      {
        "key": "token",
        "label": "令牌",
        "type": "string",
        "required": true,
        "secret": true
      },
      {
        "key": "EncodingAESKey",
        "label": "消息加解密密钥",
        "type": "string",
        "required": true,
        "secret": true
      },
      {
        "key": "api_base_url",
        "label": "API 基础 URL",
        "type": "string",
        "description": "可选，若您部署在内网环境并通过反向代理访问企业微信 API，可根据文档修改此项",
        "default": "https://qyapi.weixin.qq.com/cgi-bin"
      }
    ]
  },
  "wecomcs-omni": {
    "label": "企业微信客服",
    "description": "通过微信客服，为微信用户提供咨询与售后服务",
    "icon": "wecom.png",
    "categories": [
      "china"
    ],
    "helpLinks": {
      "zh": "https://langbot.app/docs/zh/usage/platforms/wecom/wecomcs",
      "en": "https://langbot.app/docs/en/usage/platforms/wecom/wecomcs"
    },
    "aliases": [
      "wecomcs"
    ],
    "supportedEvents": [
      "message.received",
      "message.deleted",
      "wecomcs.enter_session",
      "wecomcs.msg_send_fail",
      "wecomcs.servicer_status_change",
      "wecomcs.session_status_change",
      "wecomcs.reject_customer_msg_switch_change",
      "platform.specific"
    ],
    "supportedApis": {
      "required": [
        "send_message",
        "reply_message"
      ],
      "optional": [
        "get_message",
        "get_user_info",
        "get_friend_list",
        "call_platform_api"
      ]
    },
    "platformSpecificApis": [
      {
        "action": "check_access_token",
        "description": "检查当前企业微信客服 access token 是否可用"
      },
      {
        "action": "refresh_access_token",
        "description": "刷新企业微信客服 access token"
      },
      {
        "action": "get_customer_info",
        "description": "按 external_userid 获取企业微信客服客户信息"
      }
    ],
    "proactive": {
      "level": "limited",
      "notes": [
        "只能在客户最后一次发消息后 48 小时内发送，最多 5 条。"
      ],
      "source": "https://developer.work.weixin.qq.com/document/path/94677",
      "checked": "2026-12-02"
    },
    "fields": [
      {
        "key": "__system.outbound_ips",
        "label": "企业可信 IP",
        "type": "array[string]",
        "description": "请将这些 LangBot 服务器的出网 IP 添加到企业微信管理后台微信客服的「企业可信 IP」中",
        "default": [],
        "readonly": true
      },
      {
        "key": "webhook_url",
        "label": "Webhook 回调地址",
        "type": "webhook-url",
        "description": "复制此地址并粘贴到企业微信客服的 Webhook 配置中。"
      },
      {
        "key": "corpid",
        "label": "企业ID",
        "type": "string",
        "required": true
      },
      {
        "key": "secret",
        "label": "密钥 (Secret)",
        "type": "string",
        "required": true,
        "secret": true
      },
      {
        "key": "token",
        "label": "令牌 (Token)",
        "type": "string",
        "required": true,
        "secret": true
      },
      {
        "key": "EncodingAESKey",
        "label": "消息加解密密钥 (EncodingAESKey)",
        "type": "string",
        "required": true,
        "secret": true
      },
      {
        "key": "api_base_url",
        "label": "API 基础 URL",
        "type": "string",
        "description": "可选，若部署在内网环境并通过反向代理访问企业微信 API，可根据文档填写此项",
        "default": "https://qyapi.weixin.qq.com/cgi-bin"
      }
    ]
  },
  "whatsapp-omni": {
    "label": "WhatsApp",
    "description": "WhatsApp Business Cloud API 适配器，支持事件驱动编排，通过统一 Webhook 接收消息。",
    "icon": "whatsapp.svg",
    "categories": [
      "popular",
      "global"
    ],
    "helpLinks": {
      "zh": "https://langbot.app/docs/zh/usage/platforms/whatsapp",
      "en": "https://langbot.app/docs/en/usage/platforms/whatsapp"
    },
    "aliases": [
      "whatsapp"
    ],
    "supportedEvents": [
      "message.received",
      "message.reaction",
      "interaction.callback",
      "platform.specific"
    ],
    "supportedApis": {
      "required": [
        "send_message",
        "reply_message"
      ],
      "optional": [
        "upload_file",
        "call_platform_api",
        "send_interaction",
        "get_interaction_capabilities"
      ]
    },
    "platformSpecificApis": [
      {
        "action": "send_template",
        "description": "发送模板消息"
      },
      {
        "action": "send_interactive_buttons",
        "description": "发送最多三个回复按钮"
      },
      {
        "action": "send_interactive_list",
        "description": "发送最多十行的列表"
      },
      {
        "action": "mark_as_read",
        "description": "将入站消息标记为已读"
      },
      {
        "action": "get_media_url",
        "description": "将媒体 ID 解析为下载地址"
      },
      {
        "action": "get_phone_number_info",
        "description": "返回商家号码详情"
      },
      {
        "action": "get_business_profile",
        "description": "返回公开的商业资料"
      },
      {
        "action": "list_templates",
        "description": "列出商业账号的消息模板"
      }
    ],
    "proactive": {
      "level": "limited",
      "notes": [
        "只能在 24 小时客服窗口内发送自由消息；用户每发来一条消息，窗口都会重新计时。",
        "窗口之外只能发送已审核通过的模板消息；自由消息不能用来发起对话。"
      ],
      "source": "https://developers.facebook.com/documentation/business-messaging/whatsapp/pricing/non-template-messages.md",
      "checked": "2026-12-02"
    },
    "communityMaintained": true,
    "fields": [
      {
        "key": "webhook_url",
        "label": "Webhook 回调地址",
        "type": "webhook-url",
        "description": "将此地址填入 Meta 应用面板的 WhatsApp > 配置 > Webhook，并填入下方的验证令牌。"
      },
      {
        "key": "access_token",
        "label": "访问令牌",
        "type": "string",
        "required": true,
        "description": "商家号码的永久访问令牌，用于发送消息和下载媒体。",
        "secret": true
      },
      {
        "key": "phone_number_id",
        "label": "号码 ID",
        "type": "string",
        "required": true,
        "description": "WhatsApp > API 设置中显示的号码 ID，不是电话号码本身。"
      },
      {
        "key": "waba_id",
        "label": "WhatsApp 商业账号 ID",
        "type": "string",
        "required": true,
        "description": "商业账号 ID，用于列出消息模板。"
      },
      {
        "key": "verify_token",
        "label": "验证令牌",
        "type": "string",
        "required": true,
        "description": "你在 Meta 应用面板中自行填写的令牌，Meta 在验证 Webhook 时会回传它。",
        "secret": true
      },
      {
        "key": "secret",
        "label": "应用密钥",
        "type": "string",
        "langbotKey": "app_secret",
        "required": true,
        "description": "应用设置 > 基本 中的应用密钥，用于校验入站 Webhook 的 X-Hub-Signature-256。",
        "secret": true
      },
      {
        "key": "graph_api_version",
        "label": "Graph API 版本",
        "type": "string",
        "description": "所有请求使用的 Meta Graph API 版本，留空则使用适配器默认值。",
        "default": "v27.0"
      },
      {
        "key": "fallback_template_name",
        "label": "回退模板名称",
        "type": "string",
        "description": "24 小时客服窗口关闭后发送的模板名称。留空则在窗口外直接发送失败。"
      },
      {
        "key": "fallback_template_language",
        "label": "回退模板语言",
        "type": "string",
        "description": "回退模板的语言代码，例如 en_US 或 zh_CN。",
        "default": "en_US"
      },
      {
        "key": "max_media_bytes",
        "label": "内联媒体上限（字节）",
        "type": "integer",
        "description": "不超过该大小的入站媒体会下载进消息；更大的资源改为按需流式读取。",
        "default": 10485760
      }
    ]
  },
  "zalo-omni": {
    "label": "Zalo 机器人",
    "description": "通过长轮询或 Webhook 接入 Zalo Bot API，可填写机器人令牌或扫码连接私人机器人。",
    "icon": "zalo.svg",
    "categories": [
      "global"
    ],
    "helpLinks": {
      "zh": "https://langbot.app/docs/zh/usage/platforms/zalo",
      "en": "https://langbot.app/docs/en/usage/platforms/zalo"
    },
    "aliases": [
      "zalo"
    ],
    "supportedEvents": [
      "message.received"
    ],
    "supportedApis": {
      "required": [
        "send_message",
        "reply_message"
      ],
      "optional": [
        "call_platform_api"
      ]
    },
    "platformSpecificApis": [
      {
        "action": "get_me",
        "description": "获取机器人身份"
      }
    ],
    "proactive": {
      "level": "limited",
      "notes": [
        "使用 Zalo 会话 ID 发送。扫码绑定的机器人只能向绑定人发送消息。"
      ],
      "source": "https://bot.zaloplatforms.com/",
      "checked": "2026-12-14"
    },
    "fields": [
      {
        "key": "one-click-bind",
        "label": "一键扫码连接私人机器人",
        "type": "qr-code-login",
        "description": "仅扫码本人可私聊。如需接待其他用户或加入群聊，请在下方填写普通机器人的令牌。",
        "loginPlatform": "zalo"
      },
      {
        "key": "token",
        "label": "机器人令牌",
        "type": "secret",
        "required": true,
        "secret": true
      },
      {
        "key": "connection_mode",
        "label": "接收消息方式",
        "type": "select",
        "description": "自动模式下，已配置 HTTPS 回调前缀的 Cloud 实例使用 Webhook，其他情况使用长轮询。",
        "default": "auto",
        "options": [
          {
            "value": "auto",
            "label": "自动"
          },
          {
            "value": "polling",
            "label": "长轮询"
          },
          {
            "value": "webhook",
            "label": "Webhook"
          }
        ]
      },
      {
        "key": "webhook_url",
        "label": "Webhook 回调地址",
        "type": "webhook-url",
        "showIf": {
          "field": "connection_mode",
          "operator": "eq",
          "value": "webhook"
        }
      }
    ]
  }
  };
