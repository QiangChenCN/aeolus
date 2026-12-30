# -*- coding: utf-8 -*-
"""原始层缺失时区分「当天未同步」与「历史无源」，不再误导用户点刷新。

刷新只读本地、不拉上游；历史考勤也没有上游历史接口。历史日期缺源时
need_refresh 必须为 False，并给出明确原因，避免引导用户白点「刷新数据」。
"""
from analytics.core.paths import ROOT, PY_HOME, _ROOT  # noqa: E402,F401 <<<


import pytest

from analytics.core import cache as CACHE
from analytics.domains.standard import rider_dimension as RD
from analytics.domains.standard import station_report as SR
from analytics.domains.standard import multi_team as MT


@pytest.fixture(autouse=True)
def _stub(monkeypatch):
    monkeypatch.setattr(CACHE, "load_attendance", lambda team, date=None: None)
    monkeypatch.setattr(CACHE, "load_raw", lambda kind, team, date=None: None)
    monkeypatch.setattr(CACHE, "_GEN_FILE", "/tmp/_aeolus_test_gen_no_source.json")
    CACHE.clear_results()
    yield
    CACHE.clear_results()


def test_no_source_note_distinguishes_today_and_history():
    today = CACHE.today_ymd()
    assert CACHE.no_source_note(today) == (CACHE.TODAY_NO_SOURCE_NOTE, True)
    assert CACHE.no_source_note("2026-11-26") == (CACHE.HISTORY_NO_SOURCE_NOTE, False)


def test_station_report_history_no_source_not_need_refresh():
    r = SR.build_one("917521136", "2026-11-26", "2026-11-26", None, "cache")
    assert r["data_status"] == "no_data"
    assert r["need_refresh"] is False
    assert r["data_note"] == CACHE.HISTORY_NO_SOURCE_NOTE
    assert "刷新" not in r["data_note"]


def test_station_report_today_no_source_still_need_refresh():
    today = CACHE.today_ymd()
    r = SR.build_one("917521136", today, today, None, "cache")
    assert r["data_status"] == "no_data"
    assert r["need_refresh"] is True
    assert r["data_note"] == CACHE.TODAY_NO_SOURCE_NOTE


def test_station_report_all_surfaces_history_no_source_note():
    p = SR.build_all([("917521136", "甲站"), ("917521139", "乙站")],
                     "2026-11-26", "2026-11-26", None)
    assert p["rows"] == []
    assert p["data_status"] == "partial"
    assert "甲站" in p["data_note"] and "乙站" in p["data_note"]
    assert CACHE.HISTORY_NO_SOURCE_NOTE in p["data_note"]


def test_rider_dimension_history_no_source_not_need_refresh():
    res = RD.recompute("917521136", None, "2026-11-26", "2026-11-26", "2026-11")
    assert res["rows"] == []
    assert res["need_refresh"] is False
    assert res["data_note"] == CACHE.HISTORY_NO_SOURCE_NOTE


def test_riders_all_history_no_source_not_need_refresh():
    res = MT.riders_all([("917521136", "甲站")], "2026-11-26", "2026-11-26", None, None)
    assert res["rows"] == []
    assert res["need_refresh"] is False
    assert res["data_note"] == CACHE.HISTORY_NO_SOURCE_NOTE
