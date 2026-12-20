/**
 * 机器人媒体（入站图片/语音/文件）的访问地址。
 *
 * 后端把平台附件落到对象存储后，只把「对象键」交给前端
 * （对齐 LangBot 的 BotLog.images：存键不存直链）。前端按统一路由取回：
 *   GET /api/bot/media/image?key=<对象键>
 *
 * 为什么不直接用平台直链：
 *   1. 平台直链带时效，历史日志回看会裂图；
 *   2. 直链绕过本项目的域名与鉴权配置，内网部署时前端拿不到图。
 */

/** 对象键 → 可访问的 URL。已是直链时原样返回（附件落库失败时的降级形态）。 */
export function mediaImageUrl(key) {
  const raw = String(key || '').trim();
  if (!raw) return '';
  if (/^https?:\/\//i.test(raw)) return raw;
  return `/api/bot/media/image?key=${encodeURIComponent(raw)}`;
}

/** 是否是可直接渲染的图片地址（http(s) 或本项目媒体路由）。 */
export function isRenderableImage(key) {
  const raw = String(key || '').trim();
  if (!raw) return false;
  return /^https?:\/\//i.test(raw) || /^bot\/media\//i.test(raw);
}
