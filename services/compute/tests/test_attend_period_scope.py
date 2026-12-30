# -*- coding: utf-8 -*-
"""排班出勤「按需读本地原始层」的数据权限回归。

背景（2026-12-30）
------------------
旧实现把「排班目标 + 实时考勤」加工成一份**落盘的全站共享数据集**
（runtime/raw/attend_ds_v2/__all___<date>.json），各看板读同一份快照。代价有三个：

  1. 读路径不按数据权限裁剪 —— 受限用户能读到全量站点（实测 208 骑手 / 3 站）；
  2. 单站查询永远命中不了（磁盘上只有 __all__ 文件）→ 大屏每站时段列恒为 null；
  3. 快照落后于原始层时看板一直显示旧值。

现在改为：每次请求按 x-scope 裁剪站点 → 逐站读本地原始层现算 → 不再落任何派生数据集。
本文件守住这些不变量。
"""
import os

from analytics.core.paths import ROOT, PY_HOME, _ROOT  # noqa: E402,F401 <<<


import sys

import pytest
from compute_api import handlers
from analytics.domains.attend_period import attend_period_source as APSRC


ALL_TEAMS = [("917521136", "站A"), ("917521139", "站B"), ("917521130", "站C")]


class _ScopeStubHandler:
    """替身：只实现 handler 用到的 _json / _enforce_team_scope（口径同 compute_api 的网关）。"""

    def __init__(self, scope="*"):
        self._scope = scope
        self._result = None  # (status_code, obj)

    def _json(self, obj, code=200):
        self._result = (code, obj)

    def _enforce_team_scope(self, requested_team):
        scope = self._scope
        if scope == "*":
            return ("all", None) if requested_team == "__all__" else ("one", requested_team)
        ids = set(str(i) for i in scope)
        if requested_team == "__all__":
            return ("scoped", ids)
        if str(requested_team) in ids:
            return ("one", requested_team)
        self._json({"ok": False, "error": "无权访问该站点数据",
                    "code": "DATA_SCOPE_DENIED"}, 403)
        return ("deny", None)


def _fake_compute(team_id, date):
    """假的单站计算结果：只带够「投影」用的字段，不碰磁盘与 PG。"""
    return {
        "ok": True, "team": team_id, "teamName": "站" + str(team_id), "date": date,
        "periods": [{
            "time_code": 100, "time_name": "凌晨1",
            "start_time": "00:00", "end_time": "02:00",
            "orders_req": 1, "online_req_h": 1.0, "weight": 4.0,
            "configured": True, "actual_num": 5, "predict_num": 5, "error": None,
        }],
        "rows": [{
            "rider_id": "r-%s" % team_id, "rider_name": "骑手%s" % team_id,
            "team_id": str(team_id), "team_name": "站" + str(team_id),
            "cells": {"100": {
                "scheduled": True, "orders": 3, "online_sec": 3600,
                "order_ok": True, "online_ok": True, "achieved": True,
                "work_status": 1, "delivery_order": 0, "configured": True,
            }},
            "scheduled_periods": 1, "achieved_periods": 1,
            "full_day_orders": 3, "full_day_online_sec": 3600, "full_day_online_h": 1.0,
            "full_day_achieved": True, "full_day_configured": True,
            "full_day_orders_req": 1, "full_day_online_req_h": 1.0,
        }],
        "summary": {"rider_count": 1, "scheduled_total": 1, "achieved_total": 1,
                    "period_count": 1, "configured_periods": 1},
        "full_day_schedule": {"predict_num": 5, "actual_num": 5},
        "has_target": True, "configured": True, "data_status": "ok", "data_note": "",
        "fetched_at": "2026-12-30 10:00:00", "source": "cache",
    }


@pytest.fixture(autouse=True)
def _stub(monkeypatch, tmp_path):
    """桩掉站点目录与单站计算：让测试只关心「裁剪 + 不落盘」两件事。"""
    monkeypatch.setattr(handlers, "_teams_with_names", lambda: list(ALL_TEAMS))
    monkeypatch.setattr(APSRC.RPD, "compute", _fake_compute)
    # 结果缓存换成隔离目录，避免污染真实 generation 文件、也避免跨用例命中
    monkeypatch.setattr("analytics.core.cache._GEN_FILE",
                        str(tmp_path / "cache-generation.json"))
    from analytics.core import cache as _CACHE
    _CACHE.clear_results()
    yield
    _CACHE.clear_results()


def _call_dataset(qs, scope="*"):
    h = _ScopeStubHandler(scope)
    handlers._get_ap_dataset(h, qs)
    return h._result


def test_dataset_unrestricted_scope_sees_all_teams():
    code, obj = _call_dataset({"team": ["__all__"], "start": ["2026-12-30"]})
    assert code == 200 and obj["ok"] is True
    teams = [r["team_id"] for r in obj["dataset"]["station_data"]["rows"]]
    assert sorted(teams) == sorted(t for t, _ in ALL_TEAMS)


def test_dataset_restricted_scope_only_sees_own_team():
    """**读路径**（不带 refresh）也必须按数据权限裁剪。

    旧实现读的是一份全站共享快照，这条正是它漏出的地方：受限用户读到了全部站点。
    """
    code, obj = _call_dataset({"team": ["__all__"], "start": ["2026-12-30"]},
                              scope=["917521136"])
    assert code == 200 and obj["ok"] is True
    rows = obj["dataset"]["station_data"]["rows"]
    assert [r["team_id"] for r in rows] == ["917521136"]
    # 骑手明细同样只能出现自己站点的骑手
    rider_teams = {r["team_id"] for r in obj["dataset"]["rider_detail"]["rows"]}
    assert rider_teams == {"917521136"}


def test_dataset_restricted_scope_two_of_three():
    code, obj = _call_dataset({"team": ["__all__"], "start": ["2026-12-30"]},
                              scope=["917521136", "917521130"])
    assert code == 200 and obj["ok"] is True
    teams = sorted(r["team_id"] for r in obj["dataset"]["station_data"]["rows"])
    assert teams == ["917521130", "917521136"]


def test_dataset_single_team_denied_out_of_scope():
    """请求无权访问的单站 → 403，绝不返回该站数据。"""
    code, obj = _call_dataset({"team": ["917521139"], "start": ["2026-12-30"]},
                              scope=["917521136"])
    assert code == 403 and obj.get("code") == "DATA_SCOPE_DENIED"
    assert "dataset" not in obj


def test_valid_endpoint_also_scoped():
    """时段有效出勤端点同样只读本地原始层、同样按权限裁剪。"""
    h = _ScopeStubHandler(["917521139"])
    handlers._get_ap_valid(h, {"team": ["__all__"], "start": ["2026-12-30"]})
    code, obj = h._result
    assert code == 200 and obj["ok"] is True
    assert obj["team"] == "__all__"


def test_no_derived_dataset_layer_left():
    """派生数据集层必须已彻底删除（落盘目录 / 落盘读写函数 / 进程内快照字典）。"""
    import ast

    for name in ("_DS_DIR", "_DS_CACHE", "_DS_VERSION",
                 "_ds_path", "_save_ds_disk", "_load_ds_disk", "_ds_key"):
        assert not hasattr(APSRC, name), "派生数据集层残留：%s" % name
    # 代码里不得再出现派生数据集目录（文档字符串里的历史说明不算）
    tree = ast.parse(open(APSRC.__file__, encoding="utf-8").read())
    docstrings = set()
    for node in ast.walk(tree):
        if isinstance(node, (ast.Module, ast.FunctionDef, ast.AsyncFunctionDef, ast.ClassDef)):
            body = getattr(node, "body", [])
            if body and isinstance(body[0], ast.Expr) \
                    and isinstance(body[0].value, ast.Constant) \
                    and isinstance(body[0].value.value, str):
                docstrings.add(id(body[0].value))
    for node in ast.walk(tree):
        if isinstance(node, ast.Constant) and isinstance(node.value, str) \
                and id(node) not in docstrings:
            assert "attend_ds_v2" not in node.value, "不应再引用派生数据集目录"


def test_read_path_does_not_write_any_file(tmp_path, monkeypatch):
    """读路径不得写任何文件（原来会写 runtime/raw/attend_ds_v2/__all___<date>.json）。"""
    from analytics.core.paths import dirs
    raw_dir = tmp_path / "raw"
    raw_dir.mkdir()
    monkeypatch.setattr(APSRC, "CACHE", APSRC.CACHE)  # 保持引用一致
    monkeypatch.setattr("analytics.core.cache._DATA_DIR", str(raw_dir))
    before = set(os.listdir(raw_dir))
    code, _ = _call_dataset({"team": ["__all__"], "start": ["2026-12-30"]})
    assert code == 200
    assert set(os.listdir(raw_dir)) == before, "读路径不应写文件"
    assert dirs.runtime  # 路径契约仍在
