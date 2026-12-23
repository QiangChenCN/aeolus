#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""单项考核·超时：历史 T8 超时运单明细。

数据源为 `delivery_history`（历史运单明细，全历史日期保留；每日 04:00 仅滚动重写
T-1 ~ T-7，早于 T-7 的日期不会被清理）。判定与明细构造完全复用本域的
`order_rules.is_t8_timeout` / `timeout.build_order_detail` / `compound`，
与服务质量考核「T8超时单」及配送超时看板「运单明细」保持单一口径。
"""
from __future__ import annotations

import json
import re

from common.pg import connect

from analytics.core import order_rules as OR
from analytics.domains.delivery_timeout import timeout as TO

DATE_RE = re.compile(r"^\d{4}-\d{2}-\d{2}$")
NUMERIC_KEYS = frozenset({
    "over_min", "compound_overtime_sec", "arrive_dur_sec",
    "wait_dur_sec", "deliver_dur_sec",
})
SORTABLE_KEYS = frozenset({
    "stat_date", "team_id", "team_name", "order_id", "flow_no",
    "rider_id", "rider_name", "merchant_id", "merchant_name",
    "over_min", "compound_overtime_sec", "severity", "is_high_value",
    "arrive_dur_sec", "wait_dur_sec", "deliver_dur_sec",
    "accept_time", "arrive_time", "pickup_time", "deliver_time", "expect_time",
})
SEARCH_KEYS = (
    "stat_date", "team_id", "team_name", "order_id", "flow_no",
    "rider_id", "rider_name", "merchant_id", "merchant_name",
)
DEFAULT_PAGE_SIZE = 25
MAX_PAGE_SIZE = 200
# 同一筛选条件下的明细缓存上限（键含 delivery_history 最新 captured_at，回补后自动失效）
_CACHE: dict[tuple, list] = {}
_CACHE_MAX = 8


def _qs(qs, key, default=""):
    vals = qs.get(key) or []
    return str(vals[0]).strip() if vals else default


def _parse_date(value, label):
    if not value:
        return None
    if not DATE_RE.match(value):
        raise ValueError("%s 格式须为 YYYY-MM-DD" % label)
    return value


def _int_param(value, default, lo, hi):
    try:
        n = int(value)
    except (TypeError, ValueError):
        return default
    return max(lo, min(hi, n))


def _sort_key(row, key):
    v = row.get(key)
    if v is None or v == "":
        return (1, 0, "")
    if key in NUMERIC_KEYS:
        try:
            return (0, float(v), "")
        except (TypeError, ValueError):
            return (1, 0, "")
    return (0, 0, str(v))


def _sorted_rows(rows, sort, order):
    """按列排序；空值恒排最后（升/降序均如此，与前端 OrderPane 一致）。"""
    desc = order == "desc"
    valid = [r for r in rows if r.get(sort) not in (None, "")]
    empty = [r for r in rows if r.get(sort) in (None, "")]
    valid.sort(key=lambda r: _sort_key(r, sort), reverse=desc)
    return valid + empty


def _load_details(start, end, team_ids, scope_ids, q):
    """读历史运单明细并按 T8 口径筛出明细行；返回 (明细行, 站点分布)。"""
    con = connect()
    if con is None:
        return None
    try:
        with con.cursor() as cur:
            # 站点分布（供前端站点筛选），不受 start/end 筛选影响。
            cur.execute(
                "SELECT team_id, COUNT(*)::bigint FROM delivery_history "
                "WHERE (%s::text[] IS NULL OR team_id = ANY(%s::text[])) "
                "GROUP BY team_id ORDER BY team_id",
                (team_ids, team_ids),
            )
            overview = cur.fetchall()
            cur.execute(
                "SELECT stat_date, team_id, raw_json FROM delivery_history "
                "WHERE (%s::text IS NULL OR stat_date >= %s) "
                "  AND (%s::text IS NULL OR stat_date <= %s) "
                "  AND (%s::text[] IS NULL OR team_id = ANY(%s::text[])) "
                "ORDER BY stat_date DESC, id DESC",
                (start, start, end, end, team_ids, team_ids),
            )
            raw_rows = cur.fetchall()
    finally:
        con.close()

    teams = {}
    for tid, cnt in overview:
        teams[tid] = teams.get(tid, 0) + int(cnt or 0)

    details = []
    for sd, tid, raw_json in raw_rows:
        if scope_ids is not None and str(tid) not in scope_ids:
            continue
        try:
            o = json.loads(raw_json)
        except (TypeError, ValueError):
            continue
        det = TO.build_history_order_detail(
            o, sd, tid, team_name=OR.order_val(o, TO.TEAM_NAME_KEYS),
        )
        if det is not None:
            details.append(det)

    if q:
        kw = q.lower()
        details = [
            d for d in details
            if any(kw in str(d.get(k) or "").lower() for k in SEARCH_KEYS)
        ]
    return details, teams


def get_history_timeout_orders(handler, qs):
    """GET /api/delivery-timeout/history-orders 的计算入口。"""
    try:
        start = _parse_date(_qs(qs, "start"), "start")
        end = _parse_date(_qs(qs, "end"), "end")
    except ValueError as e:
        handler._json({"ok": False, "error": str(e)}, 400)
        return
    if start and end and start > end:
        handler._json({"ok": False, "error": "start 不能晚于 end"}, 400)
        return

    scope_ids = handler._visible_ids()
    team_raw = _qs(qs, "team")
    team_ids = None
    if team_raw and team_raw != "__all__":
        team_ids = [s.strip() for s in team_raw.split(",") if s.strip()]
        if scope_ids is not None and any(t not in scope_ids for t in team_ids):
            handler._json({"ok": False, "error": "无权访问该站点数据", "code": "DATA_SCOPE_DENIED"}, 403)
            return
        if not team_ids:
            team_ids = None
    elif scope_ids is not None:
        team_ids = sorted(scope_ids)

    q = _qs(qs, "q")
    sort = _qs(qs, "sort", "over_min")
    if sort not in SORTABLE_KEYS:
        sort = "over_min"
    order = _qs(qs, "order", "desc").lower()
    if order not in ("asc", "desc"):
        order = "desc"
    page = _int_param(_qs(qs, "page", "1"), 1, 1, 100000)
    page_size = _int_param(_qs(qs, "pageSize", str(DEFAULT_PAGE_SIZE)), DEFAULT_PAGE_SIZE, 1, MAX_PAGE_SIZE)

    stamp = _latest_stamp()
    cache_key = (stamp, start, end, tuple(team_ids or ()), tuple(sorted(scope_ids or ())), q)
    cached = _CACHE.get(cache_key)
    if cached is not None:
        details, teams = cached
    else:
        loaded = _load_details(start, end, team_ids, scope_ids, q)
        if loaded is None:
            handler._json({
                "ok": False,
                "error": "历史运单明细不可用（未配置 DATABASE_URL 或连接失败）",
                "rows": [], "total": 0, "page": page, "pageSize": page_size,
            }, 503)
            return
        details, teams = loaded
        _CACHE.clear()  # stamp 变化时旧筛选条件的缓存一并失效
        _CACHE[cache_key] = (details, teams)
        if len(_CACHE) > _CACHE_MAX:
            _CACHE.pop(next(iter(_CACHE)))

    sorted_details = _sorted_rows(details, sort, order)
    total = len(sorted_details)
    offset = (page - 1) * page_size
    handler._json({
        "ok": True,
        "start": start or "",
        "end": end or "",
        "team": team_raw or "__all__",
        "q": q,
        "sort": sort,
        "order": order,
        "total": total,
        "page": page,
        "pageSize": page_size,
        "rows": sorted_details[offset:offset + page_size],
        "teams": [{"team": t, "rows": n} for t, n in teams.items()],
    })


def _latest_stamp():
    """history 表写入水位：行数 + 最大 id（整日覆盖写与新增回补都会改变）。"""
    con = connect()
    if con is None:
        return (0, 0)
    try:
        with con.cursor() as cur:
            cur.execute("SELECT COUNT(*)::bigint, COALESCE(MAX(id), 0) FROM delivery_history")
            r = cur.fetchone()
            return (int(r[0] or 0), int(r[1] or 0)) if r else (0, 0)
    except Exception:
        return (0, 0)
    finally:
        con.close()
