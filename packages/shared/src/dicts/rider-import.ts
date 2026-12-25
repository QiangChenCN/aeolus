/**
 * 骑手花名册 CSV 导入的列标签字典 —— 全项目唯一事实源（@aeolus/shared）。
 *
 * 导入器（apps/api/src/modules/riders/rider-import.service.ts）按「页面实际展示的
 * 中文表头」解析 CSV，这些字面量原先内联在导入器里。表头文案一旦在前端页面调整，
 * 导入器就会静默跳过该列（表现为「该列被跳过」），所以表头文案必须集中定义。
 */

/** 主键列：必须是 CSV 第一列。 */
export const RIDER_IMPORT_ID_LABEL = '骑手ID';

/** 系统生成列：只读，导入时忽略（但会在导入结果里回报给用户确认）。 */
export const RIDER_IMPORT_READ_ONLY_LABELS: readonly string[] = ['更新时间'];

/** 日期列：值必须是 YYYY-MM-DD，否则整行失败。 */
export const RIDER_IMPORT_DATE_LABELS: readonly string[] = [
  '入职日期',
  '离职日期',
  '离职申请日期',
  '预离职日期',
];

/**
 * 在职状态 → 内部编码。
 * 只接受页面展示的文案，不接受 1/2 这类内部编码（见导入器的提示文案）。
 */
export const RIDER_IMPORT_STATUS_TO_CODE: Readonly<Record<string, string>> = {
  在职: '1',
  离职: '2',
};
