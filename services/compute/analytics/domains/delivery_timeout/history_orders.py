#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""单项考核·超时：历史 T8 超时运单明细。

数据源为 `delivery_history`（历史运单明细，全历史日期保留；每日 04:00 仅滚动重写
T-1 ~ T-7，早于 T-7 的日期不会被清理）。判定与明细构造完全复用本域的
`order_rules.is_t8_timeout` / `timeout.build_order_detail` / `compound`，
与服务质量考核「T8超时单」及配送超时看板「运单明细」保持单一口径。
"""
from __future__ import annotations

import datetime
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
DEFAULT_PAGE_SIZE = 25
MAX_PAGE_SIZE = 200
MAX_TREND_DAYS = 366
UNKNOWN_BUCKET = "unknown"
HOUR_LABELS = tuple("%02d:00" % h for h in range(24))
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


def _search_text(o, sd, tid):
    """原始运单的可搜索文本（与明细表展示的搜索字段一一对应）。"""
    return " ".join(str(v or "") for v in (
        sd, tid,
        OR.order_val(o, TO.TEAM_NAME_KEYS),
        OR.order_val(o, TO.ORDER_ID_KEYS),
        OR.order_val(o, TO.FLOW_NO_KEYS),
        OR.order_val(o, TO.RIDER_ID_KEYS),
        OR.order_val(o, TO.RIDER_NAME_KEYS),
        OR.order_val(o, TO.MERCHANT_ID_KEYS),
        OR.order_val(o, TO.MERCHANT_NAME_KEYS),
    )).lower()


def _load_details(start, end, team_ids, scope_ids, q):
    """读历史运单明细并按 T8 口径筛出明细行；同时统计完成订单分母。

    返回 (T8 明细行, 站点分布, 按日期完成单数, 按完成小时完成单数)。
    分母口径：所有完成订单（OR.is_completed），与筛选条件一致，供单均复合超时时长使用。
    """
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
    completed_by_date = {}
    completed_by_hour = {}
    kw = q.lower() if q else None
    for sd, tid, raw_json in raw_rows:
        if scope_ids is not None and str(tid) not in scope_ids:
            continue
        try:
            o = json.loads(raw_json)
        except (TypeError, ValueError):
            continue
        if kw and kw not in _search_text(o, sd, tid):
            continue
        fh = TO.finish_hour(o)
        if OR.is_completed(o):
            completed_by_date[sd] = completed_by_date.get(sd, 0) + 1
            completed_by_hour[fh] = completed_by_hour.get(fh, 0) + 1
        det = TO.build_history_order_detail(
            o, sd, tid, team_name=OR.order_val(o, TO.TEAM_NAME_KEYS),
        )
        if det is not None:
            # 内部字段：单日趋势按「运单完成时间」分小时桶，不随明细响应下发。
            det["_finish_hour"] = fh
            details.append(det)
    return details, teams, completed_by_date, completed_by_hour


def _parse_filters(handler, qs):
    """明细与趋势共用的筛选解析；出错时直接回写响应并返回 None。"""
    try:
        start = _parse_date(_qs(qs, "start"), "start")
        end = _parse_date(_qs(qs, "end"), "end")
    except ValueError as e:
        handler._json({"ok": False, "error": str(e)}, 400)
        return None
    if start and end and start > end:
        handler._json({"ok": False, "error": "start 不能晚于 end"}, 400)
        return None

    scope_ids = handler._visible_ids()
    team_raw = _qs(qs, "team")
    team_ids = None
    if team_raw and team_raw != "__all__":
        team_ids = [s.strip() for s in team_raw.split(",") if s.strip()]
        if scope_ids is not None and any(t not in scope_ids for t in team_ids):
            handler._json({"ok": False, "error": "无权访问该站点数据", "code": "DATA_SCOPE_DENIED"}, 403)
            return None
        if not team_ids:
            team_ids = None
    elif scope_ids is not None:
        team_ids = sorted(scope_ids)
    return start, end, team_raw, team_ids, scope_ids, _qs(qs, "q")


def _parse_drill(handler, qs):
    """明细下钻参数：date（stat_date 精确匹配）/ hour（运单完成时间小时 0-23）。"""
    try:
        date = _parse_date(_qs(qs, "date"), "date")
    except ValueError as e:
        handler._json({"ok": False, "error": str(e)}, 400)
        return None
    hour_raw = _qs(qs, "hour")
    hour = None
    if hour_raw:
        try:
            hour = int(hour_raw)
        except ValueError:
            handler._json({"ok": False, "error": "hour 须为 0-23 的整数"}, 400)
            return None
        if not 0 <= hour <= 23:
            handler._json({"ok": False, "error": "hour 须为 0-23 的整数"}, 400)
            return None
    return date, hour


def _load_cached(start, end, team_ids, scope_ids, q):
    """命中缓存直接返回 (T8 明细行, 站点分布, 按日期完成单数, 按小时完成单数)；DB 不可用返回 None。"""
    stamp = _latest_stamp()
    cache_key = (stamp, start, end, tuple(team_ids or ()), tuple(sorted(scope_ids or ())), q)
    cached = _CACHE.get(cache_key)
    if cached is not None:
        return cached
    loaded = _load_details(start, end, team_ids, scope_ids, q)
    if loaded is None:
        return None
    _CACHE.clear()  # stamp 变化时旧筛选条件的缓存一并失效
    _CACHE[cache_key] = loaded
    if len(_CACHE) > _CACHE_MAX:
        _CACHE.pop(next(iter(_CACHE)))
    return loaded


def _public_row(row):
    """剔除仅用于趋势分桶的内部字段，保持明细响应形状不变。"""
    return {k: v for k, v in row.items() if not k.startswith("_")}


def get_history_timeout_orders(handler, qs):
    """GET /api/delivery-timeout/history-orders 的计算入口。"""
    parsed = _parse_filters(handler, qs)
    if parsed is None:
        return
    drill = _parse_drill(handler, qs)
    if drill is None:
        return
    drill_date, drill_hour = drill
    start, end, team_raw, team_ids, scope_ids, q = parsed
    sort = _qs(qs, "sort", "over_min")
    if sort not in SORTABLE_KEYS:
        sort = "over_min"
    order = _qs(qs, "order", "desc").lower()
    if order not in ("asc", "desc"):
        order = "desc"
    page = _int_param(_qs(qs, "page", "1"), 1, 1, 100000)
    page_size = _int_param(_qs(qs, "pageSize", str(DEFAULT_PAGE_SIZE)), DEFAULT_PAGE_SIZE, 1, MAX_PAGE_SIZE)

    loaded = _load_cached(start, end, team_ids, scope_ids, q)
    if loaded is None:
        handler._json({
            "ok": False,
            "error": "历史运单明细不可用（未配置 DATABASE_URL 或连接失败）",
            "rows": [], "total": 0, "page": page, "pageSize": page_size,
        }, 503)
        return
    details, teams, _, _ = loaded
    # 图表下钻：按 stat_date / 运单完成时间小时二次过滤（复用缓存，不额外读库）
    if drill_date:
        details = [d for d in details if d.get("stat_date") == drill_date]
    if drill_hour is not None:
        details = [d for d in details if d.get("_finish_hour") == drill_hour]

    sorted_details = _sorted_rows(details, sort, order)
    total = len(sorted_details)
    offset = (page - 1) * page_size
    handler._json({
        "ok": True,
        "start": start or "",
        "end": end or "",
        "team": team_raw or "__all__",
        "q": q,
        "date": drill_date or "",
        "hour": drill_hour if drill_hour is not None else "",
        "sort": sort,
        "order": order,
        "total": total,
        "page": page,
        "pageSize": page_size,
        "rows": [_public_row(r) for r in sorted_details[offset:offset + page_size]],
        "teams": [{"team": t, "rows": n} for t, n in teams.items()],
    })


def _date_span(start, end):
    """生成 [start, end] 的连续日期列表（上限 MAX_TREND_DAYS，避免超长区间拖垮响应）。"""
    d0 = datetime.date.fromisoformat(start)
    d1 = datetime.date.fromisoformat(end)
    n = (d1 - d0).days + 1
    if n < 1 or n > MAX_TREND_DAYS:
        d1 = d0 + datetime.timedelta(days=MAX_TREND_DAYS - 1)
        n = MAX_TREND_DAYS
    return [(d0 + datetime.timedelta(days=i)).isoformat() for i in range(n)]


def get_history_timeout_trend(handler, qs):
    """GET /api/delivery-timeout/history-trend：T8 超时单量与复合超时时长趋势。

    单日（start == end）按「运单完成时间」分 00-23 时；其余按 stat_date 逐日展示。
    分桶口径与明细共用同一套 T8 过滤与复合超时时长计算，且复用明细缓存。
    """
    parsed = _parse_filters(handler, qs)
    if parsed is None:
        return
    start, end, team_raw, team_ids, scope_ids, q = parsed
    loaded = _load_cached(start, end, team_ids, scope_ids, q)
    if loaded is None:
        handler._json({
            "ok": False,
            "error": "历史运单明细不可用（未配置 DATABASE_URL 或连接失败）",
            "granularity": "hour" if start and start == end else "day",
            "buckets": [], "total": 0, "completed": 0,
            "compound_overtime_sec": 0, "avg_compound_overtime_sec": 0,
        }, 503)
        return
    details, teams, completed_by_date, completed_by_hour = loaded

    hourly = bool(start and start == end)
    if hourly:
        keys = ["%02d" % h for h in range(24)]
        labels = list(HOUR_LABELS)
    elif start and end:
        keys = _date_span(start, end)
        labels = [k[5:] for k in keys]
    else:
        dates = sorted(set(completed_by_date) | {d.get("stat_date") for d in details if d.get("stat_date")})
        keys = dates
        labels = [k[5:] for k in keys]

    buckets = {k: {"key": k, "label": lb, "count": 0, "completed": 0,
                   "compound_overtime_sec": 0.0, "avg_compound_overtime_sec": 0.0}
               for k, lb in zip(keys, labels)}
    unknown = {"key": UNKNOWN_BUCKET, "label": "未知", "count": 0, "completed": 0,
               "compound_overtime_sec": 0.0, "avg_compound_overtime_sec": 0.0}
    # 分母：所有完成订单（按运单完成时间小时 / stat_date 分桶）
    for h, n in completed_by_hour.items():
        if hourly:
            key = "%02d" % h if isinstance(h, int) and 0 <= h <= 23 else UNKNOWN_BUCKET
            b = buckets.get(key) or (unknown if key == UNKNOWN_BUCKET else None)
            if b is not None:
                b["completed"] += n
    for sd, n in completed_by_date.items():
        if not hourly:
            b = buckets.get(sd)
            if b is not None:
                b["completed"] += n
    # 分子：T8 超时单的复合超时时长之和
    for d in details:
        if hourly:
            h = d.get("_finish_hour")
            key = "%02d" % h if isinstance(h, int) and 0 <= h <= 23 else UNKNOWN_BUCKET
        else:
            key = d.get("stat_date") or UNKNOWN_BUCKET
        b = buckets.get(key)
        if b is None:
            if key == UNKNOWN_BUCKET:
                b = unknown
            else:
                continue  # 超出 MAX_TREND_DAYS 上限的日期不落入截断后的连续轴
        b["count"] += 1
        b["compound_overtime_sec"] += float(d.get("compound_overtime_sec") or 0)
    out = list(buckets.values())
    if unknown["count"] or unknown["completed"]:
        out.append(unknown)
    total_sec = 0.0
    total_completed = 0
    for b in out:
        b["compound_overtime_sec"] = round(b["compound_overtime_sec"], 1)
        b["avg_compound_overtime_sec"] = (
            round(b["compound_overtime_sec"] / b["completed"], 2) if b["completed"] else 0.0
        )
        total_sec += b["compound_overtime_sec"]
        total_completed += b["completed"]

    handler._json({
        "ok": True,
        "granularity": "hour" if hourly else "day",
        "start": start or "",
        "end": end or "",
        "team": team_raw or "__all__",
        "q": q,
        "total": sum(b["count"] for b in out),
        "completed": total_completed,
        "compound_overtime_sec": round(total_sec, 1),
        "avg_compound_overtime_sec": round(total_sec / total_completed, 2) if total_completed else 0.0,
        "buckets": out,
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
