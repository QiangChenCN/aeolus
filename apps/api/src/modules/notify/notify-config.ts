/**
 * 通知相关业务配置（目标群名、团队→站点映射、负责人配置类型）。
 *
 * 站点→负责人映射与姓名→钉钉ID 解析已分别由组织架构页与钉钉ID 取数基座维护，
 * 本文件不再保存任何硬编码的站长名单或 openDingTalkId。
 */

/** 生产目标群（群名，由 dingtalk 模块按名解析 openConversationId）。 */
export const PRODUCTION_GROUP_NAME = '站点日常管理通知群';

/** 不满意单申诉提醒的默认目标群（按群名运行时解析）。 */
export const APPEAL_GROUP_NAME = '德佑-不满意&电联整改群';

/** 团队名称(风神/CSV) -> 站点简称。 */
export const TEAM_TO_STATION: Record<string, string> = {
  '东莞市黄江镇站-UB': '黄江',
  '东莞市长安万科站-UB': '万科',
  '东莞市大岭山大学城站-UB': '大岭山大学城',
};

// ── 站点负责人运行时配置（station-managers.service 落盘 / UI 维护）──

export interface StationManagerEntry {
  /** 负责人姓名（须与钉钉显示名一致，用于展示与按姓名引用）。 */
  name: string;
  /** 手机号（可空，仅信息展示）。 */
  mobile?: string;
  /** 职位（可空，仅信息展示）。 */
  title?: string;
  /** 钉钉 openDingTalkId（@ 占位符用的真实 ID）。 */
  open_id: string;
}

export interface StationEntry {
  /** 站点ID（业务系统站点标识，可空；匹配时也参与）。 */
  station_id?: string;
  /** 站点名称（全称，如 东莞市黄江镇站-UB）。 */
  station_name?: string;
  /** 站点简称（如 黄江）。 */
  name: string;
  /** 站点地址（可空，仅信息展示）。 */
  address?: string;
  /** 团队名别名（兼容旧数据；站点名称会自动并入匹配）。 */
  teams?: string[];
  /** 该站点负责人姓名列表（须存在于 managers 中）。 */
  managers: string[];
}

export interface StationManagersCfg {
  managers: StationManagerEntry[];
  stations: StationEntry[];
}

/** 团队名称 -> 站点简称（找不到返回 `未匹配:<team>`，与旧 Python 一致）。 */
export function teamToStation(team: string): string {
  return TEAM_TO_STATION[(team || '').trim()] || `未匹配:${team}`;
}
