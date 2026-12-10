// BI 模块请求封装（Phase 1：数据源与语义层）。沿用主站统一 request：
// 同源会话 Cookie 自动携带，错误码与 401 处理由 @shared/api/request.js 统一负责。
import { request } from '@shared/api/request.js';

function json(method, path, body) {
  return request(path, {
    method,
    headers: { 'Content-Type': 'application/json' },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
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

  listAudit: (limit = 100) => request(`/bi/audit?limit=${limit}`),
};
