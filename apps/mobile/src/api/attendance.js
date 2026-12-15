// 移动端排班出勤看板接口层。
// 与 apps/shared/src/api/dashboards.js 的端点保持一致；使用 uni.request 以兼容小程序端。
import { getBearerToken } from '@shared/api/request.js';
import { useAuthStore } from '@shared/stores/auth.js';

const API_BASE = '/api';

function request(path, options = {}) {
  const { method = 'GET', data, timeout = 30000 } = options;
  const header = { 'Content-Type': 'application/json' };
  const token = getBearerToken();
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

/** 排班出勤主数据；默认读缓存，refresh=1 才实时重算（首次可能 30~120s）。 */
export function fetchAttendDataset({ team, date, refresh } = {}) {
  const p = [];
  if (team) p.push('team=' + enc(team));
  if (date) p.push('start=' + enc(date));
  if (refresh) p.push('refresh=1');
  return request('/attend-period/dataset' + (p.length ? '?' + p.join('&') : ''), { timeout: 120000 });
}

export function fetchAttendFeedback({ date } = {}) {
  return request('/attend-period-feedback' + (date ? '?date=' + enc(date) : ''), { timeout: 30000 });
}

export function saveAttendFeedback(body = {}) {
  return request('/attend-period-feedback', { method: 'POST', data: body, timeout: 30000 });
}

export function fetchPreSchedule({ teamIds = [], start, end } = {}) {
  return request('/fetch/sched-export', {
    method: 'POST',
    data: { team_ids: teamIds, start, end },
    timeout: 120000,
  });
}
