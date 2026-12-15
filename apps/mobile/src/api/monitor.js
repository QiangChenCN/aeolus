// 移动端实时监控看板接口层。
// 用 uni.request 而非 shared/api/request.js（后者依赖 fetch/AbortController，微信小程序不可用）。
// 端点与 apps/shared/src/api/dashboards.js 保持一致，改动时两边需同步。
import { getBearerToken } from '@shared/api/request.js';
import { useAuthStore } from '@shared/stores/auth.js';

const API_BASE = '/api';

function request(path, options = {}) {
  const { method = 'GET', data, timeout = 30000 } = options;
  const header = { 'Content-Type': 'application/json' };
  const token = getBearerToken();
  // 跨站 iframe 下会话 Cookie 可能被拦，沿用 Web 端 X-Token 兜底。
  if (token) header['X-Token'] = token;
  return new Promise((resolve, reject) => {
    uni.request({
      url: API_BASE + path,
      method,
      data,
      header,
      timeout,
      withCredentials: true,
      success(res) {
        if (res.statusCode === 401) {
          try { useAuthStore().handleUnauthorized(); } catch (e) { /* 全局 401 处理器兜底 */ }
          reject(new Error('登录已失效，请重新登录'));
          return;
        }
        if (res.statusCode >= 200 && res.statusCode < 300) {
          resolve(res.data);
          return;
        }
        const body = res.data || {};
        reject(new Error(body.message || body.error || `请求失败（${res.statusCode}）`));
      },
      fail(err) { reject(new Error(err.errMsg || '网络异常，请稍后重试')); },
    });
  });
}

function enc(v) { return encodeURIComponent(String(v)); }

export function fetchTeams() {
  return request('/teams');
}

export function fetchAssessmentTeams() {
  return request('/assessment/teams');
}

/** 读取站点考核数据：teams 为站点 id 数组，单日今天=实时，其余为历史区间。 */
export function fetchAssessmentStation({ teams, start, end } = {}) {
  const p = [];
  if (teams && teams.length) p.push('teams=' + enc(teams.join(',')));
  if (start) p.push('start=' + enc(start));
  if (end) p.push('end=' + enc(end));
  return request('/assessment/station' + (p.length ? '?' + p.join('&') : ''), { timeout: 30000 });
}

/** 统一刷新（违规 + 运单一路），后端单次冷却与缓存失效，取数较慢故放宽超时。 */
export function fetchAssessmentRefresh({ teams = [], date, manual = false } = {}) {
  return request('/assessment-fetch/refresh', {
    method: 'POST',
    data: { teams, date, manual },
    timeout: 120000,
  });
}

export function fetchRefreshCooldown() {
  return request('/assessment-fetch/refresh-cooldown');
}

export function markRefreshCooldown() {
  return request('/assessment-fetch/refresh-cooldown', { method: 'POST', data: {} });
}

export function fetchAssessmentAutoConfig() {
  return request('/assessment-fetch/auto');
}

export function saveAssessmentAutoConfig(config) {
  return request('/assessment-fetch/auto', { method: 'POST', data: config });
}
