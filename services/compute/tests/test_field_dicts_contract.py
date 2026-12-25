#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""跨语言字典契约回归（packages/shared/src/dicts/*.json）。

背景：运单/违规/IM 报表的「多键兼容取值集合」与「中英双键映射」原先散落在
NestJS（apps/api）与 Python（services/compute）两侧各抄一份，任一侧改口径、
另一侧没跟上，两个看板就对不上同一批数据。现统一收敛到
`<repo>/packages/shared/src/dicts/*.json`，两端各有一层只读派生。

本用例确保：
  1. 事实源 JSON 结构与关键值符合预期（被误改即失败）；
  2. Python 侧派生常量与 JSON 逐项一致；
  3. 各计算模块不再把候选键组硬编码回去（防止有人抄回来造成漂移）；
  4. 源码侧 JSON 与构建产物（dist）内容一致（防止「改了 JSON 忘了重建共享包」
     导致 Python 与前端读到不同口径）。
"""
import json
import os

from analytics.core import field_dicts as FD
from analytics.core.paths import ROOT

_FIELD_KEYS_PATH = os.path.join(ROOT, "packages", "shared", "src", "dicts", "field-keys.json")
_QUARK_PATH = os.path.join(ROOT, "packages", "shared", "src", "dicts", "quark-im-fields.json")


def _load(path):
    with open(path, encoding="utf-8") as f:
        return json.load(f)


def test_source_shape_and_critical_values():
    keys = _load(_FIELD_KEYS_PATH)
    assert keys["version"] == 1
    # 落库去重口径：三个 store 的候选集合内容各不相同，禁止跨口径合并。
    assert keys["deliveryStore"]["orderNoKeys"] == [
        "trackingId", "运单id", "platformTrackingId", "订单号",
        "platformMerchantSeq", "orderNo", "merchantOrderSerial",
    ]
    assert keys["deliveryStore"]["teamKeys"] == ["teamId", "站点id", "团队ID"]
    assert keys["assessmentDetailStore"]["orderNoKeys"] == [
        "trackingId", "运单id", "platformTrackingId", "订单号", "orderNo", "orderId",
    ]
    assert keys["deliveryTimeoutStore"]["orderNoKeys"] == [
        "platformTrackingId", "trackingId", "platformMerchantSeq",
        "orderNo", "订单号", "merchantOrderSerial", "运单id",
    ]
    # 计算侧口径
    assert keys["computeOrderRules"]["acceptKeys"] == ["assignAtLast", "骑手接单时间"]
    assert keys["computeOrderRules"]["excludeTypeKeys"] == {
        "reverse": ["isReverse", "是否逆向单"],
        "reassign": ["isReassign", "是否改派"],
    }
    assert keys["computeViolations"]["categories"] == {
        "投诉": "complaint",
        "差评": "bad_review",
        "餐货损": "claim",
        "取消": "cancel_liable",
    }
    assert keys["computeViolations"]["statusEstablished"] == "成立"
    assert keys["computeViolations"]["metricKeys"] == [
        "complaint", "bad_review", "claim", "cancel_liable", "early_delivered",
    ]


def test_python_loader_matches_source():
    keys = _load(_FIELD_KEYS_PATH)
    assert FD.ORDER_RIDER_ID_KEYS == tuple(keys["computeOrderRules"]["riderIdKeys"])
    assert FD.ORDER_RIDER_NAME_KEYS == tuple(keys["computeOrderRules"]["riderNameKeys"])
    assert FD.ORDER_TEAM_KEYS == tuple(keys["computeOrderRules"]["teamKeys"])
    assert FD.ORDER_CREATE_KEYS == tuple(keys["computeOrderRules"]["createKeys"])
    assert FD.ORDER_ACCEPT_KEYS == tuple(keys["computeOrderRules"]["acceptKeys"])
    assert FD.ORDER_PLATFORM_EXPECT_KEYS == tuple(
        keys["computeOrderRules"]["platformExpectKeys"]
    )
    assert FD.ORDER_DELIVER_KEYS == tuple(keys["computeOrderRules"]["deliverKeys"])
    assert FD.ORDER_OVER_EXPECT_KEYS == tuple(keys["computeOrderRules"]["overExpectKeys"])
    assert FD.ORDER_EXCLUDE_TYPE_KEYS == {
        "reverse": tuple(keys["computeOrderRules"]["excludeTypeKeys"]["reverse"]),
        "reassign": tuple(keys["computeOrderRules"]["excludeTypeKeys"]["reassign"]),
    }
    assert FD.VIOLATIONS_TEAM_ID_KEYS == tuple(keys["computeViolations"]["teamIdKeys"])
    assert FD.VIOLATIONS_CAT_KEYS == tuple(keys["computeViolations"]["catKeys"])
    assert FD.VIOLATIONS_TYPE_KEYS == tuple(keys["computeViolations"]["typeKeys"])
    assert FD.VIOLATIONS_STATUS_KEYS == tuple(keys["computeViolations"]["statusKeys"])
    assert FD.VIOLATIONS_REASON_KEYS == tuple(keys["computeViolations"]["reasonKeys"])
    assert FD.VIOLATIONS_WAYBILL_JOIN_KEYS == tuple(
        keys["computeViolations"]["waybillJoinKeys"]
    )
    assert FD.VIOLATIONS_CATEGORIES == keys["computeViolations"]["categories"]
    assert FD.VIOLATIONS_TYPE_CONTAINS == keys["computeViolations"]["typeContains"]
    assert FD.VIOLATIONS_STATUS_ESTABLISHED == keys["computeViolations"]["statusEstablished"]
    assert FD.VIOLATIONS_METRIC_KEYS == tuple(keys["computeViolations"]["metricKeys"])
    assert FD.COMPOUND_FINISH_KEYS == tuple(keys["computeCompound"]["finishKeys"])
    assert FD.COMPOUND_TYPE_KEYS == tuple(keys["computeCompound"]["typeKeys"])
    assert FD.COMPOUND_SECOND_CALL_KEYS == tuple(keys["computeCompound"]["secondCallKeys"])
    assert FD.TIMEOUT_STATE_DESC_KEYS == tuple(keys["computeTimeout"]["stateDescKeys"])
    assert FD.TIMEOUT_RIDER_ID_KEYS == tuple(keys["computeTimeout"]["riderIdKeys"])
    assert FD.TIMEOUT_RIDER_NAME_KEYS == tuple(keys["computeTimeout"]["riderNameKeys"])
    assert FD.TIMEOUT_FALSE_MARK_REASON_KEYS == tuple(
        keys["computeTimeout"]["falseMarkReasonKeys"]
    )
    assert FD.TIMEOUT_MERCHANT_NAME_KEYS == tuple(keys["computeTimeout"]["merchantNameKeys"])
    assert FD.TIMEOUT_STATE_KEYS == tuple(keys["computeTimeout"]["stateKeys"])
    assert FD.TIMEOUT_ORDER_ID_KEYS == tuple(keys["computeTimeout"]["orderIdKeys"])
    assert FD.TIMEOUT_FLOW_NO_KEYS == tuple(keys["computeTimeout"]["flowNoKeys"])
    assert FD.TIMEOUT_MERCHANT_ID_KEYS == tuple(keys["computeTimeout"]["merchantIdKeys"])
    assert FD.TIMEOUT_TEAM_NAME_KEYS == tuple(keys["computeTimeout"]["teamNameKeys"])
    assert FD.TIMEOUT_ARRIVE_KEYS == tuple(keys["computeTimeout"]["arriveKeys"])
    assert FD.TIMEOUT_PICKUP_KEYS == tuple(keys["computeTimeout"]["pickupKeys"])
    assert FD.TIMEOUT_DELIVER_AT_KEYS == tuple(keys["computeTimeout"]["deliverAtKeys"])
    assert FD.TIMEOUT_EXPECT_KEYS == tuple(keys["computeTimeout"]["expectKeys"])
    assert FD.SITE_ORDERS_NAME_KEYS == tuple(keys["computeSiteOrders"]["nameKeys"])
    assert FD.BOARD_WEATHER_LEVEL_KEYS == tuple(keys["computeBoard"]["weatherLevelKeys"])


def test_quark_im_labels_match_source():
    quark = _load(_QUARK_PATH)
    expected = dict((f["py"], f["label"]) for f in quark["fields"] if f.get("py"))
    assert FD.QUARK_IM_LABELS == expected
    assert FD.QUARK_IM_COUNT_FIELDS == tuple(
        expected[py] for py in quark["countFieldPyNames"]
    )
    # 关键中文名逐字锁定（Nest 侧落库行的键名必须一致）
    assert expected["F_DATE"] == "送达日期"
    assert expected["F_TEAM_ID"] == "站点id"
    assert expected["F_RIDER_ID"] == "骑手id"
    assert expected["F_IM_REPLY_CNT"] == "IM及时回复单量"


def test_no_hardcoded_duplicates_remain():
    """各计算模块不得再把候选键组硬编码回去（必须引用共享事实源）。"""
    targets = {
        "analytics/core/order_rules.py": [
            'RIDER_ID_KEYS = ("knightId"',
            'TEAM_KEYS = ("teamId"',
            'CREATE_KEYS = ("trackingCreatedAt"',
            'ACCEPT_KEYS = ("assignAtLast"',
            'PLATFORM_EXPECT_KEYS = ("logisticsPredictDeliveryAt"',
            'DELIVER_KEYS = ("completeAt"',
        ],
        "analytics/domains/assessment/violations.py": [
            'CATEGORIES = {',
            'TYPE_CONTAINS = {',
            'STATUS_ESTABLISHED = "',
            'METRIC_KEYS = ("complaint"',
            'TEAM_ID_KEYS = ("',
            'WAYBILL_JOIN_KEYS = ("',
        ],
        "analytics/domains/assessment/compound.py": [
            'FINISH_KEYS = ("',
            'TYPE_KEYS = ("deliverTypeName"',
            'SECOND_CALL_KEYS = ("',
        ],
        "analytics/domains/delivery_timeout/timeout.py": [
            'STATE_DESC_KEYS = ("',
            'RIDER_ID_KEYS = ("knightId"',
            'ORDER_ID_KEYS = ("',
            'FLOW_NO_KEYS = ("',
            'MERCHANT_ID_KEYS = ("',
            'TEAM_NAME_KEYS = ("',
            'ARRIVE_KEYS = ("',
            'PICKUP_KEYS = ("',
            'DELIVER_AT_KEYS = ("',
            'EXPECT_KEYS = ("',
        ],
        "analytics/domains/standard/site_orders.py": ['NAME_KEYS = ("teamName"'],
        "analytics/domains/assessment/board.py": ['WEATHER_LEVEL_KEYS = ("'],
        "analytics/core/im_source.py": ['F_DATE = "送达日期"'],
    }
    for rel, forbidden in targets.items():
        path = os.path.join(ROOT, "services", "compute", rel)
        src = open(path, encoding="utf-8").read()
        for frag in forbidden:
            assert frag not in src, "%s 仍硬编码 %r，应改为引用共享字典" % (rel, frag)


def test_source_and_built_dicts_are_identical():
    """源码侧 JSON 与共享包构建产物（dist）必须一致，否则各端读到不同口径。"""
    dist_dirs = [
        os.path.join(ROOT, "packages", "shared", "dist", "cjs", "dicts"),
        os.path.join(ROOT, "packages", "shared", "dist", "esm", "dicts"),
    ]
    src_dir = os.path.join(ROOT, "packages", "shared", "src", "dicts")
    checked = 0
    for name in ("field-keys.json", "quark-im-fields.json"):
        src_path = os.path.join(src_dir, name)
        if not os.path.isfile(src_path):
            continue
        for d in dist_dirs:
            dist_path = os.path.join(d, name)
            if not os.path.isfile(dist_path):
                continue
            assert _load(dist_path) == _load(src_path), (
                "%s 与共享包构建产物不一致：请重新执行 pnpm --filter @aeolus/shared build" % name
            )
            checked += 1
    assert checked > 0, "未找到共享字典构建产物，无法校验 src/dist 一致性"
