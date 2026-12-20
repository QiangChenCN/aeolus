/**
 * API 路径结构变体检测。
 *
 * ## 为什么不再按「整条路径的大小写 / 百分号编码」来拒绝
 *
 * 最早的意图是防越权：Guard 当时按「规范化路径」查权限表，而 Express 路由容忍
 * 大小写、尾斜杠等变体，两者口径不一致会让变体路径命中不该命中的接口。
 *
 * 现在权限只来自**实际命中 handler 上的 @RequirePerm**（见 AccessGuard.canActivate），
 * 启动自检保证每个路由都声明了权限。路径变体命中的是同一个 handler，
 * 权限要求完全一致 —— 这条越权路径已经不存在。
 *
 * 继续按整条路径做规范化比较，反而会误杀合法请求：
 *
 *   - 会话 id 含大写字母：群聊 session_id 形如
 *     `groupmember_27_ciduthYrLpCwomCf90e1nnSFQ==_01296463521217010`
 *     （钉钉 conversationId 是 base64 风格，必然带大写）；
 *   - 路径参数含特殊字符：前端对动态段统一 encodeURIComponent，
 *     `=` 会变成 `%3D%3D`。
 *
 * 这两类都会被判成「路径变体」而直接 404 —— 群聊会话监控（messages / analysis /
 * reset-context）因此全部不可用，而单聊 session_id 全小写无特殊字符，所以只有群聊坏。
 *
 * ## 现在拦什么
 *
 * 只拦真正会改变路由匹配结果的结构性变体：连续斜杠与尾斜杠。
 * 这两类 Express 5 本来就匹配不到（或会落到同一个 handler），拦住不影响任何正常调用。
 */

/**
 * 是否为需要拒绝的 API 路径结构变体。
 *
 * @param rawPath 请求路径（不含 query）。调用方负责保证它以 /api 开头。
 */
export function hasApiPathStructureAnomaly(rawPath: string): boolean {
  const raw = rawPath || '/';
  // 连续斜杠：Express 5 不匹配，属于非法路径形态。
  if (raw.includes('//')) return true;
  // 尾斜杠：与 Express 的宽松匹配口径不一致，直接拒绝以免与权限表产生歧义。
  if (raw.length > 1 && raw.endsWith('/')) return true;
  return false;
}
