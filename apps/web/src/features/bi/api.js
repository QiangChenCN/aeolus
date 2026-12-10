// BI 模块请求封装（Phase 1 数据源/语义层 + Phase 2 查询引擎）。沿用主站统一 request：
// 同源会话 Cookie 自动携带，错误码与 401 处理由 @shared/api/request.js 统一负责。
import { request, requestRaw } from '@shared/api/request.js';

function json(method, path, body) {
  return request(path, {
    method,
    headers: { 'Content-Type': 'application/json' },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
}

async function download(path, body, filename) {
  const res = await requestRaw(path, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  });
  if (!res.ok) throw new Error(`导出失败（HTTP ${res.status}）`);
  const blob = await res.blob();
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

export const biApi = {
  status: () => request('/bi'),

  listDatasources: () => request('/bi/datasources'),
  createDatasource: (body) => json('POST', '/bi/datasources', body),
  updateDatasource: (id, body) => json('PUT', `/bi/datasources/${encodeURIComponent(id)}`, body),
  removeDatasource: (id) => request(`/bi/datasources/${encodeURIComponent(id)}`, { method: 'DELETE' }),
  testDatasource: (id) => json('POST', `/bi/datasources/${encodeURIComponent(id)}/test`, {}),
  datasourceSchema: (id, table) =>
    request(`/bi/datasources/${encodeURIComponent(id)}/schema${table ? `?table=${encodeURIComponent(table)}` : ''}`),
  datasourceSample: (id, table, limit = 10) =>
    request(`/bi/datasources/${encodeURIComponent(id)}/sample?table=${encodeURIComponent(table)}&limit=${limit}`),

  listDatasets: () => request('/bi/datasets'),
  getDataset: (id) => request(`/bi/datasets/${encodeURIComponent(id)}`),
  createDataset: (body) => json('POST', '/bi/datasets', body),
  updateDataset: (id, body) => json('PUT', `/bi/datasets/${encodeURIComponent(id)}`, body),
  removeDataset: (id) => request(`/bi/datasets/${encodeURIComponent(id)}`, { method: 'DELETE' }),
  importYaml: (yaml) => json('POST', '/bi/dataset/yaml/import', { yaml }),
  exportYaml: (id) => request(`/bi/dataset/yaml/export/${encodeURIComponent(id)}`),

  // ---- Phase 2：查询引擎 --------------------------------------------------
  runQuery: (body) => json('POST', '/bi/query/run', body),
  runSql: (sql) => json('POST', '/bi/query/sql', { sql }),
  exportQuery: (body, filename = 'bi_query.csv') => download('/bi/query/export', body, filename),
  queryHistory: (limit = 100) => request(`/bi/query/history?limit=${limit}`),

  listSavedQueries: () => request('/bi/query/saved'),
  getSavedQuery: (id) => request(`/bi/query/saved/${encodeURIComponent(id)}`),
  saveQuery: (body) => json('POST', '/bi/query/saved', body),
  removeSavedQuery: (id) => request(`/bi/query/saved/${encodeURIComponent(id)}`, { method: 'DELETE' }),
  shareQuery: (id) => json('POST', `/bi/query/saved/${encodeURIComponent(id)}/share`, {}),
  getSharedQuery: (token) => request(`/bi/query/share/${encodeURIComponent(token)}`),
  runSharedQuery: (token) => json('POST', `/bi/query/share/${encodeURIComponent(token)}/run`, {}),

  listSnippets: () => request('/bi/query/snippets'),
  saveSnippet: (body) => json('POST', '/bi/query/snippets', body),
  removeSnippet: (id) => request(`/bi/query/snippets/${encodeURIComponent(id)}`, { method: 'DELETE' }),

  // ---- Phase 5：调度、告警与订阅 --------------------------------------------
  listAlertRules: () => request('/bi/alerts/rules'),
  getAlertRule: (id) => request(`/bi/alerts/rules/${encodeURIComponent(id)}`),
  createAlertRule: (body) => json('POST', '/bi/alerts/rules', body),
  updateAlertRule: (id, body) => json('PUT', `/bi/alerts/rules/${encodeURIComponent(id)}`, body),
  removeAlertRule: (id) => request(`/bi/alerts/rules/${encodeURIComponent(id)}`, { method: 'DELETE' }),
  runAlertRule: (id) => json('POST', `/bi/alerts/rules/${encodeURIComponent(id)}/run`, {}),
  listAlertEvents: (limit = 100) => request(`/bi/alerts/events?limit=${limit}`),
  listSubscriptions: () => request('/bi/alerts/subscriptions'),
  createSubscription: (body) => json('POST', '/bi/alerts/subscriptions', body),
  removeSubscription: (id) => request(`/bi/alerts/subscriptions/${encodeURIComponent(id)}`, { method: 'DELETE' }),

  listReports: () => request('/bi/reports'),
  getReport: (id) => request(`/bi/reports/${encodeURIComponent(id)}`),
  createReport: (body) => json('POST', '/bi/reports', body),
  updateReport: (id, body) => json('PUT', `/bi/reports/${encodeURIComponent(id)}`, body),
  removeReport: (id) => request(`/bi/reports/${encodeURIComponent(id)}`, { method: 'DELETE' }),
  runReport: (id) => json('POST', `/bi/reports/${encodeURIComponent(id)}/run`, {}),
  workerStatus: () => request('/bi/worker/status'),

  // ---- Phase 4：仪表盘与交互 ------------------------------------------------
  listDashboards: () => request('/bi/dashboards'),
  getDashboard: (id) => request(`/bi/dashboards/${encodeURIComponent(id)}`),
  createDashboard: (body) => json('POST', '/bi/dashboards', body),
  updateDashboard: (id, body) => json('PUT', `/bi/dashboards/${encodeURIComponent(id)}`, body),
  removeDashboard: (id) => request(`/bi/dashboards/${encodeURIComponent(id)}`, { method: 'DELETE' }),
  publishDashboard: (id, body) => json('POST', `/bi/dashboards/${encodeURIComponent(id)}/publish`, body),
  saveDashboardVersion: (id) => json('POST', `/bi/dashboards/${encodeURIComponent(id)}/version`, {}),
  listDashboardVersions: (id) => request(`/bi/dashboards/${encodeURIComponent(id)}/versions`),

  // ---- Phase 3：可视化与图表 ------------------------------------------------
  listCharts: () => request('/bi/charts'),
  getChart: (id) => request(`/bi/charts/${encodeURIComponent(id)}`),
  createChart: (body) => json('POST', '/bi/charts', body),
  updateChart: (id, body) => json('PUT', `/bi/charts/${encodeURIComponent(id)}`, body),
  removeChart: (id) => request(`/bi/charts/${encodeURIComponent(id)}`, { method: 'DELETE' }),
  shareChart: (id) => json('POST', `/bi/charts/${encodeURIComponent(id)}/share`, {}),
  getSharedChart: (token) => request(`/bi/charts/share/${encodeURIComponent(token)}`),

  listRls: (datasetId) => request(`/bi/rls${datasetId ? `?datasetId=${encodeURIComponent(datasetId)}` : ''}`),
  createRls: (body) => json('POST', '/bi/rls', body),
  removeRls: (id) => request(`/bi/rls/${encodeURIComponent(id)}`, { method: 'DELETE' }),
  tableCalc: (body) => json('POST', '/bi/table-calc', body),

  listAudit: (limit = 100) => request(`/bi/audit?limit=${limit}`),
};
