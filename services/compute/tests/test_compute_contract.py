#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""跨语言计算端点契约回归（P4 护栏）。

Python(8900) 的纯计算端点路径与 config/compute-contract.json 必须一致。
Nest 侧通过 ComputePort/代理调用这些路径；任一侧改名而忘改另一侧会静默 404，
这类问题单侧测试抓不到。本用例让「Python 实际路由表 ↔ 契约」在 pytest 里锁死。
（Nest 侧的对称校验见 apps/api/src/modules/compute/compute-contract.spec.ts。）
"""
import json
import os

from analytics.core.paths import ROOT
from compute_api import handlers


def _contract():
    with open(os.path.join(ROOT, "config", "compute-contract.json"), encoding="utf-8") as f:
        return json.load(f)


def test_get_route_table_matches_contract():
    c = _contract()
    assert set(handlers.GET_ROUTES) == set(c["pythonGetRoutes"]), (
        "GET 路由表与契约不一致：多=%s 少=%s" % (
            sorted(set(handlers.GET_ROUTES) - set(c["pythonGetRoutes"])),
            sorted(set(c["pythonGetRoutes"]) - set(handlers.GET_ROUTES)),
        )
    )


def test_post_route_table_matches_contract():
    c = _contract()
    assert set(handlers.POST_ROUTES) == set(c["pythonPostRoutes"]), (
        "POST 路由表与契约不一致：多=%s 少=%s" % (
            sorted(set(handlers.POST_ROUTES) - set(c["pythonPostRoutes"])),
            sorted(set(c["pythonPostRoutes"]) - set(handlers.POST_ROUTES)),
        )
    )


def test_explicit_compute_endpoints_declared():
    """显式 compute 端点由 main.py 的装饰器注册（不在分发表里），核对契约登记齐全。"""
    main_path = os.path.join(ROOT, "services", "compute", "compute_api", "main.py")
    with open(main_path, encoding="utf-8") as f:
        src = f.read()
    c = _contract()
    for path in c["pythonExplicitCompute"]:
        assert ('@app.post("%s")' % path) in src, "main.py 缺少显式端点 %s" % path
