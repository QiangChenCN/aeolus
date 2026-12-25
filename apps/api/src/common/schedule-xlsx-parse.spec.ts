import * as XLSX from 'xlsx';
import { parseScheduleXlsx } from './schedule-xlsx-parse.js';

function xlsxOf(rows: unknown[][]): Buffer {
  const wb = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(wb, XLSX.utils.aoa_to_sheet(rows), '2026-12-26至2026-12-26排班统计');
  return Buffer.from(XLSX.write(wb, { type: 'buffer', bookType: 'xlsx' }));
}

/**
 * 回归：SCHEDULE_HEADERS 是「xlsx 中文表头 → 归一英文键」，列定位必须用中文表头。
 * 2026-12-25 误用 SCHEDULE_HEADERS['团队id']（值 team_id）去匹配中文表头，
 * 导致预排班所有导出都报「缺少必需列」。
 */
describe('parseScheduleXlsx —— 中文表头定位', () => {
  it('按中文表头解析出站×日×时段行，休息行 rate 为 null', () => {
    const buf = xlsxOf([
      ['团队id', '团队名称', '日期', '站点人数', '时段', '应排人数', '排班人数', '预估单量'],
      [917521136, '东莞市长安万科站-UB', '2026-12-26', '226', '休息', '0.0', '114', '0.0'],
      [917521136, '东莞市长安万科站-UB', '2026-12-26', '226', '凌晨1', '9.0', '11', '99.0'],
    ]);
    const r = parseScheduleXlsx(buf, 'https://example.com/sched.xlsx');
    expect(r.periods).toEqual(['凌晨1']);
    expect(r.rows).toEqual([
      {
        team_id: '917521136',
        team_name: '东莞市长安万科站-UB',
        date: '2026-12-26',
        team_size: 226,
        period: '休息',
        required: 0,
        scheduled: 114,
        predict_order: 0,
        rate: null,
      },
      {
        team_id: '917521136',
        team_name: '东莞市长安万科站-UB',
        date: '2026-12-26',
        team_size: 226,
        period: '凌晨1',
        required: 9,
        scheduled: 11,
        predict_order: 99,
        rate: 122.2,
      },
    ]);
  });

  it('缺少必需列时抛错，不静默返回空看板', () => {
    const buf = xlsxOf([
      ['团队id', '团队名称', '日期', '时段'],
      [917521136, '东莞市长安万科站-UB', '2026-12-26', '凌晨1'],
    ]);
    expect(() => parseScheduleXlsx(buf, 'https://example.com/sched.xlsx')).toThrow('缺少必需列');
  });
});
