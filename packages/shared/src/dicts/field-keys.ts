/**
 * 全项目「多键兼容取值」集合（@aeolus/shared）—— TS 侧派生层。
 *
 * 事实源是同目录的 `field-keys.json`（跨语言唯一事实源，Python 计算侧读同一份文件，
 * 见 services/compute/analytics/core/field_dicts.py）。本文件只做「读 JSON → 导出带类型的常量」，
 * 不含任何新增字面量；改口径一律改 JSON。
 *
 * 为什么要「一组候选键」：上游同一语义字段在不同接口 / 不同批次里会以中文键或英文键出现
 * （如运单号可能是 trackingId / 运单id / platformTrackingId），落库去重与统计口径都必须
 * 按固定顺序取第一个非空值。
 *
 * ⚠ 不同调用方的候选集合**内容不同**，必须按口径分组保留，禁止跨口径合并 ——
 * 合并会改变落库去重键，导致重复行 / 漏行。各组含义：
 *   · deliveryStore        运单实时表落库去重键（apps/api delivery-store.service.ts）
 *   · assessmentDetailStore 考核明细落库口径
 *   · deliveryTimeoutStore 超时单落库口径
 *   · standardBroadcast    标准播报取数键
 *   · compute*             Python 计算侧取数键（口径见 JSON 内 $comment）
 */

/** JSON 事实源的结构（字段名与 JSON 内键一一对应）。 */
interface FieldKeysJson {
  deliveryStore: { orderNoKeys: string[]; teamKeys: string[] };
  assessmentDetailStore: { orderNoKeys: string[]; teamKeys: string[] };
  deliveryTimeoutStore: { orderNoKeys: string[]; teamKeys: string[] };
  standardBroadcast: {
    riderIdKeys: string[];
    riderNameKeys: string[];
    teamKeys: string[];
    acceptKeys: string[];
    createKeys: string[];
  };
  computeOrderRules: {
    riderIdKeys: string[];
    riderNameKeys: string[];
    teamKeys: string[];
    createKeys: string[];
    acceptKeys: string[];
    platformExpectKeys: string[];
    deliverKeys: string[];
    overExpectKeys: string[];
    excludeTypeKeys: { reverse: string[]; reassign: string[] };
  };
  computeViolations: {
    teamIdKeys: string[];
    catKeys: string[];
    typeKeys: string[];
    statusKeys: string[];
    reasonKeys: string[];
    waybillJoinKeys: string[];
    categories: Record<string, string>;
    typeContains: Record<string, string>;
    statusEstablished: string;
    metricKeys: string[];
  };
  computeCompound: {
    finishKeys: string[];
    typeKeys: string[];
    secondCallKeys: string[];
  };
  computeTimeout: {
    stateDescKeys: string[];
    riderIdKeys: string[];
    riderNameKeys: string[];
    falseMarkReasonKeys: string[];
    merchantNameKeys: string[];
    stateKeys: string[];
    orderIdKeys: string[];
    flowNoKeys: string[];
    merchantIdKeys: string[];
    teamNameKeys: string[];
    arriveKeys: string[];
    pickupKeys: string[];
    deliverAtKeys: string[];
    expectKeys: string[];
  };
  computeSiteOrders: { nameKeys: string[] };
  computeBoard: { weatherLevelKeys: string[] };
}

// eslint-disable-next-line @typescript-eslint/no-var-requires
import raw from './field-keys.json';

const K = raw as unknown as FieldKeysJson;

/** 运单实时表：运单号候选键（落库去重键 `UNIQUE(stat_date, order_no)` 的取值来源）。 */
export const DELIVERY_STORE_ORDER_NO_KEYS: readonly string[] = K.deliveryStore.orderNoKeys;
/** 运单实时表：站点 id 候选键。 */
export const DELIVERY_STORE_TEAM_KEYS: readonly string[] = K.deliveryStore.teamKeys;

/** 考核明细表：运单号候选键。 */
export const ASSESSMENT_DETAIL_ORDER_NO_KEYS: readonly string[] =
  K.assessmentDetailStore.orderNoKeys;
/** 考核明细表：站点 id 候选键。 */
export const ASSESSMENT_DETAIL_TEAM_KEYS: readonly string[] =
  K.assessmentDetailStore.teamKeys;

/** 超时单表：运单号候选键。 */
export const DELIVERY_TIMEOUT_ORDER_NO_KEYS: readonly string[] =
  K.deliveryTimeoutStore.orderNoKeys;
/** 超时单表：站点 id 候选键。 */
export const DELIVERY_TIMEOUT_TEAM_KEYS: readonly string[] = K.deliveryTimeoutStore.teamKeys;

/** 标准播报：骑手 id 候选键。 */
export const BROADCAST_RIDER_ID_KEYS: readonly string[] = K.standardBroadcast.riderIdKeys;
/** 标准播报：骑手姓名候选键。 */
export const BROADCAST_RIDER_NAME_KEYS: readonly string[] = K.standardBroadcast.riderNameKeys;
/** 标准播报：站点 id 候选键。 */
export const BROADCAST_TEAM_KEYS: readonly string[] = K.standardBroadcast.teamKeys;
/** 标准播报：骑手接单时间候选键。 */
export const BROADCAST_ACCEPT_KEYS: readonly string[] = K.standardBroadcast.acceptKeys;
/** 标准播报：运单创建时间候选键。 */
export const BROADCAST_CREATE_KEYS: readonly string[] = K.standardBroadcast.createKeys;

/** 计算侧（order_rules）：骑手 id 候选键。 */
export const COMPUTE_RIDER_ID_KEYS: readonly string[] = K.computeOrderRules.riderIdKeys;
/** 计算侧（order_rules）：骑手姓名候选键。 */
export const COMPUTE_RIDER_NAME_KEYS: readonly string[] = K.computeOrderRules.riderNameKeys;
/** 计算侧（order_rules）：站点 id 候选键。 */
export const COMPUTE_TEAM_KEYS: readonly string[] = K.computeOrderRules.teamKeys;
/** 计算侧（order_rules）：运单创建时间候选键。 */
export const COMPUTE_CREATE_KEYS: readonly string[] = K.computeOrderRules.createKeys;
/** 计算侧（order_rules）：骑手接单时间候选键（订单日期归属以此为准）。 */
export const COMPUTE_ACCEPT_KEYS: readonly string[] = K.computeOrderRules.acceptKeys;
/** 计算侧（order_rules）：平台期望时间候选键。 */
export const COMPUTE_PLATFORM_EXPECT_KEYS: readonly string[] =
  K.computeOrderRules.platformExpectKeys;
/** 计算侧（order_rules）：骑手送达时间候选键。 */
export const COMPUTE_DELIVER_KEYS: readonly string[] = K.computeOrderRules.deliverKeys;
/** 计算侧（order_rules）：超平台期望送达时长候选键。 */
export const COMPUTE_OVER_EXPECT_KEYS: readonly string[] = K.computeOrderRules.overExpectKeys;
/** 计算侧（order_rules）：逆向单判定键。 */
export const COMPUTE_EXCLUDE_REVERSE_KEYS: readonly string[] =
  K.computeOrderRules.excludeTypeKeys.reverse;
/** 计算侧（order_rules）：改派单判定键。 */
export const COMPUTE_EXCLUDE_REASSIGN_KEYS: readonly string[] =
  K.computeOrderRules.excludeTypeKeys.reassign;

/** 计算侧（violations）：团队 id 候选键。 */
export const VIOLATIONS_TEAM_ID_KEYS: readonly string[] = K.computeViolations.teamIdKeys;
/** 计算侧（violations）：违规分类候选键。 */
export const VIOLATIONS_CAT_KEYS: readonly string[] = K.computeViolations.catKeys;
/** 计算侧（violations）：违规类型候选键。 */
export const VIOLATIONS_TYPE_KEYS: readonly string[] = K.computeViolations.typeKeys;
/** 计算侧（violations）：违规状态候选键。 */
export const VIOLATIONS_STATUS_KEYS: readonly string[] = K.computeViolations.statusKeys;
/** 计算侧（violations）：违规原因候选键。 */
export const VIOLATIONS_REASON_KEYS: readonly string[] = K.computeViolations.reasonKeys;
/** 计算侧（violations）：与运单明细 JOIN 用的运单标识候选键。 */
export const VIOLATIONS_WAYBILL_JOIN_KEYS: readonly string[] =
  K.computeViolations.waybillJoinKeys;
/** 计算侧（violations）：指标键 ← CSV「违规分类」原始名（精确相等）。 */
export const VIOLATIONS_CATEGORIES: Readonly<Record<string, string>> =
  K.computeViolations.categories;
/** 计算侧（violations）：指标键 ← CSV「违规类型」原始名的子串。 */
export const VIOLATIONS_TYPE_CONTAINS: Readonly<Record<string, string>> =
  K.computeViolations.typeContains;
/** 计算侧（violations）：成立状态中文值。 */
export const VIOLATIONS_STATUS_ESTABLISHED: string = K.computeViolations.statusEstablished;
/** 计算侧（violations）：可统计的指标键（顺序即前端展示顺序）。 */
export const VIOLATIONS_METRIC_KEYS: readonly string[] = K.computeViolations.metricKeys;

/** 计算侧（compound）：终态时间候选键。 */
export const COMPOUND_FINISH_KEYS: readonly string[] = K.computeCompound.finishKeys;
/** 计算侧（compound）：运单类型候选键。 */
export const COMPOUND_TYPE_KEYS: readonly string[] = K.computeCompound.typeKeys;
/** 计算侧（compound）：二呼单候选键。 */
export const COMPOUND_SECOND_CALL_KEYS: readonly string[] = K.computeCompound.secondCallKeys;

/** 计算侧（delivery_timeout）：状态描述候选键。 */
export const TIMEOUT_STATE_DESC_KEYS: readonly string[] = K.computeTimeout.stateDescKeys;
/** 计算侧（delivery_timeout）：骑手 id 候选键。 */
export const TIMEOUT_RIDER_ID_KEYS: readonly string[] = K.computeTimeout.riderIdKeys;
/** 计算侧（delivery_timeout）：骑手姓名候选键。 */
export const TIMEOUT_RIDER_NAME_KEYS: readonly string[] = K.computeTimeout.riderNameKeys;
/** 计算侧（delivery_timeout）：虚假标记项候选键。 */
export const TIMEOUT_FALSE_MARK_REASON_KEYS: readonly string[] =
  K.computeTimeout.falseMarkReasonKeys;
/** 计算侧（delivery_timeout）：商户名候选键。 */
export const TIMEOUT_MERCHANT_NAME_KEYS: readonly string[] = K.computeTimeout.merchantNameKeys;
/** 计算侧（delivery_timeout）：订单状态候选键。 */
export const TIMEOUT_STATE_KEYS: readonly string[] = K.computeTimeout.stateKeys;
/** 计算侧（delivery_timeout）：运单 id 候选键。 */
export const TIMEOUT_ORDER_ID_KEYS: readonly string[] = K.computeTimeout.orderIdKeys;
/** 计算侧（delivery_timeout）：商家订单流水号候选键。 */
export const TIMEOUT_FLOW_NO_KEYS: readonly string[] = K.computeTimeout.flowNoKeys;
/** 计算侧（delivery_timeout）：商家 id 候选键。 */
export const TIMEOUT_MERCHANT_ID_KEYS: readonly string[] = K.computeTimeout.merchantIdKeys;
/** 计算侧（delivery_timeout）：站点名称候选键。 */
export const TIMEOUT_TEAM_NAME_KEYS: readonly string[] = K.computeTimeout.teamNameKeys;
/** 计算侧（delivery_timeout）：到店时间候选键。 */
export const TIMEOUT_ARRIVE_KEYS: readonly string[] = K.computeTimeout.arriveKeys;
/** 计算侧（delivery_timeout）：取餐时间候选键。 */
export const TIMEOUT_PICKUP_KEYS: readonly string[] = K.computeTimeout.pickupKeys;
/** 计算侧（delivery_timeout）：送达时间候选键。 */
export const TIMEOUT_DELIVER_AT_KEYS: readonly string[] = K.computeTimeout.deliverAtKeys;
/** 计算侧（delivery_timeout）：平台期望时间候选键。 */
export const TIMEOUT_EXPECT_KEYS: readonly string[] = K.computeTimeout.expectKeys;

/** 计算侧（site_orders）：站点名称候选键。 */
export const SITE_ORDERS_NAME_KEYS: readonly string[] = K.computeSiteOrders.nameKeys;
/** 计算侧（assessment board）：天气等级候选键。 */
export const BOARD_WEATHER_LEVEL_KEYS: readonly string[] = K.computeBoard.weatherLevelKeys;

/**
 * 多键兼容取值：返回第一个存在且非空的键的值（与 Python 侧 order_val 同语义）。
 * 找不到时返回 undefined。
 */
export function pickByKeys(
  row: Record<string, unknown> | null | undefined,
  keys: readonly string[],
): unknown {
  if (!row) return undefined;
  for (const k of keys) {
    const v = row[k];
    if (v !== undefined && v !== null && v !== '') return v;
  }
  return undefined;
}
