// 骑手看板筛选纯函数：被 StandardView 的 computed 与单元测试共同复用，保证「逻辑即被验证的逻辑」。
//
// 在线状态口径（与 services/compute/analytics/domains/standard/rider_dimension.py 的 _status_label 一致）：
//   workStatus == 3 -> "下线"；== 2 -> "小休"；其余（含 null）-> "在线"。
// 因此这里直接按展示文案 online_status 过滤，与「在线状态」列完全对应，
// 避免出现「列里显示在线、却筛不出来」的割裂。
// 注：数据侧 online_status 恒为 在线/小休/下线 三值之一（_status_label 不返回空），
//     故无需单独的「未知」选项。

/**
 * 按 姓名 / 达成标准 / 在线状态 过滤骑手行。
 * @param {Array} rows 骑手原始行（含 rider_name / achieved_standard / online_status）
 * @param {{name?:string, std?:string|string[], online?:string|string[]}} f std/online 可为单值或多选数组（空数组=全部）
 * @returns {Array}
 */
export function filterRiders(rows, { name = '', std = '', online = '' } = {}) {
  const f = (name || '').trim();
  const stdList = (Array.isArray(std) ? std : (std ? [std] : [])).filter(Boolean);
  const onlineList = (Array.isArray(online) ? online : (online ? [online] : []))
    .map((v) => String(v).trim()).filter(Boolean);
  return (rows || []).filter((r) => {
    if (f && !(r.rider_name || '').includes(f)) return false;
    if (stdList.length && !stdList.includes(r.achieved_standard)) return false;
    if (onlineList.length && !onlineList.includes(r.online_status || '')) return false;
    return true;
  });
}
