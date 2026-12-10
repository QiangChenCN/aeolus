"""BI 表计算 HTTP handler（由 compute_api/handlers.py 一行转发）。"""
from analytics.domains.bi import table_calc as TC
from analytics.domains.bi import preagg as PA


def get_bi_table_calc(self, data):
    payload = data if isinstance(data, dict) else {}
    rows = payload.get("rows") or []
    config = payload.get("config") or {}
    if not isinstance(rows, list) or not isinstance(config, dict):
        self._json({"ok": False, "error": "rows 必须是数组、config 必须是对象"}, 400)
        return
    if len(rows) > TC.MAX_ROWS:
        self._json({"ok": False, "error": f"单次表计算最多 {TC.MAX_ROWS} 行"}, 400)
        return

    # 纵深防御：Nest 已按 x-scope 过滤，这里对带站点字段的行再过滤一次；
    # 无站点字段时拒绝，避免数据权限被绕过。
    visible = self._visible_ids()
    if visible is not None:
        team_field = next(
            (f for f in ("team_id", "teamId") if any(f in r for r in rows[:10])),
            None,
        )
        if not team_field:
            self._json(
                {
                    "ok": False,
                    "error": "当前账号受站点数据权限限制，但计算数据未包含站点字段",
                    "code": "DATA_SCOPE_DENIED",
                },
                403,
            )
            return
        rows = [r for r in rows if str(r.get(team_field, "")) in visible]

    kind = str(config.get("type") or "aggregate")
    pivot_cols = None
    try:
        if kind == "pivot":
            out, pivot_cols = TC.pivot(
                rows,
                config.get("rowFields") or [],
                str(config.get("colField") or ""),
                str(config.get("valueField") or ""),
                str(config.get("agg") or "sum"),
            )
        elif kind == "window":
            out = TC.window(
                rows,
                config.get("partitionBy") or [],
                config.get("orderBy") or [],
                str(config.get("fn") or "row_number"),
                str(config.get("field") or ""),
                str(config.get("alias") or "calc_value"),
                int(config.get("size") or 3),
                bool(config.get("descending")),
            )
        elif kind == "aggregate":
            out = TC.aggregate(rows, config.get("groupBy") or [], config.get("metrics") or [])
        else:
            self._json({"ok": False, "error": "不支持的表计算类型：" + kind}, 400)
            return
        result = {
            "ok": True,
            "kind": kind,
            "columns": list(out[0].keys()) if out else [],
            "rows": out,
        }
        if pivot_cols is not None:
            result["pivotColumns"] = pivot_cols
        self._json(result)
    except Exception as e:  # noqa: BLE001
        self._json({"ok": False, "error": "%s: %s" % (type(e).__name__, e)}, 400)


def get_bi_preagg(self, data):
    """预聚合：Nest 已完成权限与 RLS 过滤，这里只做纯计算与二次 scope 防御。"""
    payload = data if isinstance(data, dict) else {}
    rows = payload.get("rows") or []
    dimensions = payload.get("dimensions") or []
    metrics = payload.get("metrics") or []
    if not isinstance(rows, list) or len(rows) > PA.MAX_ROWS:
        self._json({"ok": False, "error": "rows 必须是数组且不超过 %d 行" % PA.MAX_ROWS}, 400)
        return
    visible = self._visible_ids()
    if visible is not None:
        team_field = next(
            (f for f in ("team_id", "teamId") if any(f in r for r in rows[:10])),
            None,
        )
        if not team_field:
            self._json(
                {"ok": False, "error": "受限范围的计算数据未包含站点字段", "code": "DATA_SCOPE_DENIED"},
                403,
            )
            return
        rows = [r for r in rows if str(r.get(team_field, "")) in visible]
    try:
        result = PA.aggregate(rows, dimensions, metrics)
        self._json({"ok": True, "rows": result, "buckets": len(result)})
    except Exception as e:  # noqa: BLE001
        self._json({"ok": False, "error": "%s: %s" % (type(e).__name__, e)}, 400)
