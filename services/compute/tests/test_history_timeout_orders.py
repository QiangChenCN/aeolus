#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""单项考核·超时：历史 T8 明细的口径与分页回归。"""
import json

from analytics.domains.delivery_timeout import history_orders as HO
from analytics.domains.delivery_timeout import timeout as TO


class _Handler:
    def __init__(self, scope="*"):
        self._scope = scope
        self.result = None
        self.code = 200

    def _visible_ids(self):
        return None if self._scope == "*" else set(self._scope)

    def _json(self, obj, code=200):
        self.result = obj
        self.code = code


def _order(over_hms, state="配送成功", **extra):
    o = {
        "stateDesc": state,
        "overPlatfromExpecteTime": over_hms,
        "trackingId": "T1",
        "knightId": "K1",
        "knightName": "张三",
        "teamId": "S1",
        "teamName": "示例站",
    }
    o.update(extra)
    return o


def test_build_history_order_detail_uses_t8_rule():
    assert HO.TO.build_history_order_detail(_order("00:07:59"), "2026-12-20", "S1") is None
    assert HO.TO.build_history_order_detail(_order("00:08:00"), "2026-12-20", "S1") is None
    over = HO.TO.build_history_order_detail(_order("00:10:00", state="配送失败"), "2026-12-20", "S1")
    assert over is None
    # 8 分钟整不算超时（> 8 分钟才算），8 分 01 秒即计入
    assert HO.TO.build_history_order_detail(_order("00:08:01"), "2026-12-20", "S1") is not None
    det = HO.TO.build_history_order_detail(
        _order("00:10:00", logisticsPredictDeliveryAt=1794584572000, completeAt=1794584572000 + 600000),
        "2026-12-20", "S1",
    )
    assert det["stat_date"] == "2026-12-20"
    assert det["team_id"] == "S1"
    assert det["team_name"] == "示例站"
    assert det["over_min"] == 10.0
    assert det["severity"] == TO.BUCKET_LIGHT
    assert det["compound_overtime_sec"] == 120.0


def test_sorted_rows_numeric_null_last():
    rows = [{"over_min": None}, {"over_min": 12.0}, {"over_min": 30.0}]
    assert [r["over_min"] for r in HO._sorted_rows(rows, "over_min", "desc")] == [30.0, 12.0, None]
    assert [r["over_min"] for r in HO._sorted_rows(rows, "over_min", "asc")] == [12.0, 30.0, None]


def test_handler_validation_and_scope(monkeypatch):
    monkeypatch.setattr(HO, "_latest_stamp", lambda: (0, 0))
    h = _Handler()
    HO.get_history_timeout_orders(h, {"start": ["not-a-date"]})
    assert h.code == 400
    HO.get_history_timeout_orders(h, {"start": ["2026-12-21"], "end": ["2026-12-20"]})
    assert h.code == 400
    h = _Handler("S1")
    HO.get_history_timeout_orders(h, {"team": ["S2"]})
    assert h.code == 403
    assert h.result["code"] == "DATA_SCOPE_DENIED"


def test_handler_pagination_and_t8_filter(monkeypatch):
    rows = [
        ("2026-12-20", "S1", json.dumps(_order("00:09:00", trackingId="A"))),
        ("2026-12-20", "S1", json.dumps(_order("00:05:00", trackingId="B"))),
        ("2026-10-01", "S2", json.dumps(_order("00:20:00", trackingId="C"))),
    ]
    overview = [("S1", 2), ("S2", 1)]

    class _Cur:
        def __enter__(self):
            return self
        def __exit__(self, *args):
            return False
        def execute(self, sql, params=None):
            self.sql = sql
        def fetchall(self):
            return overview if "GROUP BY" in self.sql else rows

    class _Con:
        def cursor(self):
            return _Cur()
        def close(self):
            pass

    monkeypatch.setattr(HO, "connect", lambda: _Con())
    monkeypatch.setattr(HO, "_latest_stamp", lambda: (3, 3))
    h = _Handler()
    HO.get_history_timeout_orders(h, {"page": ["1"], "pageSize": ["1"], "sort": ["over_min"], "order": ["desc"]})
    assert h.code == 200
    assert h.result["total"] == 2
    assert h.result["rows"][0]["order_id"] == "C"
    assert len(h.result["teams"]) == 2
    HO.get_history_timeout_orders(h, {"page": ["2"], "pageSize": ["1"]})
    assert h.result["rows"][0]["order_id"] == "A"
