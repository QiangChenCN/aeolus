# -*- coding: utf-8 -*-
"""回填考勤快照（backfilled=true）必须让「标准达成」明确报不可用。

背景（2026-12-30）
------------------
删掉派生数据集层时，历史 17 个日期的排班/考勤从旧派生快照反推回填到原始层。
但派生快照只是「骑手×时段达标矩阵」的投影，**丢掉了考勤原始行的绝大部分字段**
（真实上游 27 个字段，回填只能还原 7 个）：其中

  · status（排班状态 1 休息 / 2 在班）—— 骑手维度靠它圈定「排班骑手集合」；
  · fullDayOnlineTime（总在线时长）、fullDayDeliveryTime（背单时长）—— 达成判定要用。

缺这些字段时若照常计算，会得到「全员 0% 达成」这类**失真数字** —— 比明确报
「无数据」危害更大（用户会以为那天真的没人达标）。

因此回填快照一律带 backfilled=true，计算侧读到该标记即按「标准达成口径不可用」
处理，明确报无数据并说明原因；排班出勤看板不受影响（它只读 timeCode /
workStatus / timeAttendanceVos，回填是完整的）。
"""
from analytics.core.paths import ROOT, PY_HOME, _ROOT  # noqa: E402,F401 <<<


import sys

import pytest

from analytics.core import cache as CACHE
from analytics.domains.standard import rider_dimension as RD
from analytics.domains.standard import station_report as SR
from analytics.domains.standard import multi_team as MT
from analytics.domains.assessment import assessment_overview as AO


def _att(backfilled):
    payload = {
        "tc": None,
        "rows": [{
            "knightId": "r1", "knightName": "甲", "teamId": "917521136",
            "workStatus": 1, "deliveryOrder": 0,
            "timeCode": [100],
            "timeAttendanceVos": [{"timeCode": 100, "timeFinishOrder": 5,
                                    "timeValidOnlineTime": 3600}],
            "fullDayFinishOrder": 5, "fullDayValidOnlineTime": 3600,
        }],
        "fetched_at": "2026-12-10T10:00:00",
    }
    if backfilled:
        payload["backfilled"] = True
    return payload


@pytest.fixture(autouse=True)
def _stub(monkeypatch):
    """桩掉三源读取：只需验证「读到 backfilled 标记后的处理」。"""
    monkeypatch.setattr(CACHE, "load_attendance",
                        lambda team, date=None: _att(backfilled=True))
    monkeypatch.setattr(CACHE, "load_raw", lambda kind, team, date=None: [{"time_code": 9999}])
    monkeypatch.setattr(CACHE, "_GEN_FILE", "/tmp/_aeolus_test_gen_missing.json")
    CACHE.clear_results()
    yield
    CACHE.clear_results()


def test_backfill_note_exists():
    assert CACHE.BACKFILL_NOTE and "回填" in CACHE.BACKFILL_NOTE


def test_station_report_refuses_backfilled_attendance():
    """站点报告：回填快照 → 明确报无数据 + 说明，不给失真达成率。"""
    r = SR.build_one("917521136", "2026-12-10", "2026-12-10", None, "cache")
    assert r["data_status"] == "no_data"
    assert r["need_refresh"] is False          # 不是「没刷新」，是「口径不可用」
    assert r["data_note"] == CACHE.BACKFILL_NOTE
    # 关键：不得出现任何看似真实的达成率数字
    assert r.get("achieved_rate") is None
    assert r.get("scale_target") is None


def test_rider_dimension_refuses_backfilled_attendance():
    """骑手维度：回填快照 → 空结果 + 说明。"""
    res = RD.recompute("917521136", None, "2026-12-10", "2026-12-10", "2026-12")
    assert res["rows"] == []
    assert res["need_refresh"] is False
    assert res["data_note"] == CACHE.BACKFILL_NOTE


def test_overview_history_refuses_backfilled_attendance():
    """大屏历史趋势：回填快照 → 缺源（返回 None），不当成 0 人达标。"""
    assert AO._station_achieved_for_date("917521136", "2026-12-10") is None


def test_station_report_all_surfaces_backfill_note_on_top():
    """全站合并：回填站点不进 rows，顶层 data_note 必须点名并说明原因。

    否则前端顶层 warning 横幅看不到原因（行级 note 只在表格 tooltip 里），
    用户只看到「全部站点 0 站」，无法判断是缺数据还是口径不可用。
    """
    p = SR.build_all([("917521136", "甲站"), ("917521139", "乙站")],
                     "2026-12-10", "2026-12-10", None)
    assert p["rows"] == []
    assert p["data_status"] == "partial"
    assert "甲站" in p["data_note"] and "乙站" in p["data_note"]
    assert "回填" in p["data_note"]


def test_riders_all_marks_backfilled_as_unavailable_not_missing():
    """骑手维度合并：回填站点算「口径不可用」，不报 need_refresh（刷新也不会变好）。"""
    res = MT.riders_all([("917521136", "甲站")], "2026-12-10", "2026-12-10", None, None)
    assert res["rows"] == []
    assert res["need_refresh"] is False
    assert res["data_note"] == CACHE.BACKFILL_NOTE


def test_normal_attendance_not_blocked(monkeypatch):
    """没有 backfilled 标记的正常快照不受影响（仍走原计算路径）。"""
    monkeypatch.setattr(CACHE, "load_attendance",
                        lambda team, date=None: _att(backfilled=False))
    CACHE.clear_results()
    r = SR.build_one("917521136", "2026-12-10", "2026-12-10", None, "cache")
    assert r.get("data_status") != "no_data"
    assert r.get("data_note") != CACHE.BACKFILL_NOTE
