#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""in-process 验证：按新口径（移除 isAbnormalReport 剔除）算伍政荣 8 单。

数据源 2026-12-30 变更：运单唯一落点是 PG（delivery_realtime / delivery_history），
原先硬编码的 `runtime/raw/orders_*.json` 已删除 —— 改走 `CACHE.load_raw` 读同一份数据。
"""
import sys, os, json, datetime

# 直接以 `python tools/probe_valid_rule.py` 运行也能 import 到 analytics 包
# （否则 sys.path[0] 是 tools/，找不到工程根下的 analytics）。
sys.path.insert(0, os.path.dirname(os.path.dirname(os.path.abspath(__file__))))

from analytics.core.paths import ROOT, PY_HOME, _ROOT  # noqa: E402,F401 <<<

# PY_HOME 沿用 analytics.core.paths 推导的 Python 工程根
os.chdir(PY_HOME)

from analytics.core import cache as CACHE
from analytics.core import order_rules as OR

BJ = datetime.timezone(datetime.timedelta(hours=8))
TEAM, today = '917521136', '2026-09-10'
data = CACHE.load_raw("orders", TEAM, today) or []
if not data:
    raise SystemExit("PG 中没有 %s %s 的运单数据，无法验证（请先回补 delivery_history）" % (TEAM, today))
target_rid = '1040107752'

hits = [o for o in data if str(o.get('knightId') or '') == target_rid]
print(f"伍政荣 {target_rid} 当天接单总数: {len(hits)}")

valid = []
excluded = []
for i, o in enumerate(hits, 1):
    # 走 order_rules.accept_ms（归属时间口径的唯一来源：接单时间优先、缺失兜底创建时间）。
    # 2026-12-30 起它支持中文时间串（'YYYY-MM-DD HH:MM:SS'）→ 早期数据也能正确归属。
    accept = OR.accept_ms(o)
    accept_date = OR.ms_to_ymd(accept) if accept is not None else "?"
    in_day = (accept_date == today)
    is_valid = in_day and OR.is_valid_order(o)
    reasons = []
    if not in_day:
        reasons.append(f"非本日(accept={accept_date})")
    if not OR.is_completed(o):
        reasons.append("配送失败/未完成")
    if OR._is_truthy_flag(OR.order_val(o, ("是否作弊", "isCheat", "cheatFlag"))):
        reasons.append("作弊")
    if OR.is_excluded_type(o):
        reasons.append("逆向/改派")
    if OR._is_truthy_flag(OR.order_val(o, ("是否异常上报", "isAbnormalReport", "abnormalFlag"))):
        reasons.append("异常上报[新口径：不再剔除]")
    flag = "有效" if is_valid else "排除"
    detail = f"({' / '.join(reasons)})" if reasons else ""
    state = o.get("stateDesc") or o.get("state")
    print(f"  #{i} tid={o.get('trackingId')} state={state!r} accept={accept_date} → {flag} {detail}")
    (valid if is_valid else excluded).append(o)

print()
print(f"按新口径：有效 {len(valid)} / 排除 {len(excluded)}")
print(f"期望：有效 4（#3 #4 #5 #6）/ 排除 4（#1 改派、#2 配送失败、#7 #8 非本日）")
assert len(valid) == 4, f"FAIL: 期望 4 有效，实际 {len(valid)}"
print("PASS")
