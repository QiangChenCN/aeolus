import { ref } from 'vue';

/** 当前月份 YYYY-MM（本地时区） */
export function currentMonth() {
  const d = new Date();
  const p = (n) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}`;
}

/** 后端时间戳统一展示为 YYYY-MM-DD HH:mm:ss */
export function fmtTime(v) {
  if (!v) return '';
  return String(v).replace('T', ' ').slice(0, 19);
}

/** 考核设置各页共用的月份 / 保存态 / 最后更新元信息 */
export function useAssessMeta() {
  const month = ref(currentMonth());
  const saving = ref(false);
  const savedInfo = ref(false);
  const updatedAt = ref('');
  const updatedBy = ref('');

  function resetSaved() {
    savedInfo.value = false;
  }

  function markSaved(res) {
    savedInfo.value = true;
    updatedAt.value = fmtTime(res && res.updated_at);
    updatedBy.value = (res && res.updated_by) || '';
  }

  return { month, saving, savedInfo, updatedAt, updatedBy, resetSaved, markSaved };
}
