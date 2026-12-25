import type { ChannelManifest } from './channel-manifest.js';
import { LANGBOT_PLATFORMS } from './langbot-adapters.generated.js';

/**
 * LangBot 渠道目录。
 *
 * 平台元数据（label / 描述 / 图标 / 分类 / 帮助链接）与凭据字段全部来自 LangBot 源码，
 * 由 apps/api/scripts/gen-langbot-fields.mjs 生成到 langbot-adapters.generated.ts；
 * 上游新增字段、改类型、加 show_if 时只要重跑生成器即可，不必手工誊抄。
 *
 * 本文件只保留「本项目的产品决策」——这些不该跟着上游走：
 *   supported    本项目是否有真实网关实现（false = 只保存配置，不会建连）
 *   selectable   是否出现在新建机器人选择器
 *   capabilities 该渠道在本项目支持的能力（回复形态）
 */
const CATALOG_DEFAULTS = {
  supported: false,
  selectable: true,
  capabilities: [] as string[],
};

/**
 * 逐平台产品决策（覆盖默认）。
 *
 * 注意：个人微信（微信官方个人助手，LangBot 平台键 openclaw-weixin）不在这里决策——
 * 它在本项目有真实网关（扫码登录 + 长轮询消息运行时），因此走「原生渠道」那套：
 * type = weixin，别名保留 openclaw-weixin（见 channel-manifest.ts 的 NATIVE_MANIFESTS）。
 */
const PRODUCT_DECISIONS: Record<string, Partial<typeof CATALOG_DEFAULTS>> = {};

export const LANGBOT_CATALOG: ChannelManifest[] = Object.entries(LANGBOT_PLATFORMS)
  // 原生渠道承载的平台（钉钉 / 企微）不在这里单列：
  // 它们由 channel-manifest.ts 的 NATIVE_MANIFESTS 以本项目的渠道 type 代表，
  // 否则下拉里会出现两个同名渠道。
  .filter(([, def]) => !def.nativeCovered)
  .map(([name, def]) => {
    const decision = { ...CATALOG_DEFAULTS, ...PRODUCT_DECISIONS[name] };
    return {
      type: name,
      // 旧版条目指向的上游平台名（图标、文档按它取）。
      langbotName: def.langbotName || name,
      aliases: [name, ...def.aliases],
      label: def.label,
      description: def.description,
      icon: def.icon,
      categories: def.categories,
      helpLinks: def.helpLinks,
      communityMaintained: def.communityMaintained ?? false,
      // 平台能力（来自上游 manifest）：路由规则的事件选择器、平台 API 面板据此渲染。
      supportedEvents: def.supportedEvents,
      supportedApis: def.supportedApis,
      platformSpecificApis: def.platformSpecificApis,
      proactive: def.proactive,
      legacy: def.legacy,
      supported: decision.supported,
      selectable: decision.selectable,
      capabilities: decision.capabilities,
      credentialFields: def.fields,
    };
  });
