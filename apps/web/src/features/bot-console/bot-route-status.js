/**
 * 路由状态记录的前端展示归一化（对齐 LangBot EventBindingsEditor 的刷新口径）。
 *
 * 后端 event-routes/status 返回 routes / unmatched_events / stale_routes 三组，
 * 前端合并后丢弃从未运行过的空骨架、按 timestamp 倒序，供匹配记录卡片列表渲染。
 */

/** 给每条记录补一个稳定 key（对齐 LangBot `${binding_id}:${seq_id}:${index}`）。 */
function withKey(record, index) {
  return {
    ...record,
    key: `${record.binding_id || 'none'}:${record.seq_id ?? 'na'}:${index}`,
  };
}

/**
 * 合并三组状态 → 有运行记录的卡片列表（最新在前）。
 * @param {{routes?:Array,stale_routes?:Array,unmatched_events?:Array}} payload
 */
export function normalizeRouteStatuses(payload = {}) {
  const routes = payload.routes || [];
  const stale = payload.stale_routes || [];
  const unmatched = payload.unmatched_events || [];
  return [...routes, ...stale, ...unmatched]
    .map(withKey)
    .filter((x) => x.last_status)
    .sort((a, b) => (b.timestamp || 0) - (a.timestamp || 0));
}

export const ROUTE_STATUS_LABELS = {
  matched: '已命中', delivered: '已投递', discarded: '已丢弃', failed: '失败', not_matched: '未命中',
};

export const ROUTE_STATUS_DETAILS = {
  matched: '此路由已命中事件。', delivered: '处理器已收到事件。',
  discarded: '此事件已按路由配置丢弃。', failed: '此路由未能完成。',
  not_matched: '没有已配置路由命中此事件。',
};

/** 状态徽标文案（无状态回退原文，对齐 LangBot routeStatusLabel）。 */
export function routeStatusLabel(status) {
  return ROUTE_STATUS_LABELS[status] || status || '暂无运行记录';
}

/** 详情文案：失败码带本地化原因时优先（对齐 localizedFailureReason）。 */
export function routeStatusDetail(record) {
  if (record?.failure_text) return record.failure_text;
  return ROUTE_STATUS_DETAILS[record?.last_status] || '';
}

/** 时间格式：本地化 Date(ts*1000).toLocaleString（对齐 routeStatusTime）。 */
export function formatRouteStatusTime(ts) {
  if (!ts) return '';
  return new Date(Number(ts) * 1000).toLocaleString();
}
