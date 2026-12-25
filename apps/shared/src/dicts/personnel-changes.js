/**
 * 人员异动记录（骑手 / 员工档案变更流水）的展示字典 —— 前端共享层。
 *
 * 原先内联在 apps/shared/src/components/common/PersonnelChangesDrawer.vue 内，
 * 其它页面（如骑手管理列表的异动入口）要显示同样的文案时只能再抄一遍。
 * 这里抽成独立模块，抽屉与后续调用方共用同一份。
 */

/** 变更类型 → 中文文案。 */
export const CHANGE_LABELS = {
  create: '新增建档',
  delete: '删除',
  transfer: '调店',
  transfer_position: '岗位调整',
  status: '状态变更',
  edit: '资料修改',
};

/** 变更字段 → 中文文案。 */
export const FIELD_LABELS = {
  name: '姓名',
  knight_id: '骑手ID',
  mobile: '手机号',
  team_id: '所属站点',
  work_type: '工作类型',
  position: '岗位',
  username: '关联账号',
  id_card_last4: '证件尾号',
  status: '状态',
  hired_at: '入职日期',
  left_at: '离职日期',
  note: '备注',
};

/** 档案状态 → 中文文案。 */
export const STATUS_LABELS = { active: '在职', quit: '离职', suspended: '停用' };

/** 变更类型 → 时间线圆点类型（Element Plus tag type）。 */
export const CHANGE_DOT_TYPES = {
  create: 'primary',
  delete: 'danger',
  transfer: 'warning',
  transfer_position: 'warning',
  status: 'success',
  edit: 'info',
};

/** 变更类型 → 标签类型（Element Plus tag type）。 */
export const CHANGE_TAG_TYPES = {
  create: 'success',
  delete: 'danger',
  transfer: 'warning',
  transfer_position: 'warning',
  status: 'success',
  edit: 'info',
};
