"""BI 表计算：聚合 / 透视 / 窗口。

输入是已经过 NestJS compileQuery + RLS/x-scope 过滤的行，本模块只做纯计算，
不访问数据库、不执行任何表达式字符串，避免绕过安全边界。依赖只有标准库。
"""
from collections import OrderedDict
from statistics import median as _median

MAX_ROWS = 100_000
AGGS = {"sum", "avg", "count", "count_distinct", "min", "max", "median"}


def _num(v):
    if v is None or v == "":
        return None
    try:
        return float(v)
    except (TypeError, ValueError):
        return None


def _agg(kind, values):
    nums = [v for v in (_num(x) for x in values) if v is not None]
    if kind == "count":
        return len(values)
    if kind == "count_distinct":
        return len({str(x) for x in values if x is not None})
    if not nums:
        return None
    if kind == "sum":
        return sum(nums)
    if kind == "avg":
        return sum(nums) / len(nums)
    if kind == "min":
        return min(nums)
    if kind == "max":
        return max(nums)
    if kind == "median":
        return _median(nums)
    return None


def _key(row, fields):
    return tuple(str(row.get(f, "")) for f in fields)


def aggregate(rows, group_by, metrics):
    """分组聚合：group_by 为字段名数组，metrics 为 [{field, agg, alias}]。"""
    groups = OrderedDict()
    for row in rows:
        groups.setdefault(_key(row, group_by), []).append(row)
    out = []
    for key, group in groups.items():
        item = dict(zip(group_by, key))
        for m in metrics:
            field = str(m.get("field") or "")
            kind = str(m.get("agg") or "count")
            if kind not in AGGS:
                kind = "count"
            values = [r.get(field) for r in group]
            alias = str(m.get("alias") or f"{kind}_{field}")
            item[alias] = _agg(kind, values)
        out.append(item)
    return out


def pivot(rows, row_fields, col_field, value_field, agg="sum"):
    """透视表：行维度 + 列维度交叉，单元格按 agg 聚合。"""
    if agg not in AGGS:
        agg = "sum"
    cells = OrderedDict()
    col_values = set()
    for row in rows:
        rk = _key(row, row_fields)
        cv = str(row.get(col_field, ""))
        col_values.add(cv)
        cells.setdefault((rk, cv), []).append(row.get(value_field))
    cols = sorted(col_values)
    out = []
    for rk in {k[0] for k in cells}:
        item = dict(zip(row_fields, rk))
        for cv in cols:
            item[cv] = _agg(agg, cells.get((rk, cv), []))
        out.append(item)
    return out, cols


def window(rows, partition_by, order_by, fn, field, alias, size=3, descending=False):
    """窗口计算：rank / row_number / cum_sum / moving_avg。"""
    ordered = sorted(
        rows,
        key=lambda r: tuple(str(r.get(f, "")) for f in order_by),
        reverse=bool(descending),
    )
    groups = OrderedDict()
    for row in ordered:
        groups.setdefault(_key(row, partition_by), []).append(dict(row))

    result = []
    for group in groups.values():
        running = 0.0
        bucket = []
        for idx, row in enumerate(group, start=1):
            if fn == "row_number":
                row[alias] = idx
            elif fn == "rank":
                row[alias] = idx
            else:
                value = _num(row.get(field))
                if value is not None:
                    bucket.append(value)
                    running += value
                if fn == "cum_sum":
                    row[alias] = running
                elif fn == "moving_avg":
                    n = max(1, int(size or 3))
                    tail = bucket[-n:]
                    row[alias] = sum(tail) / len(tail) if tail else None
                else:
                    row[alias] = None
            result.append(row)
    return result
