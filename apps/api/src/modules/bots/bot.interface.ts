/** 机器人平台通用契约（与具体渠道无关）。 */

/** 多 bot 注册令牌：每个 bot 以 `useClass` + `multi: true` 注入此令牌的数组。 */
export const BOTS = Symbol('BOTS');

/**
 * 消息组件类型（对齐 LangBot SDK `platform/message.py` 的 MessageComponent.type）。
 *
 * 取值用 LangBot 的原始大小写（Plain / At / AtAll / Image / Voice / File / Quote / Source），
 * 前端渲染器按同一套取值分派，不做二次映射。
 */
export type MessageElementType =
  | 'Plain'
  | 'At'
  | 'AtAll'
  | 'Image'
  | 'Voice'
  | 'File'
  | 'Quote'
  | 'Source'
  | 'Unknown';

/**
 * 单个消息组件（对齐 LangBot 的 MessageComponent 子类）。
 *
 * LangBot 把一条消息表达为组件链（MessageChain = list[MessageComponent]），
 * 而不是一段纯文本。本项目原先只保留 rawText，等于把入站信息拍平，
 * 导致会话监控无法还原「这句话里还有一张图 / 一个 @ / 一个引用」。
 */
export interface MessageElement {
  /** 组件类型（LangBot 的 type 字段取值）。 */
  type: MessageElementType;
  /** Plain / Unknown 的文本内容。 */
  text?: string;
  /** At 的目标用户 ID。 */
  target?: string;
  /** At 的展示名（群昵称）。 */
  display?: string;
  /** 媒体元素的原始地址（入站时的平台直链）。 */
  url?: string;
  /**
   * 媒体下载密钥（企微长连接的媒体是加密下载的，url 与 aeskey 成对出现）。
   *
   * 只用于下载阶段的解密，不参与渲染；解密后的对象键写在 key 上。
   */
  aesKey?: string;
  /** 媒体元素落库后的对象键（经本项目媒体读取路由取回，见 BotMediaController）。 */
  key?: string;
  /** File 的文件名。 */
  name?: string;
  /** Voice 时长（秒）。 */
  length?: number;
  /** Source 的消息 ID。 */
  id?: string;
  /** Source 的消息时间戳（Unix 秒）。 */
  timestamp?: number;
  /** Quote 引用的原消息组件链。 */
  origin?: MessageElement[];
}

/** 经网关归一后的入站消息（屏蔽渠道差异）。 */
export interface IncomingMessage {
  /** 已剥离 @前缀的纯查询文本 */
  rawText: string;
  /**
   * 消息组件链（富渲染用，对齐 LangBot 的 MessageChain）。
   *
   * 与 rawText 并存：rawText 供策略/路由做文本匹配，elements 供会话监控
   * 还原原始消息形态（图片、@、引用、文件…）。渠道没有产出组件时为空数组。
   */
  elements?: MessageElement[];
  /**
   * 图片对象键列表（对齐 LangBot BotLog.images 的口径：存键，不存直链）。
   *
   * 前端按 `<媒体路由>?key=<键>` 取图，与 LangBot 的
   * `/api/v1/files/image/<key>` 同一思路：直链会绕过本项目的鉴权与域名配置。
   */
  images?: string[];
  /** 会话 ID（群/单聊） */
  conversationId: string;
  /**
   * 归一后的会话 ID（person_x / group_y / groupmember_…）。
   *
   * 由会话作用域中间件在入站时算好并写回：它依赖机器人配置里的
   * 流水线设置（群聊上下文按成员独立还是整群共享），而配置在
   * 消息处理过程中可能变化，故不能每次现算。
   */
  sessionId?: string;
  /** 消息 ID，用于 ack */
  msgId: string;
  /** 发送者昵称 */
  senderNick: string;
  /** 发送者 staffId（@ 用） */
  senderStaffId: string;
  /** Stream 回执 webhook：Stream 原生回复通道，不走 dws */
  sessionWebhook: string;
  /** 机器人 robotCode，用于按 bot 路由 */
  robotCode: string;
  /** 消息类型，如 text */
  msgtype: string;
  /** 群/单聊：'2' 群聊，'1' 单聊（卡片投放用） */
  conversationType?: string;
  /** 发送者 open id（卡片 outTrackId 生成用） */
  senderId?: string;
  /** 发送者企业 id */
  senderCorpId?: string;
  /**
   * 平台适配器收到的原始事件（未经归一化）。
   *
   * 用途：平台事件调试面板要展示「平台到底发了什么」，归一化后的
   * IncomingMessage 已经丢了原始字段，所以由网关在这里保留一份。
   */
  rawEvent?: {
    /** 事件类型名（如 MessageReceived / CardAction）。 */
    type: string;
    /** 渠道名（dingtalk / wecom …）。 */
    adapter: string;
    /** 原始事件数据（字段值由诊断层按字节上限裁剪）。 */
    data: Record<string, unknown>;
  };
}

/** bot 给出的回复（由网关负责实际发送，bot 不感知渠道）。 */
export interface BotReply {
  kind: 'text' | 'markdown';
  content: string;
  /** AI 卡片终态标题；缺省「查询结果」 */
  title?: string;
  /** 终态类别，用于卡片标题与降级文案 */
  state?: 'ok' | 'timeout' | 'error' | 'ambiguous';
}

export interface BotCheckResult {
  ok: boolean;
  detail?: string;
}

/** 所有 bot 必须实现的契约。 */
export interface Bot {
  readonly botId: string;
  readonly type: string;
  readonly displayName: string;
  /**
   * 处理器版本（插件市场展示用）。
   *
   * 本项目的处理器随代码发布、没有独立的版本号流水线，故为可选：
   * 没声明时市场里显示「内置」。
   */
  readonly version?: string;
  /** 处理器一句话说明（插件市场展示用）。 */
  readonly description?: string;
  /** 处理器能力标签（插件市场展示用）。 */
  readonly tags?: string[];
  /** 启动前/健康检查：配置是否齐备。 */
  check(): Promise<BotCheckResult>;
  /** 自测诊断：返回可用于排障的快照。 */
  diag(): Promise<Record<string, unknown>>;
  /** 处理一条入站消息，返回回复（或 void 表示无需回复）。 */
  onMessage(msg: IncomingMessage): Promise<BotReply | void>;
}
