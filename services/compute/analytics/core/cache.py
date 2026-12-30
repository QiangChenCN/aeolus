#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""缓存访问层：原始层读取 + 进程内结果缓存。

2026-09-23 职责拆分（与「Python 只做大计算」一致）：

  · **读** —— 本进程直接读取输入端口：orders 读 PG `delivery_realtime` / `delivery_history`
        （2026-12-30 收敛后的**唯一**运单源，遗留 raw JSON 已删除，不再有文件回退）；
        sched 读本地 JSON；att（实时考勤）只读 PG 专用表 `biz.attendance_realtime`（2026-12-16 起）。
        load_attendance / latest_cache_time；原始 JSON 层不再包含考勤与违规。

  · **写** —— 全部在 NestJS（`RawCacheService`）：取数已归 Nest，原始层落盘时机即取数成功
    瞬间，格式（路径 / 非空判定）只写在 Nest 一侧。
    本模块（`analytics/core/cache.py`）只保留**读**（`load_raw` 等，计算的输入端口）与进程内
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
运单明细：`delivery_realtime`（当天）+ `delivery_history`（历史），一行一单 `raw_json`。
落盘文件：`apps/api/runtime/raw/sched_{team}_{date}.json`（仅剩排班一种）。
实时考勤：`biz.attendance_realtime`，每个 (stat_date, team_id) 一行 payload JSONB（清空重写）。
违规处罚明细：`biz.violation_realtime`（当天）+ `biz.violation`（历史），由考核域自行读取。

触发约定（2026-09-09 用户明确，仍然有效）：
  · 切站点 / 切维度  → 只读本地原始层重算，绝不实时拉取
  · 点「查询」按钮   → 才实时拉取，并刷新原始层
  · 排班目标当天不变 → 命中当天缓存即跳过拉取，一天只拉一次

本模块只提供只读输入端口与进程内结果缓存，不含取数 / 落盘逻辑。
"""
import os

from analytics.core.paths import ROOT, PY_HOME, _ROOT, dirs# noqa: E402,F401 <<<


import json
import datetime
import threading

from common.pg import connect

BJ = datetime.timezone(datetime.timedelta(hours=8))

# 目录约定（2026-09-11 重构：原始数据外迁到项目级共享目录，供多个看板复用）。
# ⚠️ 必须是 `apps/api/runtime/raw`，与唯一写入方（Nest RawCacheService）同目录。
#
# 2026-09-23 修正：原实现是 `dirname(dirname(__file__))/data`（本包的上级 + data），
# 落在 **python/dashboard/data**（代码目录内）。取数迁到 Nest 后，写入方是 Nest
# （写 apps/api/runtime/raw），两边不一致 → 刷新后 Nest 写了新数据，Python 仍读
# 代码目录里那份过期原始层，表现为「刷新显示成功，但看板数字一直停留在某个历史时刻那一版」。
_DATA_DIR = dirs.runtime("raw")

# 原始数据种类（读侧支持的 kind）。
# 2026-09-19 增加 violation：实时看板的「违规处罚明细」（投诉/差评/索赔口径数据源）。
# 2026-12-30 收敛：violation 读侧改为考核域直读 PG 表 violation_realtime / violation，
# 不再走原始 JSON —— 本模块不再支持该 kind。orders 是 PG 源（非文件），保留在列表里
# 表示「读侧认这个 kind」，它的数据来自 delivery_realtime / delivery_history 两张表。
# 实时考勤不在此列：它只读 biz.attendance_realtime，不走原始 JSON。
RAW_KINDS = ("orders", "sched")

# 回填标记：历史派生数据集（attend_ds_v2）反推出的考勤快照带 backfilled=true。
# 它只保留了「排班出勤看板」需要的字段（timeCode / workStatus / timeAttendanceVos），
# 缺 status(排班状态) / fullDayOnlineTime / fullDayDeliveryTime(背单时长) 等原始字段 ——
# 标准达成（骑手维度 / 站点报告）依赖这些字段，强行计算会给出**失真的达成率**，
# 因此读到该标记一律按「不可用」处理，明确报无数据，不给假数字。
BACKFILL_NOTE = ("该日期为历史回填数据（由旧派生数据集反推，缺排班状态 / 背单时长等考勤原始字段），"
                 "标准达成口径不可用；排班出勤看板可正常使用。")

# 原始层缺失说明：区分「当天后台同步尚未落盘」与「历史日期无上游接口」。
# 刷新只读本地，历史考勤没有上游历史接口 —— 历史缺源时不能提示用户点刷新。
TODAY_NO_SOURCE_NOTE = "今日原始层尚未同步到位，后台定时同步落盘后点「刷新数据」即可更新"
HISTORY_NO_SOURCE_NOTE = "该日期无考勤/运单原始层落盘（历史考勤无上游接口），不展示数据"


def no_source_note(date):
    """按日期返回原始层缺失说明，并给出是否应当提示刷新。"""
    is_today = (str(date) == today_ymd())
    return (TODAY_NO_SOURCE_NOTE if is_today else HISTORY_NO_SOURCE_NOTE), is_today


def today_ymd():
    """返回北京时间当天 YYYY-MM-DD。"""
    return datetime.datetime.now(BJ).strftime("%Y-%m-%d")


def _path(kind, team, date):
    """原始层文件路径。**只读路径**：不再 makedirs —— 目录由写入方（Nest）创建，
    读不到就是「还没刷新」，不该因为一次读就凭空造出目录。"""
    return os.path.join(_DATA_DIR, "%s_%s_%s.json" % (kind, team, date))


# ===================== 原始数据层：读（计算的输入端口）=====================
# kind 取值：
#   orders  运单明细原始行            list[dict]（来源：PG delivery_realtime / delivery_history）
#   sched   排班目标展平行            list[dict]（来源：apps/api/runtime/raw/sched_*.json，当天不变，每天只拉一次）
# 违规处罚明细不再属于原始层：读侧见 analytics.domains.assessment.violations（直读 PG 表）。
# 实时考勤单独走 load_attendance() → PG 专用表，不属于这里的 kind。


def _load_raw_file(kind, team, date):
    """读取原始 JSON（当前只有 sched）。"""
    p = _path(kind, team, date)
    if not os.path.exists(p):
        return None
    try:
        with open(p, "r", encoding="utf-8") as f:
            return json.load(f)
    except Exception:
        return None


def load_attendance(team, date=None):
    """实时考勤快照（PG 专用表唯一数据源）；无记录 / 查询失败返回 None。

    返回形状固定为 {"tc": <int|None>, "rows": [...], "fetched_at": ...}。
    """
    if date is None:
        date = today_ymd()
    con = connect()
    if con is None:
        return None
    try:
        with con.cursor() as cur:
            cur.execute(
                "SELECT payload FROM biz.attendance_realtime"
                " WHERE stat_date = %s AND team_id = %s",
                (str(date), str(team)),
            )
            row = cur.fetchone()
        if row is None:
            return None
        payload = row[0]
        if isinstance(payload, str):
            payload = json.loads(payload)
        return payload if isinstance(payload, dict) else None
    except Exception:
        return None
    finally:
        con.close()


def _orders_db_rows(team, date):
    """从 PG `delivery_realtime` + `delivery_history` 读运单原始行。

    team 为 None 时读全站（当前无调用方，保留以便枚举）；返回 list[dict] 或 None
    （无记录 / DB 不可用），与旧 raw JSON 的「缺源返回 None」语义一致。
    """
    con = connect()
    if con is None:
        return None
    try:
        with con.cursor() as cur:
            if team is None:
                cur.execute(
                    "SELECT raw_json FROM delivery_realtime WHERE stat_date = %s"
                    " UNION ALL SELECT raw_json FROM delivery_history WHERE stat_date = %s",
                    (str(date), str(date)),
                )
            else:
                cur.execute(
                    "SELECT raw_json FROM delivery_realtime WHERE stat_date = %s AND team_id = %s"
                    " UNION ALL SELECT raw_json FROM delivery_history WHERE stat_date = %s AND team_id = %s",
                    (str(date), str(team), str(date), str(team)),
                )
            db_rows = cur.fetchall()
        out = []
        for (txt,) in db_rows:
            try:
                row = json.loads(txt)
            except Exception:
                continue
            if isinstance(row, dict):
                out.append(row)
        return out or None
    except Exception:
        return None
    finally:
        con.close()


def _orders_db_exists(team, date):
    """PG 两表是否有该 (date, team) 的运单；DB 不可用返回 None。"""
    con = connect()
    if con is None:
        return None
    try:
        with con.cursor() as cur:
            cur.execute(
                "SELECT 1 FROM delivery_realtime WHERE stat_date = %s AND team_id = %s"
                " UNION ALL SELECT 1 FROM delivery_history WHERE stat_date = %s AND team_id = %s"
                " LIMIT 1",
                (str(date), str(team), str(date), str(team)),
            )
            return cur.fetchone() is not None
    except Exception:
        return None
    finally:
        con.close()


def orders_cached_teams(date):
    """该日期在运单唯一数据源（PG delivery_realtime + delivery_history）出现过的站点 id。"""
    out = set()
    con = connect()
    if con is not None:
        try:
            with con.cursor() as cur:
                cur.execute(
                    "SELECT team_id FROM delivery_realtime WHERE stat_date = %s"
                    " UNION SELECT team_id FROM delivery_history WHERE stat_date = %s",
                    (str(date), str(date)),
                )
                out.update(str(r[0]) for r in cur.fetchall() if r[0])
        except Exception:
            pass
        finally:
            con.close()
    return sorted(out)


def load_raw(kind, team, date=None):
    """读取原始数据（orders/sched）；不存在 / 损坏返回 None。

    orders 只读 PG `delivery_realtime` / `delivery_history`（唯一运单源，2026-12-30 收敛后
    不再有 JSON 文件回退）；sched 读本地 JSON。实时考勤请直接用 load_attendance()。
    """
    if date is None:
        date = today_ymd()
    if kind == "orders":
        return _orders_db_rows(team, date)
    return _load_raw_file(kind, team, date)


def raw_exists(kind, team, date=None):
    if date is None:
        date = today_ymd()
    if kind == "orders":
        return bool(_orders_db_exists(team, date))
    return os.path.exists(_path(kind, team, date))


def _parse_db_fetched_at(value):
    """把 PG 里的北京时间字符串（2026-12-16T18:28:24）转成可比较的 datetime。"""
    if not value:
        return None
    try:
        return datetime.datetime.strptime(str(value)[:19].replace("T", " "), "%Y-%m-%d %H:%M:%S").replace(tzinfo=BJ)
    except Exception:
        return None


def _att_db_time(team, date, all_teams=False):
    """实时考勤专用表里的取数时间；无连接/无记录返回 None。"""
    con = connect()
    if con is None:
        return None
    try:
        with con.cursor() as cur:
            if all_teams:
                cur.execute(
                    "SELECT MAX(fetched_at) FROM biz.attendance_realtime WHERE stat_date = %s",
                    (str(date),),
                )
            else:
                cur.execute(
                    "SELECT fetched_at FROM biz.attendance_realtime"
                    " WHERE stat_date = %s AND team_id = %s",
                    (str(date), str(team)),
                )
            row = cur.fetchone()
        return _parse_db_fetched_at(row[0] if row else None)
    except Exception:
        return None
    finally:
        con.close()


def _orders_db_time(team, date, all_teams=False):
    """运单两表里的写入时间（实时表 created_at / 历史表 captured_at）；无记录返回 None。"""
    con = connect()
    if con is None:
        return None
    try:
        with con.cursor() as cur:
            if all_teams:
                cur.execute(
                    "SELECT MAX(t) FROM ("
                    " SELECT MAX(created_at) AS t FROM delivery_realtime WHERE stat_date = %s"
                    " UNION ALL SELECT MAX(captured_at) AS t FROM delivery_history WHERE stat_date = %s"
                    " ) s",
                    (str(date), str(date)),
                )
            else:
                cur.execute(
                    "SELECT MAX(t) FROM ("
                    " SELECT MAX(created_at) AS t FROM delivery_realtime WHERE stat_date = %s AND team_id = %s"
                    " UNION ALL SELECT MAX(captured_at) AS t FROM delivery_history WHERE stat_date = %s AND team_id = %s"
                    " ) s",
                    (str(date), str(team), str(date), str(team)),
                )
            row = cur.fetchone()
        return _parse_db_fetched_at(row[0] if row else None)
    except Exception:
        return None
    finally:
        con.close()


def _file_mtime(kind, team, date):
    p = _path(kind, team, date)
    if not os.path.exists(p):
        return None
    try:
        return datetime.datetime.fromtimestamp(os.path.getmtime(p), BJ).replace(microsecond=0)
    except Exception:
        return None


def latest_cache_time(team, date=None):
    """各源最近一次取数时间（北京 `YYYY-MM-DD HH:MM:SS`）：att 取专用表 fetched_at，
    orders 取 PG 两表写入时间，sched 取 JSON mtime；全无返回 None。
    """
    if date is None:
        date = today_ymd()
    latest = _att_db_time(team, date)
    orders_dt = _orders_db_time(team, date)
    if orders_dt is not None and (latest is None or orders_dt > latest):
        latest = orders_dt
    sched_dt = _file_mtime("sched", team, date)
    if sched_dt is not None and (latest is None or sched_dt > latest):
        latest = sched_dt
    return latest.strftime("%Y-%m-%d %H:%M:%S") if latest else None


def latest_cache_time_all(date=None):
    """所有站点最近一次取数时间（北京 `YYYY-MM-DD HH:MM:SS`）：att 取专用表，
    orders 取 PG 两表写入时间，sched 取 JSON mtime；全无返回 None。
    """
    if date is None:
        date = today_ymd()
    latest = _att_db_time(None, date, all_teams=True)
    orders_dt = _orders_db_time(None, date, all_teams=True)
    if orders_dt is not None and (latest is None or orders_dt > latest):
        latest = orders_dt
    if os.path.isdir(_DATA_DIR):
        suffix = "_%s.json" % date
        try:
            for fn in os.listdir(_DATA_DIR):
                if not fn.startswith("sched_") or not fn.endswith(suffix):
                    continue
                mt = os.path.getmtime(os.path.join(_DATA_DIR, fn))
                dt = datetime.datetime.fromtimestamp(mt, BJ).replace(microsecond=0)
                if latest is None or dt > latest:
                    latest = dt
        except Exception:
            pass
    return latest.strftime("%Y-%m-%d %H:%M:%S") if latest else None


# ===================== 原始数据层：写 —— 已迁 NestJS（RawCacheService）=====================
# Python 不再写原始层；落盘由 Nest 的刷新编排统一完成：只有排班还写 JSON
# （runtime/raw/sched_*.json），运单写 PG delivery_realtime / delivery_history，
# 实时考勤写 `attendance_realtime`（RefreshAllService.fetchAttendance），本模块只保留读。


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
