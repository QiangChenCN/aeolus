/**
 * 排班导出 xlsx 的表头字典 —— 全项目唯一事实源（@aeolus/shared）。
 *
 * 上游「排班统计」sheet 的表头是中文，调用方侧解析器（apps/api 的
 * common/schedule-xlsx-parse.ts）按这些表头定位列，并归一成英文键。
 * 表头字面量原先散在解析器里，这里集中定义，解析器与前端展示共用同一份口径。
 */

/** 排班统计 sheet 名关键字（上游 sheet 名带日期前缀，如「2026-11-22至…排班统计」）。 */
export const SCHEDULE_SHEET_NAME_HINT = '排班统计';

/** 表头定位用的锚点列（用于找到表头行）。 */
export const SCHEDULE_ANCHOR_HEADER = '时段';

/** 排班统计列：中文表头 → 英文键（解析器归一后的行字段名）。 */
export const SCHEDULE_HEADERS: Readonly<Record<string, string>> = {
  团队id: 'team_id',
  团队名称: 'team_name',
  日期: 'date',
  站点人数: 'team_size',
  时段: 'period',
  应排人数: 'required',
  排班人数: 'scheduled',
  预估单量: 'predict_order',
};

/** 缺任一列即视为表头不合法（必须抛错，不静默返回空看板）。 */
export const SCHEDULE_REQUIRED_HEADERS: readonly string[] = [
  '团队id',
  '团队名称',
  '日期',
  '时段',
  '应排人数',
  '排班人数',
];

/** 「休息」时段的行保留在结果里但不进前端时段列（应排人数为 0）。 */
export const SCHEDULE_REST_PERIOD = '休息';
