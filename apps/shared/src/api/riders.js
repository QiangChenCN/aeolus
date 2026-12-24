import { request } from './request.js';

function j(data) { return { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(data || {}) }; }

/* ============ 骑手管理（仅读本地 rider_roster + 手动新增） ============ */

/* 页面展示数据源：读 rider_roster */
export function fetchRiderDetails({ keyword, team, workStatus, page = 1, pageSize = 50 } = {}) {
  const q = [];
  if (keyword) q.push('keyword=' + encodeURIComponent(keyword));
  if (team) q.push('team=' + encodeURIComponent(team));
  if (workStatus) q.push('workStatus=' + encodeURIComponent(workStatus));
  q.push('page=' + page, 'pageSize=' + pageSize);
  return request('/riders/detail?' + q.join('&'));
}

/* 单独查看结算单价真实值（列表只返回打码占位） */
export function fetchRiderSettlement(knightId) {
  return request('/riders/settlement?knightId=' + encodeURIComponent(knightId));
}

/* 单独查看证件号完整值（档案默认展示脱敏值） */
export function fetchRiderIdNumber(knightId) {
  return request('/riders/id-number?knightId=' + encodeURIComponent(knightId));
}

/* 手动新增骑手：只写本地 rider_roster */
export function createRider(data) { return request('/riders', j(data)); }

/* 手动编辑/离职：只写本地 rider_roster */
export function updateRider(data) {
  return request('/riders', { ...j(data), method: 'PUT' });
}

/* CSV 批量更新：原样上传文件字节（base64），后端自行识别 UTF-8/GBK 编码；仅更新已有骑手 */
export function importRidersCsv(file) {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onerror = () => reject(new Error('读取 CSV 文件失败'));
    reader.onload = () => {
      const dataUrl = String(reader.result || '');
      const contentBase64 = dataUrl.slice(dataUrl.indexOf(',') + 1);
      if (!contentBase64) { reject(new Error('CSV 文件内容为空')); return; }
      request('/riders/import', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ fileName: file.name, contentBase64 }),
        timeout: 120000,
      }).then(resolve, reject);
    };
    reader.readAsDataURL(file);
  });
}

/* 骑手入离职履历（不可变事件流） */
export function fetchRiderEmploymentHistory(knightId, page = 1, pageSize = 20) {
  const q = [
    'knightId=' + encodeURIComponent(knightId || ''),
    'page=' + page,
    'pageSize=' + pageSize,
  ];
  return request('/riders/employment-history?' + q.join('&'));
}
