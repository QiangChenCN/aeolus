#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""时段出勤 —— 各时段起止时间 / 单量要求 / 时段权重配置（按月组织）。

存储方案：单文件单月。每月一个 JSON，文件名即体现月份归属：
    analytics/core/period_config_YYYY-MM.json

选择该方案的理由（性能 / 可维护性权衡）：
  - 配置体量极小（单月 ≤ 数十个时段），单文件 JSON 足够，无需分片或数据库；
  - 月份归属直接写在文件名上，运维/排障一眼可辨，互不串扰；
  - 历史月份天然隔离：计算侧只读，写入由 Nest 配置端点统一负责。

文件结构：
  {
    "schema_version": 3,
    "month": "2026-09",
    "updated_at": "ISO8601",
    "periods": [
      {"start": "00:00", "end": "01:30", "name": "凌晨1", "orders": 1, "weight": 100,
       "coefficient": 1.0, "period_duration_h": 1.5, "effective_online_req_h": 1.5},
      ...
    ]
  }

两个「时长」概念（务必区分，实现中不得混淆）：
  - period_duration_h       时段时长 = 结束 − 开始（左闭右开 [start, end)），自动计算，非考核目标；
  - effective_online_req_h  有效在线时长要求 = 该时段内骑手需达成的有效在线时长，是考核目标值，
                            可编辑（落盘），缺省取时段时长。

时段权重 weight：百分比系数（0–100），缺省 100，可编辑，须在 0–100 之间。
时段系数 coefficient：乘数系数（0–10），缺省 1.0，可编辑，须在 0–10 之间；与 weight 是不同参数。

未保存月份口径（2026-11-10 起，不回落默认）：
  文件缺失时 load() 返回 periods=[] 且 configured=False；计算侧据此判定「该月未配置时段」，
  不回落任何内置默认规则，也不静默产出「全时段未配置、达成率 0」的假数据。
  调用方须显式处理 configured=False / periods 为空，并提示用户到「考核设置 → 时段设置」保存配置。

对外接口：
  current_month()          -> "YYYY-MM"
  load(month=None)         -> {schema_version, month, updated_at, configured, periods, editable}
  unconfigured_note(month, configured=False) -> 无时段规则月份的统一提示文案
  norm_weight(v)           -> 时段权重归一化（0-100，缺省/非法 100）
  norm_coefficient(v)      -> 时段系数归一化（0-10，缺省/非法 1.0）

写入由 Nest ConfigService 统一负责；本模块只做计算侧只读解析。
"""
import os

from analytics.core.paths import ROOT, PY_HOME, _ROOT  # noqa: E402,F401 <<<


import json
import datetime

_HERE = os.path.dirname(os.path.abspath(__file__))
_PREFIX = "period_config_"
_SUFFIX = ".json"


def current_month():
    """当前真实月份（本地时区），作为「可编辑」的分界。"""
    return datetime.date.today().strftime("%Y-%m")


def _path_for(month):
    return os.path.join(_HERE, _PREFIX + month + _SUFFIX)


def _duration_h(start, end):
    """左闭右开区间 [start, end) 的时长（小时）= 时段时长，支持跨日。

    当 end < start 时，视为 end 为次日（加 1440 分钟）。
    当 start == end 时（如 00:00-00:00），视为正好跨到次日，时长为 24 小时。
    因右端点不含，[00:00,00:00) 即一整天。
    """
    sh, sm = start.split(":")
    eh, em = end.split(":")
    mins = (int(eh) * 60 + int(em)) - (int(sh) * 60 + int(sm))
    if mins <= 0:
        mins += 1440
    return round(mins / 60.0, 2)


def _editable_for(month):
    return month >= current_month()


def unconfigured_note(month, configured=False):
    """无时段规则月份的统一提示文案（计算侧与接口层共用，避免口径分叉）。

    configured=True 表示用户已显式保存过空配置，文案需区分「没保存」与「保存为空」。
    """
    m = str(month)[:7]
    if configured:
        return "%s 月份已保存为空配置（无任何时段），如需参与考核请到「考核设置 → 时段设置」添加时段" % m
    return "%s 月份未配置时段，请到「考核设置 → 时段设置」保存配置后刷新" % m


def norm_weight(v):
    """时段权重归一化（0-100）；缺失 / 非法 / 越界一律回落 100（等价于不降权）。

    配置侧与计算侧共用，避免各模块各写一份兜底逻辑。
    """
    try:
        if v is None or v == "":
            return 100.0
        w = float(v)
        if w < 0 or w > 100:
            return 100.0
        return round(w, 2)
    except (ValueError, TypeError):
        return 100.0


def norm_coefficient(v):
    """时段系数归一化（0-10）；缺失 / 非法 / 越界一律回落 1.0（等价于不加成）。

    配置侧与计算侧共用；旧缓存的时段列不含该字段时据此兜底。
    """
    try:
        if v is None or v == "":
            return 1.0
        c = float(v)
        if c < 0 or c > 10:
            return 1.0
        return round(c, 2)
    except (ValueError, TypeError):
        return 1.0


def _read(month):
    p = _path_for(month)
    if not os.path.exists(p):
        return None
    try:
        with open(p, encoding="utf-8") as f:
            d = json.load(f)
    except Exception:
        # 损坏文件不抛，交上层按缺失处理
        return None
    if not isinstance(d.get("periods"), list):
        return None
    return d


def load(month=None):
    """读取某月配置（缺省=当前月）。

    返回字段：
      month        实际月份
      periods      时段列表（文件缺失 / 损坏时为空列表，不回落任何默认规则）
      configured   该月是否已保存过配置（文件存在即为 True，即便 periods 为空）
      updated_at   最近更新时间（缺失时为 None）
      editable     该月是否可编辑（month < 当前月 -> False）

    时段时长 period_duration_h 始终由起止时间重算（避免落盘冗余字段漂移）；
    有效在线时长要求 effective_online_req_h 缺省取时段时长（兼容旧文件 duration_h）；
    时段权重 weight 缺省 100（旧文件 1.0 视为 100）；
    时段系数 coefficient 缺省 1.0。
    """
    month = month or current_month()
    d = _read(month)
    if d is None:
        # 未保存月份：无默认兜底，直接给空规则；计算侧据此走「未配置」口径。
        periods = []
        updated_at = None
    else:
        periods = [dict(x) for x in d.get("periods", [])]
        updated_at = d.get("updated_at")
    for p in periods:
        # 时段时长 = 结束 − 开始（左闭右开），自动计算
        try:
            p["period_duration_h"] = _duration_h(p["start"], p["end"])
        except Exception:
            p["period_duration_h"] = None
        # 有效在线时长要求：优先用已存值，否则用旧 duration_h 兜底，再否则用时段时长
        if p.get("effective_online_req_h") is None:
            p["effective_online_req_h"] = p.get("duration_h", p["period_duration_h"])
        try:
            p["effective_online_req_h"] = round(float(p["effective_online_req_h"]), 2)
        except Exception:
            p["effective_online_req_h"] = p["period_duration_h"]
        # 时段权重：百分比（0-100），缺省 100，旧文件 1.0 视为 100
        try:
            weight = float(p.get("weight") if p.get("weight") is not None else 100)
            if weight < 0 or weight > 100:
                weight = 100
            p["weight"] = round(weight, 2)
        except Exception:
            p["weight"] = 100
        # 时段系数：乘数（0-10），缺省 1.0，兼容旧文件缺字段
        p["coefficient"] = norm_coefficient(p.get("coefficient"))
    return {
        "schema_version": 3,
        "month": month,
        "updated_at": updated_at,
        "configured": d is not None,
        "periods": periods,
        "editable": _editable_for(month),
    }




if __name__ == "__main__":
    import json as _json
    print("current:", current_month())
    print(_json.dumps(load(), ensure_ascii=False, indent=2))
