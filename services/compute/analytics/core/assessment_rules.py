#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""跨语言业务规则契约（Python 计算侧读取器）。

与 apps/api/src/config/assessment-rules.ts 共用同一份数据源：
    <repo>/config/assessment-rules.json
该文件与 config/paths.json 同款机制，随仓库根 config/ 目录一起部署，
两端都从仓库根读取，杜绝各自硬编码考核项/等级/天气口径导致漂移。

约定：本模块只做「读文件 + 派生只读索引」，不含任何业务数字。
任何常量增删都应改 JSON 契约本身，而不是在这里补硬编码。
"""
import json as _json
import os as _os

from analytics.core.paths import ROOT

_RULES_PATH = _os.path.join(ROOT, "config", "assessment-rules.json")
with open(_RULES_PATH, "r", encoding="utf-8") as _f:
    _RULES = _json.load(_f)

# 考核项 / 日期类型 / 天气（打分侧只读目录，避免硬编码指标名）
SQ_METRICS = _RULES["metrics"]
SQ_METRIC_DIR = {m["key"]: m["direction"] for m in SQ_METRICS}
SQ_METRIC_UNIT = {m["key"]: m["unit"] for m in SQ_METRICS}
SQ_DATE_TYPES = _RULES["dateTypes"]
SQ_WEATHER = _RULES["weather"]

# 分层粒度
SQ_LAYERING = _RULES["layering"]
_LAYERING_KEYS = set(x["key"] for x in SQ_LAYERING)
DEFAULT_LAYERING = _RULES["defaultLayering"]

# 天气等级 / 比较符 / 历史口径 / 等级→weather 键映射
WEATHER_GRADES = tuple(_RULES["weatherGrades"])
WEATHER_CMP = tuple(_RULES["weatherCmp"])
METRIC_GRADES = _RULES["metricGrades"]
WEATHER_KEYS = tuple(_RULES["weatherKeys"])

# 标准达成设置默认模板（与「运力达成查询」机器人口径一致）
_GRADE = _RULES["gradeDefaults"]
DEFAULT_LEVELS = _GRADE["levels"]
DEFAULT_THRESHOLD = float(_GRADE["thresholdPct"])
DEFAULT_CAP = float(_GRADE["capPct"])
DEFAULT_CARRY_HOURS = float(_GRADE["carryMinHours"])
