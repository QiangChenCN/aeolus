#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""跨语言业务规则契约回归（P1 护栏）。

考核项 / 等级默认 / 天气分层等口径曾同时硬编码在 Nest config.service.ts 与
Python service_quality.py / grade_standards.py，改一处忘另一处就会让两个看板对不上。
现统一收敛到 <repo>/config/assessment-rules.json，两端各有一个只读 loader。

本用例确保：
  1. 契约文件结构/关键值与预期一致（契约被误改即失败）；
  2. Python loader 的派生常量与契约逐项相等；
  3. Nest / Python 两侧定义文件不再硬编码这些常量（防止有人抄回去）。
"""
import json
import os

from analytics.core import assessment_rules as ar
from analytics.core.paths import ROOT


def _contract():
    with open(os.path.join(ROOT, "config", "assessment-rules.json"), encoding="utf-8") as f:
        return json.load(f)


def test_contract_shape_and_critical_values():
    rules = _contract()
    assert [m["key"] for m in rules["metrics"]] == [
        "delivery_rate", "ontime_rate", "unsat_rate", "compound_overtime",
        "call_rate", "im_reply_rate", "visit_rate",
    ]
    directions = {m["key"]: m["direction"] for m in rules["metrics"]}
    assert directions["delivery_rate"] == "pos"
    assert directions["unsat_rate"] == "neg"
    assert [d["key"] for d in rules["dateTypes"]] == ["weekday", "weekend"]
    assert [w["key"] for w in rules["weather"]] == ["normal", "light", "moderate", "severe"]
    assert rules["defaultLayering"] == "date_weather"
    assert rules["weightSum"] == 100
    gd = rules["gradeDefaults"]
    assert [lv["orders"] for lv in gd["levels"]] == [18, 21, 26, 32, 39]
    assert gd["thresholdPct"] == 80
    assert gd["capPct"] == 100
    assert gd["carryMinHours"] == 4
    assert rules["weatherGrades"] == [1, 2, 3, 4]
    assert rules["weatherKeys"] == ["normal", "light", "moderate", "severe"]


def test_python_loader_matches_contract():
    rules = _contract()
    assert ar.SQ_METRICS == rules["metrics"]
    assert ar.SQ_METRIC_DIR == {m["key"]: m["direction"] for m in rules["metrics"]}
    assert ar.SQ_METRIC_UNIT == {m["key"]: m["unit"] for m in rules["metrics"]}
    assert ar.SQ_DATE_TYPES == rules["dateTypes"]
    assert ar.SQ_WEATHER == rules["weather"]
    assert ar.SQ_LAYERING == rules["layering"]
    assert ar._LAYERING_KEYS == {x["key"] for x in rules["layering"]}
    assert ar.DEFAULT_LAYERING == rules["defaultLayering"]
    assert list(ar.WEATHER_GRADES) == rules["weatherGrades"]
    assert list(ar.WEATHER_CMP) == rules["weatherCmp"]
    assert ar.METRIC_GRADES == rules["metricGrades"]
    assert list(ar.WEATHER_KEYS) == rules["weatherKeys"]
    assert ar.DEFAULT_LEVELS == rules["gradeDefaults"]["levels"]
    assert ar.DEFAULT_THRESHOLD == 80.0
    assert ar.DEFAULT_CAP == 100.0
    assert ar.DEFAULT_CARRY_HOURS == 4.0


def test_no_hardcoded_duplicates_remain():
    # 定义文件应改为 import，不得再出现原来的硬编码定义式。
    sq = os.path.join(ROOT, "services", "compute", "analytics", "domains", "assessment", "service_quality.py")
    gs = os.path.join(ROOT, "services", "compute", "analytics", "core", "grade_standards.py")
    cfg = os.path.join(ROOT, "apps", "api", "src", "modules", "config", "config.service.ts")
    sq_src = open(sq, encoding="utf-8").read()
    gs_src = open(gs, encoding="utf-8").read()
    cfg_src = open(cfg, encoding="utf-8").read()
    assert "SQ_METRICS = [" not in sq_src
    assert "WEATHER_GRADES = (" not in sq_src
    assert "DEFAULT_LEVELS = [" not in gs_src
    assert "const RT_METRICS = [" not in cfg_src
    assert "const SG_DEFAULT_LEVELS" not in cfg_src
