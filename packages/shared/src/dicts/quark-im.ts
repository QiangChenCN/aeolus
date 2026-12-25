/**
 * Quark/FBI 报表 473269（电联 & IM 回复报表）字段表 —— TS 侧派生层。
 *
 * 事实源是同目录 `quark-im-fields.json`（跨语言唯一事实源，Python 计算侧读同一份文件，
 * 见 services/compute/analytics/core/field_dicts.py）。本文件只做「读 JSON → 导出常量」，
 * 不含任何新增字面量。
 *
 * 这份表是「请求构造」（连接器拼 params 的 guids / fieldType）与「响应解析」
 * （调用方侧 guid → 中文列名）共同依赖的协议事实源，放在共享包里让两端共用同一份，
 * 避免两处各抄一遍。
 *
 * 字段顺序依据 FBI 报表字段配置（12 行维度 + 1 透视列头 + 7 指标），
 * 与看板导出的中文表头顺序一致；行维度/指标的中文按字段配置位置推断。
 */

import QUARK_IM from './quark-im-fields.json';

/** 报表字段 GUID（行头 12 + 透视列头 __pivotsigma__ + 指标 7 = 20）。 */
export const CONTACT_IM_FIELD_GUIDS: readonly string[] = QUARK_IM.fields.map((f) => f.guid);

/** 字段类型映射（行头 / 透视列头 / 指标），与报表页 fieldType 配置一一对应。 */
export const CONTACT_IM_FIELD_TYPE_MAP: Readonly<Record<string, string>> = Object.fromEntries(
  QUARK_IM.fields.map((f) => [f.guid, f.type]),
);

/** 字段 GUID → 中文名（与 FBI 报表字段一一对应）。 */
export const CONTACT_IM_FIELD_LABELS: Readonly<Record<string, string>> = Object.fromEntries(
  QUARK_IM.fields.map((f) => [f.guid, f.label]),
);

/** 行头 / 指标的 GUID 序列（按报表字段配置顺序，用作响应缺 guid 时的位置兜底）。 */
export const CONTACT_IM_ROW_HEADER_GUIDS: readonly string[] = CONTACT_IM_FIELD_GUIDS.filter(
  (g) => CONTACT_IM_FIELD_TYPE_MAP[g] === 'rowHeader',
);
export const CONTACT_IM_INDICATOR_GUIDS: readonly string[] = CONTACT_IM_FIELD_GUIDS.filter(
  (g) => CONTACT_IM_FIELD_TYPE_MAP[g] === 'indicator',
);

/** Python 侧字段常量名 → 中文名（如 F_DATE → 送达日期），供两端对齐同一批中文字段名。 */
export const CONTACT_IM_PY_LABELS: Readonly<Record<string, string>> = Object.fromEntries(
  QUARK_IM.fields.filter((f) => f.py).map((f) => [f.py, f.label]),
);

/** 可跨行求和的计数字段（Python 常量名顺序，与计算侧 COUNT_FIELDS 一致）。 */
export const CONTACT_IM_COUNT_PY_NAMES: readonly string[] = QUARK_IM.countFieldPyNames;

/** 指标字段的中文名（7 个，顺序即报表字段配置顺序）。 */
export const CONTACT_IM_INDICATOR_LABELS: readonly string[] = QUARK_IM.fields
  .filter((f) => f.type === 'indicator')
  .map((f) => f.label);

/** 计数类指标的中文名（落盘取整；比率类不在其中）。 */
export const CONTACT_IM_COUNT_LABELS: readonly string[] = QUARK_IM.countFieldPyNames.map(
  (py) => QUARK_IM.fields.find((f) => f.py === py)!.label,
);

/** 比率类指标的中文名（报表给 0~1 小数，落盘换算成百分数）。 */
export const CONTACT_IM_RATE_LABELS: readonly string[] = QUARK_IM.fields
  .filter((f) => f.type === 'indicator' && /_RATE$/.test(f.py))
  .map((f) => f.label);

/**
 * 扁平行必须出现的维度键（缺失说明透视表解析形态与预期不符，直接失败而非落脏数据）。
 * 取自行维度里的「站点id」「骑手id」两项。
 */
export const CONTACT_IM_REQUIRED_DIMS: readonly string[] = [
  QUARK_IM.fields.find((f) => f.py === 'F_TEAM_ID')!.label,
  QUARK_IM.fields.find((f) => f.py === 'F_RIDER_ID')!.label,
];
