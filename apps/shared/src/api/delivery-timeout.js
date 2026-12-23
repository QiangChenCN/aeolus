// 配送超时看板自有接口（2026-10-21 从共享的 dashboards.js 迁出）。
//
// 隔离约定：本看板只使用 `/api/delivery-timeout/*` 命名空间（/data · /refresh · /history-orders · /history-trend），
// 与其他看板不共用接口文件 —— 改这里的字段/超时/路径不会波及标准达成、考核、IM 电联。
import { request } from './request.js';

const enc = encodeURIComponent;
const j = (body) => ({
  method: 'POST',
  headers: { 'Content-Type': 'application/json' },
  body: JSON.stringify(body),
});

/* 站点数据：GET /api/delivery-timeout/data?team=<id>
   （通配转发 Python analytics.delivery_timeout：站点超时汇总 + 骑手/订单下钻） */
export function fetchDeliveryTimeout({ team } = {}) {
  const p = [];
  if (team) p.push('team=' + enc(team));
  return request('/delivery-timeout/data' + (p.length ? '?' + p.join('&') : ''));
}

/* 独立刷新：拉全站运单明细落盘（与标准达成落盘文件名一致），标准达成计算时也能读。
   同步返回抓取+落盘结果，前端无需轮询；风神导出可能耗时，放宽超时。 */
export function refreshDeliveryTimeout(body = {}) {
  return request('/delivery-timeout/refresh', { ...j(body), timeout: 120000 });
}

/* 单项考核·超时：从历史运单明细（delivery_history，全历史日期）读 T8 超时明细。
   start/end 为空表示不限日期；服务端按 T8 口径过滤、排序、分页，首次全量计算可能较慢。 */
export function fetchDeliveryTimeoutHistoryOrders({
  start, end, team, q, date, hour, sort, order, page, pageSize,
} = {}) {
  const p = [];
  const add = (k, v) => {
    if (v !== undefined && v !== null && v !== '') p.push(k + '=' + enc(v));
  };
  add('start', start);
  add('end', end);
  add('team', Array.isArray(team) ? team.join(',') : team);
  add('q', q);
  add('date', date);
  add('hour', hour);
  add('sort', sort);
  add('order', order);
  add('page', page);
  add('pageSize', pageSize);
  return request('/delivery-timeout/history-orders' + (p.length ? '?' + p.join('&') : ''), {
    timeout: 60000,
  });
}

/* 单项考核·超时：T8 超时单量 + 复合超时时长趋势。单日按小时、多日按天；筛选条件与明细一致。 */
export function fetchDeliveryTimeoutHistoryTrend({ start, end, team, q } = {}) {
  const p = [];
  const add = (k, v) => {
    if (v !== undefined && v !== null && v !== '') p.push(k + '=' + enc(v));
  };
  add('start', start);
  add('end', end);
  add('team', Array.isArray(team) ? team.join(',') : team);
  add('q', q);
  return request('/delivery-timeout/history-trend' + (p.length ? '?' + p.join('&') : ''), {
    timeout: 60000,
  });
}
