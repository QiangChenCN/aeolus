#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""跨语言字典契约（Python 计算侧读取器）。

与 apps/api（NestJS）、apps/web（Vue）共用同一份事实源：
    <repo>/packages/shared/src/dicts/*.json
该目录是 TS 侧的派生层所在（packages/shared/src/dicts/*.ts 从同一份 JSON 派生常量），
Python 侧本模块同样只做「读 JSON → 派生只读常量」，不含任何新增字面量。

查找顺序（先到先用）：
    1. 环境变量 AEOLUS_SHARED_DICTS_DIR（显式覆盖，便于临时排查）
    2. <repo>/packages/shared/src/dicts        —— 源码侧事实源（本地开发 / 仓库内）
    3. <repo>/packages/shared/dist/cjs/dicts  —— 构建产物（服务器只同步 dist）
    4. <repo>/packages/shared/dist/esm/dicts

服务器上 `packages/shared/src/` 来自最初的 git clone（不随 CI 更新），故 CI 额外
同步了 `packages/shared/src/dicts/`；在 CI 改动生效前，2 缺失时会自动回落到 3。

约定：本模块只做「读文件 + 派生只读索引」，任何常量增删都应改 JSON 契约本身，
而不是在这里补硬编码。文件缺失会显式抛错（不静默返回空字典），避免口径悄悄变空。
"""
import json as _json
import os as _os

from analytics.core.paths import ROOT

_ENV_DIR = "AEOLUS_SHARED_DICTS_DIR"

_DICT_DIRS = (
    _os.path.join(ROOT, "packages", "shared", "src", "dicts"),
    _os.path.join(ROOT, "packages", "shared", "dist", "cjs", "dicts"),
    _os.path.join(ROOT, "packages", "shared", "dist", "esm", "dicts"),
)


def _candidate_dirs():
    """候选字典目录（环境变量优先）。"""
    dirs = []
    env = _os.environ.get(_ENV_DIR)
    if env:
        dirs.append(env)
    dirs.extend(_DICT_DIRS)
    return dirs


def _load_json(name):
    """读取字典事实源 JSON；找不到即抛错（不静默降级）。"""
    tried = []
    for d in _candidate_dirs():
        p = _os.path.join(d, name)
        if _os.path.isfile(p):
            with open(p, "r", encoding="utf-8") as f:
                return _json.load(f)
        tried.append(p)
    raise FileNotFoundError(
        "共享字典事实源缺失：%s；已尝试：%s" % (name, " | ".join(tried))
    )


def _keys(group, name):
    """取某个口径下的候选键组（tuple，顺序即取数优先级）。"""
    return tuple(_FIELD_KEYS[group][name])


_FIELD_KEYS = _load_json("field-keys.json")
_QUARK_IM = _load_json("quark-im-fields.json")


# ═══════════════ 标准达成看板：有效单口径（analytics/core/order_rules.py）═══════════════
ORDER_RIDER_ID_KEYS = _keys("computeOrderRules", "riderIdKeys")
ORDER_RIDER_NAME_KEYS = _keys("computeOrderRules", "riderNameKeys")
ORDER_TEAM_KEYS = _keys("computeOrderRules", "teamKeys")
ORDER_CREATE_KEYS = _keys("computeOrderRules", "createKeys")
ORDER_ACCEPT_KEYS = _keys("computeOrderRules", "acceptKeys")
ORDER_PLATFORM_EXPECT_KEYS = _keys("computeOrderRules", "platformExpectKeys")
ORDER_DELIVER_KEYS = _keys("computeOrderRules", "deliverKeys")
ORDER_OVER_EXPECT_KEYS = _keys("computeOrderRules", "overExpectKeys")
ORDER_EXCLUDE_TYPE_KEYS = {
    "reverse": tuple(_FIELD_KEYS["computeOrderRules"]["excludeTypeKeys"]["reverse"]),
    "reassign": tuple(_FIELD_KEYS["computeOrderRules"]["excludeTypeKeys"]["reassign"]),
}

# ═══════════════ 考核看板：违规明细（analytics/domains/assessment/violations.py）═══════════════
VIOLATIONS_TEAM_ID_KEYS = _keys("computeViolations", "teamIdKeys")
VIOLATIONS_CAT_KEYS = _keys("computeViolations", "catKeys")
VIOLATIONS_TYPE_KEYS = _keys("computeViolations", "typeKeys")
VIOLATIONS_STATUS_KEYS = _keys("computeViolations", "statusKeys")
VIOLATIONS_REASON_KEYS = _keys("computeViolations", "reasonKeys")
VIOLATIONS_WAYBILL_JOIN_KEYS = _keys("computeViolations", "waybillJoinKeys")
VIOLATIONS_CATEGORIES = dict(_FIELD_KEYS["computeViolations"]["categories"])
VIOLATIONS_TYPE_CONTAINS = dict(_FIELD_KEYS["computeViolations"]["typeContains"])
VIOLATIONS_STATUS_ESTABLISHED = _FIELD_KEYS["computeViolations"]["statusEstablished"]
# 虚假报备商户出餐慢取消：违规类型子串 + 违规原因子串（业务确认口径；仅计算侧使用）
VIOLATIONS_FALSE_REPORT_TYPE_SUB = _FIELD_KEYS["computeViolations"]["falseReportTypeSub"]
VIOLATIONS_FALSE_REPORT_REASON_SUB = _FIELD_KEYS["computeViolations"]["falseReportReasonSub"]
VIOLATIONS_METRIC_KEYS = _keys("computeViolations", "metricKeys")

# ═══════════════ 考核看板：复合超时（analytics/domains/assessment/compound.py）═══════════════
COMPOUND_FINISH_KEYS = _keys("computeCompound", "finishKeys")
COMPOUND_TYPE_KEYS = _keys("computeCompound", "typeKeys")
COMPOUND_SECOND_CALL_KEYS = _keys("computeCompound", "secondCallKeys")

# ═══════════════ 配送超时看板（analytics/domains/delivery_timeout/timeout.py）═══════════════
TIMEOUT_STATE_DESC_KEYS = _keys("computeTimeout", "stateDescKeys")
TIMEOUT_RIDER_ID_KEYS = _keys("computeTimeout", "riderIdKeys")
TIMEOUT_RIDER_NAME_KEYS = _keys("computeTimeout", "riderNameKeys")
TIMEOUT_FALSE_MARK_REASON_KEYS = _keys("computeTimeout", "falseMarkReasonKeys")
TIMEOUT_MERCHANT_NAME_KEYS = _keys("computeTimeout", "merchantNameKeys")
TIMEOUT_STATE_KEYS = _keys("computeTimeout", "stateKeys")
TIMEOUT_ORDER_ID_KEYS = _keys("computeTimeout", "orderIdKeys")
TIMEOUT_FLOW_NO_KEYS = _keys("computeTimeout", "flowNoKeys")
TIMEOUT_MERCHANT_ID_KEYS = _keys("computeTimeout", "merchantIdKeys")
TIMEOUT_TEAM_NAME_KEYS = _keys("computeTimeout", "teamNameKeys")
TIMEOUT_ARRIVE_KEYS = _keys("computeTimeout", "arriveKeys")
TIMEOUT_PICKUP_KEYS = _keys("computeTimeout", "pickupKeys")
TIMEOUT_DELIVER_AT_KEYS = _keys("computeTimeout", "deliverAtKeys")
TIMEOUT_EXPECT_KEYS = _keys("computeTimeout", "expectKeys")

# ═══════════════ 标准达成：站点维度（analytics/domains/standard/site_orders.py）═══════════════
SITE_ORDERS_NAME_KEYS = _keys("computeSiteOrders", "nameKeys")

# ═══════════════ 考核看板：天气等级（analytics/domains/assessment/board.py）═══════════════
BOARD_WEATHER_LEVEL_KEYS = _keys("computeBoard", "weatherLevelKeys")

# ═══════════════ Quark/FBI 报表 473269 字段中文名（analytics/core/im_source.py）═══════════════
# 「Python 常量名 → 中文列名」：与 Nest 侧 packages/shared/src/dicts/quark-im.ts 同源，
# 保证两端落库行的键名逐字一致。
QUARK_IM_LABELS = dict(
    (f["py"], f["label"]) for f in _QUARK_IM["fields"] if f.get("py")
)

# 可跨行求和的计数字段（跨行平均无意义，两个比率是派生量）。
QUARK_IM_COUNT_FIELDS = tuple(
    QUARK_IM_LABELS[py] for py in _QUARK_IM["countFieldPyNames"]
)
