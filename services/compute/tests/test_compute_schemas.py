#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""H3 护栏：compute 请求体 schema 与原手动校验行为逐案一致 + compute 无回调。

- schema 只在「队/日期经 str(v or '').strip() 后非空」这一点上判定 400，
  与原端点内嵌的手动检查等价 —— 用等价函数逐案对比，防止 Pydantic 默认强转规则
  （int→str、空白不去）引入行为回归。
- 锁定 rider_dimension / achievement 的 compute() 在原始层文件齐备时不回调 Nest，
   documenting Nest→Python→Nest 环路在这两个端点上已不存在。
"""
import os

from compute_api.schemas import (
    RiderDimensionIn, AchievementIn, validate_compute_in, _coerce_nonempty,
)
from analytics.core.paths import ROOT


def _old_check(data):
    team = str(data.get("team") or "").strip()
    start = str(data.get("start") or "").strip()
    return None if (team and start) else "缺少 team 或 start"


CASES = [
    {"team": "101", "start": "2026-01-01"},
    {"team": 101, "start": "2026-01-01"},          # int 站点号：原代码 str() 接受
    {"team": "  101  ", "start": " 2026-01-01 "},  # 前后空白：原代码 strip 后接受
    {"team": "", "start": "2026-01-01"},           # 空 → 400
    {"team": "101", "start": ""},                  # 空 → 400
    {"team": None, "start": "2026-01-01"},         # None → 400
    {},                                            # 缺字段 → 400
    {"team": "101", "start": "2026-01-01", "extra": "kept"},  # 未知字段透传
]


def test_schema_matches_old_manual_check():
    for model in (RiderDimensionIn, AchievementIn):
        for data in CASES:
            assert validate_compute_in(model, data) == _old_check(data), (model.__name__, data)


def test_unknown_fields_preserved():
    # extra=allow：校验模型不会丢弃未知字段（handler 仍拿原始 dict，这里只验证模型层）。
    parsed = RiderDimensionIn.model_validate({"team": "101", "start": "x", "month": "2026-01"})
    assert parsed.model_dump()["month"] == "2026-01"


def test_compute_endpoints_do_not_callback_to_nest():
    """显式 compute 端点的核心计算函数不得再 POST 回 Nest（环路已通过共享 raw 文件消除）。"""
    rd = os.path.join(ROOT, "services", "compute", "analytics", "domains", "standard", "rider_dimension.py")
    ac = os.path.join(ROOT, "services", "compute", "analytics", "domains", "standard", "achievement.py")
    for path in (rd, ac):
        src = open(path, encoding="utf-8").read()
        # 计算主体只从 raw 文件读（CACHE.load_raw），不得出现取数回调 API。
        assert "attendance-raw" not in src, "compute 不该再回调考勤取数：%s" % path
        assert "sched-raw" not in src, "compute 不该再回调排班取数：%s" % path
