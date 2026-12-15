#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""跨语言档位打分契约（H4 护栏）。

JS 侧 apps/web/src/features/assessment-board/service-quality-helpers.js 的 scoreOf
与本文件的 Python score_metric 必须对所有共享夹具给出同一结果。夹具由
config/tier-score-cases.json 维护；新增边界用例必须同时更新两侧实现。
"""
import json
import os

import pytest

from analytics.core.paths import ROOT
from analytics.domains.assessment import service_quality as SQ


def _cases():
    with open(os.path.join(ROOT, "config", "tier-score-cases.json"), encoding="utf-8") as f:
        return json.load(f)["cases"]


@pytest.mark.parametrize("case", _cases(), ids=lambda c: c["name"])
def test_score_metric_matches_cross_language_fixture(case):
    got = SQ.score_metric(
        case["value"],
        case["cell"],
        case.get("direction", "pos"),
        scores=case.get("tier_scores"),
    )
    if case["expected"] is None:
        assert got is None, case["name"]
    else:
        assert got == pytest.approx(case["expected"], abs=1e-9), case["name"]
