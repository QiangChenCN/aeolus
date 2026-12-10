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

  // ---- Phase 9：运维与性能 ----------------------------------------------------
  opsStatus: () => request('/bi/ops/status'),
  slowQueries: () => request('/bi/ops/slow-queries'),
  explainSql: (sql) => json('POST', '/bi/ops/explain', { sql }),
  cacheStats: () => request('/bi/ops/cache/stats'),
  clearCache: () => json('POST', '/bi/ops/cache/clear', {}),
  invalidateCache: (datasetId) => json('POST', `/bi/ops/cache/invalidate/${encodeURIComponent(datasetId)}`, {}),

  listPreaggRules: () => request('/bi/ops/preagg/rules'),
  createPreaggRule: (body) => json('POST', '/bi/ops/preagg/rules', body),
  updatePreaggRule: (id, body) => json('PUT', `/bi/ops/preagg/rules/${encodeURIComponent(id)}`, body),
  togglePreaggRule: (id, enabled) => json('POST', `/bi/ops/preagg/rules/${encodeURIComponent(id)}/toggle`, { enabled }),
  removePreaggRule: (id) => request(`/bi/ops/preagg/rules/${encodeURIComponent(id)}`, { method: 'DELETE' }),
  refreshPreaggRule: (id) => json('POST', `/bi/ops/preagg/rules/${encodeURIComponent(id)}/refresh`, {}),
  preaggResults: (id) => request(`/bi/ops/preagg/rules/${encodeURIComponent(id)}/results`),

  // ---- Phase 8：AI 能力 ------------------------------------------------------
  aiStatus: () => request('/bi/ai'),
  aiSettings: () => request('/bi/ai/settings'),
  saveAiSettings: (body) => json('POST', '/bi/ai/settings', body),
  aiAsk: (body) => json('POST', '/bi/ai/ask', body),
  aiChart: (body) => json('POST', '/bi/ai/chart', body),
  aiDashboard: (body) => json('POST', '/bi/ai/dashboard', body),
  aiInsights: (body) => json('POST', '/bi/ai/insights', body),
  aiResearch: (body) => json('POST', '/bi/ai/research', body),

  listAiAgents: () => request('/bi/ai/agents'),
  createAiAgent: (body) => json('POST', '/bi/ai/agents', body),
  updateAiAgent: (id, body) => json('PUT', `/bi/ai/agents/${encodeURIComponent(id)}`, body),
  toggleAiAgent: (id, enabled) => json('POST', `/bi/ai/agents/${encodeURIComponent(id)}/toggle`, { enabled }),
  removeAiAgent: (id) => request(`/bi/ai/agents/${encodeURIComponent(id)}`, { method: 'DELETE' }),

  aiMcpTools: () => request('/bi/ai/mcp/tools'),
  aiMcpCall: (name, args) => json('POST', '/bi/ai/mcp/call', { name, arguments: args }),

  // ---- Phase 7：开放 API 与生态 ----------------------------------------------
  listApiKeys: () => request('/bi/api-keys'),
  createApiKey: (body) => json('POST', '/bi/api-keys', body),
  revokeApiKey: (id) => request(`/bi/api-keys/${encodeURIComponent(id)}`, { method: 'DELETE' }),

  listWebhooks: () => request('/bi/webhooks'),
  createWebhook: (body) => json('POST', '/bi/webhooks', body),
  toggleWebhook: (id, enabled) => json('POST', `/bi/webhooks/${encodeURIComponent(id)}/toggle`, { enabled }),
  removeWebhook: (id) => request(`/bi/webhooks/${encodeURIComponent(id)}`, { method: 'DELETE' }),

  listPlugins: () => request('/bi/plugins'),
  createPlugin: (body) => json('POST', '/bi/plugins', body),
  updatePlugin: (id, body) => json('PUT', `/bi/plugins/${encodeURIComponent(id)}`, body),
  togglePlugin: (id, enabled) => json('POST', `/bi/plugins/${encodeURIComponent(id)}/toggle`, { enabled }),
  removePlugin: (id) => request(`/bi/plugins/${encodeURIComponent(id)}`, { method: 'DELETE' }),

  parseNl: (body) => json('POST', '/bi/nl/parse', body),

  // ---- Phase 6：权限与治理 --------------------------------------------------
  listPermissions: (objectType, objectId) => request(
    `/bi/permissions${objectType ? `?objectType=${encodeURIComponent(objectType)}` : ''}${objectId ? `&objectId=${encodeURIComponent(objectId)}` : ''}`,
  ),
  grantPermission: (body) => json('POST', '/bi/permissions', body),
  revokePermission: (id) => request(`/bi/permissions/${encodeURIComponent(id)}`, { method: 'DELETE' }),
  chartVersions: (id) => request(`/bi/charts/${encodeURIComponent(id)}/versions`),
  governanceAudit: (filters = {}) => request(`/bi/governance/audit?${new URLSearchParams(filters)}`),
  governanceUsage: () => request('/bi/governance/usage'),
  governanceLineage: () => request('/bi/governance/lineage'),
  addLineage: (body) => json('POST', '/bi/governance/lineage', body),
  removeLineage: (id) => request(`/bi/governance/lineage/${id}`, { method: 'DELETE' }),
  governanceCatalog: () => request('/bi/governance/catalog'),
  governanceVerifications: () => request('/bi/governance/verifications'),
  setVerification: (body) => json('POST', '/bi/governance/verifications', body),
  governanceReviews: () => request('/bi/governance/reviews'),
  createReview: (body) => json('POST', '/bi/governance/reviews', body),
  decideReview: (id, body) => json('POST', `/bi/governance/reviews/${encodeURIComponent(id)}/decide`, body),
  governanceComments: (objectType, objectId) => request(
    `/bi/governance/comments?objectType=${encodeURIComponent(objectType)}&objectId=${encodeURIComponent(objectId)}`,
  ),
  addComment: (body) => json('POST', '/bi/governance/comments', body),
  removeComment: (id) => request(`/bi/governance/comments/${id}`, { method: 'DELETE' }),
  securityStatus: () => request('/bi/governance/security'),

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
