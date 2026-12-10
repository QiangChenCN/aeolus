"""BI 预聚合纯计算：按维度分组统计指标，不访问数据库。"""
from collections import defaultdict

MAX_ROWS = 100_000
AGGS = ("sum", "avg", "count", "min", "max")


def aggregate(rows, dimensions, metrics):
    """rows 为查询结果行；dimensions 为维度字段名；metrics 为 {field, agg} 列表。"""
    if not isinstance(rows, list) or len(rows) > MAX_ROWS:
        raise ValueError("rows 必须是数组且不超过 %d 行" % MAX_ROWS)
    dims = [str(d) for d in (dimensions or []) if d]
    metrics = [m for m in (metrics or []) if isinstance(m, dict) and m.get("field")]
    if not metrics:
        raise ValueError("至少提供一个指标字段")

    groups = defaultdict(lambda: {"_count": 0, "_values": defaultdict(list)})
    for row in rows[:MAX_ROWS]:
        if not isinstance(row, dict):
            continue
        key = tuple("" if row.get(d) is None else str(row.get(d)) for d in dims) or ("__all__",)
        bucket = groups[key]
        bucket["_count"] += 1
        for metric in metrics:
            value = row.get(metric["field"])
            if value is None or value == "":
                continue
            try:
                bucket["_values"][metric["field"]].append(float(value))
            except (TypeError, ValueError):
                continue

    out = []
    for key, bucket in groups.items():
        item = {}
        if dims:
            item.update(zip(dims, key))
        item["_count"] = bucket["_count"]
        for metric in metrics:
            field = str(metric["field"])
            alias = str(metric.get("alias") or field)
            values = bucket["_values"].get(field, [])
            agg = metric.get("agg") or "sum"
            if agg == "count":
                item[alias] = len(values)
            elif agg == "avg":
                item[alias] = sum(values) / len(values) if values else 0
            elif agg == "min":
                item[alias] = min(values) if values else 0
            elif agg == "max":
                item[alias] = max(values) if values else 0
            elif agg == "sum":
                item[alias] = sum(values)
            else:
                raise ValueError("不支持的聚合方式：" + str(agg))
        out.append(item)
    return out
