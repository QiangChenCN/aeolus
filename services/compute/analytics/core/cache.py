#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""缓存访问层：原始层读取（本地）+ 落盘（委托 Nest）+ 进程内结果缓存。

2026-09-23 职责拆分（与「Python 只做大计算」一致）：

  · **读** —— 本进程直接读文件，这是计算的**输入端口**：
        load_raw / raw_exists / latest_cache_time
    计算的输入就在本地磁盘上，绕一圈 HTTP 没有收益。

  · **写** —— 全部在 NestJS（`RawCacheService`）：取数已归 Nest，原始层落盘时机即取数成功
    瞬间，格式（路径 / 非空判定 / 违规明细的 `fetch_ok` 包装）只写在 Nest 一侧。
    本模块（`analytics/cache.py`）只保留**读**（`load_raw` 等，计算的输入端口）与进程内
    结果缓存，**不再写原始层**。

  · **进程内结果缓存** —— `get_result` / `put_result` / `clear_results` **不迁**：
    它是计算进程内的 memoization（省掉反复 json.load 数 MB 原始 JSON + 全量扫描 + 聚合）。
    迁到 Nest 等于让 Nest 缓存 Python 的内存对象，没有意义。
  · **失效协同** —— Nest 写 raw / 改配置后递增共享 `cache-generation.json`，本模块命中前
    自行校验代号；不再依赖 HTTP 推失效（gunicorn 多 worker 下一次请求只能清一个进程）。

⚠️ **结果层已删除**：原 `analytics/cache/{rider,ach}_*.json` 与配套的 `save()`
  一并移除 —— 迁移时核实全仓**无任何读取方**（Python 无 `CACHE.load(` 调用，前端与 Nest
  也不读这些文件），是 write-only 死物。若将来需要结果级快照，应走 Nest 侧并提供读取方。

缓存键：(kind, team_id, date)，date 默认 = 北京时间当天。
落盘文件：`apps/api/runtime/raw/{kind}_{team}_{date}.json`（四类原始数据同目录同生命周期）。

触发约定（2026-09-09 用户明确，仍然有效）：
  · 切站点 / 切维度  → 只读本地原始层重算，绝不实时拉取
  · 点「查询」按钮   → 才实时拉取，并刷新原始层
  · 排班目标当天不变 → 命中当天缓存即跳过拉取，一天只拉一次

本模块只做「读写文件 / 转发落盘」，不含任何取数 / 业务逻辑。
"""
import os

from analytics.core.paths import ROOT, PY_HOME, _ROOT, dirs# noqa: E402,F401 <<<


import json
import datetime
import threading

BJ = datetime.timezone(datetime.timedelta(hours=8))

# 目录约定（2026-09-11 重构：原始数据外迁到项目级共享目录，供多个看板复用）。
# ⚠️ 必须是 `apps/api/runtime/raw`，与唯一写入方（Nest RawCacheService）同目录。
#
# 2026-09-23 修正：原实现是 `dirname(dirname(__file__))/data`（本包的上级 + data），
# 落在 **python/dashboard/data**（代码目录内）。取数迁到 Nest 后，写入方是 Nest
# （写 apps/api/runtime/raw），两边不一致 → 刷新后 Nest 写了新数据，Python 仍读
# 代码目录里那份过期原始层，表现为「刷新显示成功，但看板数字一直停留在某个历史时刻那一版」。
_DATA_DIR = dirs.runtime("raw")

# 原始数据种类（落盘到 apps/api/runtime/raw）。
# 2026-09-19 增加 violation：实时看板的「违规处罚明细」（投诉/差评/索赔口径数据源）。
RAW_KINDS = ("orders", "sched", "att", "violation")


def today_ymd():
    """返回北京时间当天 YYYY-MM-DD。"""
    return datetime.datetime.now(BJ).strftime("%Y-%m-%d")


def _path(kind, team, date):
    """原始层文件路径。**只读路径**：不再 makedirs —— 目录由写入方（Nest）创建，
    读不到就是「还没刷新」，不该因为一次读就凭空造出目录。"""
    return os.path.join(_DATA_DIR, "%s_%s_%s.json" % (kind, team, date))


# ===================== 原始数据层：读（计算的输入端口）=====================
# kind 取值：
#   orders  运单明细原始行            list[dict]
#   sched   排班目标展平行            list[dict]   （当天不变，每天只拉一次）
#   att     实时考勤原始快照          dict {"tc": <int>, "rows": [...], "fetched_at": ...}
#   violation 违规处罚明细            dict {"date":..., "team_id":..., "fetched_at":...,
#                                            "fetch_ok":..., "fetch_error":..., "rows": [...]}
#                                     （包一层 dict 使「已刷新但 0 条」与「未刷新」可区分）


def load_raw(kind, team, date=None):
    """读取原始数据；不存在 / 损坏返回 None。"""
    if date is None:
        date = today_ymd()
    p = _path(kind, team, date)
    if not os.path.exists(p):
        return None
    try:
        with open(p, "r", encoding="utf-8") as f:
            return json.load(f)
    except Exception:
        return None


def raw_exists(kind, team, date=None):
    if date is None:
        date = today_ymd()
    return os.path.exists(_path(kind, team, date))


def latest_cache_time(team, date=None):
    """取原始层各源（orders/sched/att/violation）中最近一次文件落盘的时间，
    北京时间，格式 `YYYY-MM-DD HH:MM:SS`（如 `2026-09-09 20:45:15`）。

    用于前端展示「实时数据未刷新 · 缓存：{时间} · 点查询按钮实时数据已刷新」。
    各源均无时返回 None（缓存未建立）。
    """
    if date is None:
        date = today_ymd()
    latest = None
    for kind in RAW_KINDS:
        p = _path(kind, team, date)
        if not os.path.exists(p):
            continue
        try:
            mt = os.path.getmtime(p)
            dt = datetime.datetime.fromtimestamp(mt, BJ).replace(microsecond=0)
            if latest is None or dt > latest:
                latest = dt
        except Exception:
            pass
    return latest.strftime("%Y-%m-%d %H:%M:%S") if latest else None


def latest_cache_time_all(date=None):
    """所有站点、各源原始文件中最近一次落盘时间（北京时间，`YYYY-MM-DD HH:MM:SS`）。

    用于「全部站点」报表展示统一的取数时间；无文件返回 None。
    """
    if date is None:
        date = today_ymd()
    if not os.path.isdir(_DATA_DIR):
        return None
    latest = None
    suffix = "_%s.json" % date
    try:
        for fn in os.listdir(_DATA_DIR):
            if not fn.endswith(suffix):
                continue
            try:
                mt = os.path.getmtime(os.path.join(_DATA_DIR, fn))
                dt = datetime.datetime.fromtimestamp(mt, BJ).replace(microsecond=0)
                if latest is None or dt > latest:
                    latest = dt
            except Exception:
                pass
    except Exception:
        pass
    return latest.strftime("%Y-%m-%d %H:%M:%S") if latest else None


# ===================== 原始数据层：写 —— 已迁 NestJS（RawCacheService）=====================
# Python 不再写原始层；落盘由 Nest 的刷新编排（RefreshAllService.fetchSchedule /
# fetchAttendance）与配送超时刷新（DeliveryTimeoutRefreshService）统一完成，本模块只保留读。


# ===================== 进程内结果缓存 =====================
# 解决「切站点 / 切维度 / 首屏加载」每次都重新读数 MB 原始 JSON + 重跑聚合的体感卡顿。
# 生命周期：Nest 写 raw / 改配置后递增共享 generation，本模块命中前校验；
# 命中即返回浅拷贝（覆盖 source 字段），不改动缓存中的原对象。
#
# TTL 仍是最终兜底：generation 文件读写异常时，结果最多 60 秒后也会自动重算。
_RESULT_LOCK = threading.Lock()
_RESULT_CACHE = {}      # key=(module, team, date, month, source) -> 聚合结果 dict
_RESULT_TS = {}         # 同上 key -> 写入时间戳（秒），用于 TTL 过期
_RESULT_GEN = {}        # 同上 key -> (global_gen, team_gen)
_RESULT_TTL = 60        # 秒；实时看板数据最多 60s 后自动重算

_GEN_FILE = dirs.runtime("cache-generation.json")
_GEN_LOCK = threading.Lock()
_GEN_STATE = {"mtime_ns": None, "global": 0, "teams": {}}


def _gen_int(v):
    try:
        n = int(v)
        return n if n >= 0 else 0
    except (TypeError, ValueError):
        return 0


def _generation():
    """读取 Nest 写入的共享代号；按 mtime 缓存，跨 worker 也能看到最新值。"""
    try:
        mtime_ns = os.stat(_GEN_FILE).st_mtime_ns
    except OSError:
        mtime_ns = None
    with _GEN_LOCK:
        if _GEN_STATE["mtime_ns"] == mtime_ns:
            return _GEN_STATE["global"], _GEN_STATE["teams"]
        data = {"global": 0, "teams": {}}
        if mtime_ns is not None:
            try:
                with open(_GEN_FILE, "r", encoding="utf-8") as f:
                    raw = json.load(f)
                if isinstance(raw, dict):
                    data["global"] = _gen_int(raw.get("global"))
                    teams = raw.get("teams")
                    if isinstance(teams, dict):
                        data["teams"] = {str(k): _gen_int(v) for k, v in teams.items()}
            except Exception:
                pass
        _GEN_STATE.clear()
        _GEN_STATE.update({"mtime_ns": mtime_ns, **data})
        return data["global"], data["teams"]


def _result_key(module, team_id, date, month, source):
    return (module, str(team_id), str(date), str(month), str(source))


def _team_gen(teams, team_id, date):
    return teams.get("%s:%s" % (team_id, date), 0)


def get_result(module, team_id, date, month=None, source="cache"):
    """命中进程内结果缓存则返回浅拷贝；共享 generation 变化 / TTL 过期均视为未命中。"""
    k = _result_key(module, team_id, date, month, source)
    g_global, g_teams = _generation()
    expected_gen = (g_global, _team_gen(g_teams, team_id, date))
    with _RESULT_LOCK:
        v = _RESULT_CACHE.get(k)
        ts = _RESULT_TS.get(k)
        if v is not None and _RESULT_GEN.get(k) != expected_gen:
            # 代号变了：立刻丢弃旧结果，避免每个 worker 各自缓存一份过期数据。
            _RESULT_CACHE.pop(k, None)
            _RESULT_TS.pop(k, None)
            _RESULT_GEN.pop(k, None)
            v = None
            ts = None
    if v is None or ts is None:
        return None
    if (datetime.datetime.now().timestamp() - ts) > _RESULT_TTL:
        return None
    out = dict(v)
    out["source"] = source
    return out


def put_result(module, team_id, date, month, source, value):
    """写入进程内结果缓存，并记录当前共享 generation。"""
    k = _result_key(module, team_id, date, month, source)
    g_global, g_teams = _generation()
    expected_gen = (g_global, _team_gen(g_teams, team_id, date))
    with _RESULT_LOCK:
        _RESULT_CACHE[k] = value
        _RESULT_TS[k] = datetime.datetime.now().timestamp()
        _RESULT_GEN[k] = expected_gen
    return value


def clear_results():
    """清空全部进程内结果缓存（兼容旧调用；配置变更现由 Nest 递增全局代号）。"""
    with _RESULT_LOCK:
        _RESULT_CACHE.clear()
        _RESULT_TS.clear()
        _RESULT_GEN.clear()


def invalidate_results(team_id, date):
    """兼容旧调用：直接清掉本进程该 team/date 的结果缓存。

    正常链路已不再走 Nest HTTP 回调；Nest 写 raw 后递增共享 generation，
    `get_result` 自己校验。此函数保留给测试/本地工具直接清理内存。
    """
    tid, d = str(team_id), str(date)
    with _RESULT_LOCK:
        drop = [k for k in _RESULT_CACHE if k[1] == tid and k[2] == d]
        for k in drop:
            _RESULT_CACHE.pop(k, None)
            _RESULT_TS.pop(k, None)
            _RESULT_GEN.pop(k, None)
