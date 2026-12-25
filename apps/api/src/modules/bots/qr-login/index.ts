/**
 * 扫码登录平台注册表。
 *
 * 每个平台一份协议实现（见各自文件顶部的上游协议说明）；
 * 服务层只管会话生命周期与状态机，不感知平台差异。
 */
import { QrLoginProvider, QrLoginPlatform } from './types.js';
import { weixinProvider } from './weixin.provider.js';
import { feishuProvider } from './feishu.provider.js';
import { dingtalkProvider } from './dingtalk.provider.js';
import { wecombotProvider } from './wecombot.provider.js';
import { qqofficialProvider } from './qqofficial.provider.js';
import { zaloProvider } from './zalo.provider.js';

export const QR_LOGIN_PROVIDERS: Record<QrLoginPlatform, QrLoginProvider> = {
  weixin: weixinProvider,
  feishu: feishuProvider,
  dingtalk: dingtalkProvider,
  wecombot: wecombotProvider,
  qqofficial: qqofficialProvider,
  zalo: zaloProvider,
};

/**
 * 未接入扫码登录但清单里声明了 qr-code-login 入口的平台，及原因。
 * Slack 的 LangBot 实现是「填配置令牌 → OAuth 授权」向导，依赖公网 HTTPS 回调地址，
 * 与二维码流程不同，故本项目不接入扫码弹窗。
 */
export const QR_LOGIN_UNSUPPORTED: Record<string, string> = {
  slack: 'Slack 快速配置需要配置令牌与公网 OAuth 回调地址，本项目暂未接入扫码登录',
};

export function findProvider(platform: string): QrLoginProvider | undefined {
  return Object.prototype.hasOwnProperty.call(QR_LOGIN_PROVIDERS, platform)
    ? QR_LOGIN_PROVIDERS[platform as QrLoginPlatform]
    : undefined;
}
