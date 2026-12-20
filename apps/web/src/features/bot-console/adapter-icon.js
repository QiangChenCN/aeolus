/**
 * 适配器图标映射（新建面板与详情页共用）。
 *
 * LangBot 的 manifest 只给图标文件名（如 telegram.svg），实际图片由
 * /api/v1/platform/adapters/<name>/icon 提供；本项目把图标放在
 * public/adapter-icons/ 下静态托管，映射表在这里统一维护。
 */

/** 渠道 type / LangBot 名 → 图标文件名。 */
const ADAPTER_ICONS = {
  dingtalk: 'dingtalk.svg', 'dingtalk-omni': 'dingtalk.svg',
  wecom: 'wecom.png', 'wecom-omni': 'wecom.png',
  wecombot: 'wecombot.png', 'wecombot-omni': 'wecombot.png',
  'wecomcs-omni': 'wecom.png', wecomcs: 'wecom.png',
  'onebot-v11': 'onebot.png', aiocqhttp: 'onebot.png',
  'discord-omni': 'discord.svg', discord: 'discord.svg',
  http_bot: 'http_bot.svg',
  'kook-omni': 'kook.png', kook: 'kook.png',
  'lark-omni': 'lark.svg', lark: 'lark.svg',
  'line-omni': 'line.png', line: 'line.png',
  'officialaccount-omni': 'officialaccount.png', officialaccount: 'officialaccount.png',
  'qqofficial-omni': 'qqofficial.svg', qqofficial: 'qqofficial.svg',
  'slack-omni': 'slack.png', slack: 'slack.png',
  'telegram-omni': 'telegram.svg', telegram: 'telegram.svg',
  web_page_bot: 'webpage.webp',
  'whatsapp-omni': 'whatsapp.svg',
  'zalo-omni': 'zalo.svg',
  'openclaw-weixin': 'wechat.png', wechat: 'wechat.png', weixin: 'wechat.png',
  wechatpad: 'wechatpad.png',
  matrix: 'matrix.png',
  mattermost: 'mattermost.svg',
  satori: 'satori.png',
};

/**
 * 渠道图标 URL；没有对应图标时返回空串（调用方据此隐藏 img）。
 * @param {object} c 渠道清单项（type / langbotName / icon）
 */
export function adapterIconUrl(c) {
  const file = c?.icon || ADAPTER_ICONS[c?.type] || ADAPTER_ICONS[c?.langbotName] || '';
  return file ? `/adapter-icons/${file}` : '';
}
