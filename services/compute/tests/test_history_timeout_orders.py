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
    assert "_finish_hour" not in h.result["rows"][0]


def _det(sd, hour, compound, order_id="A"):
    return {
        "stat_date": sd, "order_id": order_id, "compound_overtime_sec": compound,
        "_finish_hour": hour,
    }


def test_finish_hour_beijing_time():
    # 2026-12-22 00:00:00 UTC+8 = 1797868800000
    assert TO.finish_hour({"trackingFinishAt": 1797868800000 + 13 * 3600 * 1000}) == 13
    assert TO.finish_hour({"运单完成时间": "2026-12-22 23:59:50"}) == 23
    assert TO.finish_hour({"completeAt": 1797868800000 + 2 * 3600 * 1000}) == 2
    assert TO.finish_hour({}) is None


def test_trend_hourly_single_day(monkeypatch):
    details = [_det("2026-12-22", 0, 120.0), _det("2026-12-22", 0, 180.0),
               _det("2026-12-22", 23, 90.0), _det("2026-12-22", None, 60.0)]
    # 完成订单分母：00 时 10 单、23 时 3 单、未知 2 单（非 T8 单也计入）
    by_date = {"2026-12-22": 15}
    by_hour = {0: 10, 23: 3, None: 2}
    monkeypatch.setattr(HO, "_load_cached", lambda *a: (details, {"S1": 4}, by_date, by_hour))
    h = _Handler()
    HO.get_history_timeout_trend(h, {"start": ["2026-12-22"], "end": ["2026-12-22"]})
    assert h.code == 200
    r = h.result
    assert r["granularity"] == "hour"
    assert len(r["buckets"]) == 25  # 00-23 + 未知
    assert r["buckets"][0] == {
        "key": "00", "label": "00:00", "count": 2, "completed": 10,
        "compound_overtime_sec": 300.0, "avg_compound_overtime_sec": 30.0,
    }
    assert r["buckets"][23]["completed"] == 3 and r["buckets"][23]["avg_compound_overtime_sec"] == 30.0
    assert r["buckets"][24]["key"] == "unknown" and r["buckets"][24]["count"] == 1
    assert r["buckets"][24]["avg_compound_overtime_sec"] == 30.0
    assert r["total"] == 4
    assert r["completed"] == 15
    assert r["compound_overtime_sec"] == 450.0
    assert r["avg_compound_overtime_sec"] == 30.0


def test_trend_multi_day_by_stat_date(monkeypatch):
    details = [_det("2026-12-20", 9, 120.0), _det("2026-12-20", 10, 60.0),
               _det("2026-12-22", 3, 90.0)]
    by_date = {"2026-12-20": 10, "2026-12-21": 5, "2026-12-22": 3}
    monkeypatch.setattr(HO, "_load_cached", lambda *a: (details, {"S1": 3}, by_date, {}))
    h = _Handler()
    HO.get_history_timeout_trend(h, {"start": ["2026-12-20"], "end": ["2026-12-22"]})
    assert h.code == 200
    r = h.result
    assert r["granularity"] == "day"
    assert [b["key"] for b in r["buckets"]] == ["2026-12-20", "2026-12-21", "2026-12-22"]
    assert [b["label"] for b in r["buckets"]] == ["12-20", "12-21", "12-22"]
    assert [b["count"] for b in r["buckets"]] == [2, 0, 1]
    assert [b["compound_overtime_sec"] for b in r["buckets"]] == [180.0, 0.0, 90.0]
    assert [b["completed"] for b in r["buckets"]] == [10, 5, 3]
    assert [b["avg_compound_overtime_sec"] for b in r["buckets"]] == [18.0, 0.0, 30.0]
    assert r["total"] == 3
    assert r["completed"] == 18
    assert r["avg_compound_overtime_sec"] == 15.0


def test_handler_drill_date_and_hour(monkeypatch):
    details = [
        _det("2026-12-21", 12, 100.0, "A"),
        _det("2026-12-22", 12, 200.0, "B"),
        _det("2026-12-22", 18, 300.0, "C"),
    ]
    monkeypatch.setattr(HO, "_load_cached", lambda *a: (details, {"S1": 3}, {}, {}))
    h = _Handler()
    HO.get_history_timeout_orders(h, {"date": ["2026-12-22"]})
    assert h.code == 200 and h.result["total"] == 2
    assert [r["order_id"] for r in h.result["rows"]] == ["B", "C"]
    HO.get_history_timeout_orders(h, {"hour": ["12"]})
    assert h.result["total"] == 2
    assert {r["order_id"] for r in h.result["rows"]} == {"A", "B"}
    HO.get_history_timeout_orders(h, {"date": ["2026-12-22"], "hour": ["12"]})
    assert h.result["total"] == 1 and h.result["rows"][0]["order_id"] == "B"
    assert h.result["date"] == "2026-12-22" and h.result["hour"] == 12
    HO.get_history_timeout_orders(h, {"hour": ["24"]})
    assert h.code == 400
    HO.get_history_timeout_orders(h, {"date": ["bad"]})
    assert h.code == 400


def test_trend_validation_and_scope(monkeypatch):
    monkeypatch.setattr(HO, "_latest_stamp", lambda: (0, 0))
    h = _Handler()
    HO.get_history_timeout_trend(h, {"start": ["bad"]})
    assert h.code == 400
    HO.get_history_timeout_trend(h, {"start": ["2026-12-21"], "end": ["2026-12-20"]})
    assert h.code == 400
    h = _Handler("S1")
    HO.get_history_timeout_trend(h, {"team": ["S2"]})
    assert h.code == 403
