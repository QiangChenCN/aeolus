/**
 * 申诉提醒明细的列字典 —— 全项目唯一事实源（@aeolus/shared）。
 *
 * 申诉提醒流水线（apps/api/src/modules/tasks/pipelines/appeal-reminder.pipeline.ts）
 * 把违规 CSV 过滤成「非超时 + 待申诉」的行，再按固定列顺序渲染成 Markdown 表格 /
 * 明细图。渲染顺序即此处定义，渲染与发送都在同一流水线内，故列名与列序必须一致。
 */

/** 申诉提醒明细列（顺序即展示顺序）。 */
export const APPEAL_COLUMNS: readonly string[] = [
  '违规时间',
  '运单号',
  '骑手信息',
  '所属团队',
  '违规分类',
  '违规类型',
  '违规原因',
  '申诉状态',
  '申诉剩余时间',
];
