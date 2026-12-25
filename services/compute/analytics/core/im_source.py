from analytics.core.paths import ROOT, PY_HOME, _ROOT  # noqa: E402,F401 <<<


"""IM 电联看板数据读取层（PostgreSQL only，不再保留 SQLite）。

落库由 Nest ImContactStoreService 写入（PG 同源），按 送达日期+骑手id 去重累计；
同时 Nest 每月导出可读备份 `apps/api/runtime/IM电联明细.YYYY-MM.json`（对账用，本模块不直接读）。
本模块只做读取（计算的输入端口）：
    · load_rows(start, end) 按区间（或全量）取扁平 dict 列表；
    · fetch_status() 取数状态（是否失败 / 取数时间 / 已落盘区间 / 累计条数）。
rows 键为 Quark 报表字段中文名（见下方 F_* 常量），计数字段已是数字，比率为百分数。

未配置 DATABASE_URL 时 connect() 返回 None，load_rows/fetch_status 返回 None（优雅降级，不回退 SQLite）。
"""

import json
from analytics.core import field_dicts as FD
from common.pg import connect, pg_configured

# ---- 字段中文键（与 Nest 落盘行、Quark 报表 473269 字段配置一一对应）----
# 事实源：packages/shared/src/dicts/quark-im-fields.json（与 NestJS 侧共用同一份，
# Python 只读派生；常量名 → 中文列名的对应关系由 JSON 的 py 字段给出）。
F_DATE = FD.QUARK_IM_LABELS["F_DATE"]
F_WAR_ZONE = FD.QUARK_IM_LABELS["F_WAR_ZONE"]
F_CITY = FD.QUARK_IM_LABELS["F_CITY"]
F_TEAM_ID = FD.QUARK_IM_LABELS["F_TEAM_ID"]
F_TEAM_NAME = FD.QUARK_IM_LABELS["F_TEAM_NAME"]
F_ZONE_ID = FD.QUARK_IM_LABELS["F_ZONE_ID"]
F_ZONE_NAME = FD.QUARK_IM_LABELS["F_ZONE_NAME"]
F_CAPACITY_LINE = FD.QUARK_IM_LABELS["F_CAPACITY_LINE"]
F_AGENT_ID = FD.QUARK_IM_LABELS["F_AGENT_ID"]
F_AGENT_NAME = FD.QUARK_IM_LABELS["F_AGENT_NAME"]
F_RIDER_ID = FD.QUARK_IM_LABELS["F_RIDER_ID"]
F_RIDER_NAME = FD.QUARK_IM_LABELS["F_RIDER_NAME"]
F_CALL_RATE = FD.QUARK_IM_LABELS["F_CALL_RATE"]
F_IM_REPLY_RATE = FD.QUARK_IM_LABELS["F_IM_REPLY_RATE"]
F_IM_REPLY_CNT = FD.QUARK_IM_LABELS["F_IM_REPLY_CNT"]
F_IM_CONSULT_CNT = FD.QUARK_IM_LABELS["F_IM_CONSULT_CNT"]
F_CALL_EXCLUDED = FD.QUARK_IM_LABELS["F_CALL_EXCLUDED"]
F_AFTER_EXCLUDE_ORDERS = FD.QUARK_IM_LABELS["F_AFTER_EXCLUDE_ORDERS"]
F_VALID_CALL_ORDERS = FD.QUARK_IM_LABELS["F_VALID_CALL_ORDERS"]

# 计数字段（跨行求和用；两个比率为派生量，禁止跨行平均）
COUNT_FIELDS = FD.QUARK_IM_COUNT_FIELDS


def fetch_status():
    """取数状态（供看板区分「从未拉取」与「本次拉取失败」并给出可操作提示）。

    数据源 = PostgreSQL（与 Nest 落盘 / 计算读侧同源）：
      · last_fetch_ok      '1' / '0' / 缺省（从未落盘）
      · last_fetch_error / last_fetched_at  见 im_contact_meta 表
      · start/end = 库内已落盘数据的最小/最大 送达日期（即"已落盘区间"）
    未配置 DATABASE_URL / 连接失败 / 无记录 → None（视为从未拉取）。
    """
    con = connect()
    if con is None:
        return None
    try:
        with con.cursor() as cur:
            ok_raw = cur.execute(
                "SELECT v FROM im_contact_meta WHERE k='last_fetch_ok'"
            ).fetchone()
            err_raw = cur.execute(
                "SELECT v FROM im_contact_meta WHERE k='last_fetch_error'"
            ).fetchone()
            fa_raw = cur.execute(
                "SELECT v FROM im_contact_meta WHERE k='last_fetched_at'"
            ).fetchone()
            rng = cur.execute(
                "SELECT MIN(stat_date), MAX(stat_date) FROM im_contact_records"
            ).fetchone()
            cnt = cur.execute("SELECT COUNT(*) FROM im_contact_records").fetchone()
        ok_v = ok_raw[0] if ok_raw else None
        fetch_ok = True if ok_v == "1" else (False if ok_v == "0" else None)
        return {
            "fetch_ok": fetch_ok,
            "fetch_error": (err_raw[0] if err_raw else "") or None,
            "start": (rng[0] if rng else None) or None,
            "end": (rng[1] if rng else None) or None,
            "fetched_at": (fa_raw[0] if fa_raw else "") or None,
            "total": (cnt[0] if cnt else 0) or 0,
        }
    except Exception:
        return None
    finally:
        con.close()


def load_rows(start=None, end=None):
    """读 IM 电联明细原始行（Nest 已累计落库到 PostgreSQL）。

    返回 list[dict]；不可用返回 None，不可用包含：
      · 未配置 DATABASE_URL / 连接失败；
      · 本次取数失败（last_fetch_ok='0'，Nest 置位，历史数据保留但不当有效数据）。
    指定 [start, end]（YYYY-MM-DD）只取该区间；否则取全量（由 board 按展示区间过滤 + 算环比）。
    """
    con = connect()
    if con is None:
        return None
    try:
        with con.cursor() as cur:
            ok_raw = cur.execute(
                "SELECT v FROM im_contact_meta WHERE k='last_fetch_ok'"
            ).fetchone()
            if ok_raw and ok_raw[0] == "0":
                return None
            if start and end:
                rows = cur.execute(
                    "SELECT raw_json FROM im_contact_records "
                    "WHERE stat_date >= %s AND stat_date <= %s ORDER BY stat_date, rider_id",
                    (start, end),
                ).fetchall()
            else:
                rows = cur.execute(
                    "SELECT raw_json FROM im_contact_records ORDER BY stat_date, rider_id"
                ).fetchall()
        return [json.loads(r[0]) for r in rows]
    except Exception:
        return None
    finally:
        con.close()


def to_num(v):
    """宽松数值化：None/空/非法 → 0.0；数字字符串（含 '1,234'/'85.3%'）→ float。"""
    if v is None:
        return 0.0
    if isinstance(v, bool):
        return 1.0 if v else 0.0
    if isinstance(v, (int, float)):
        return float(v)
    s = str(v).strip().replace(",", "").rstrip("%")
    if not s:
        return 0.0
    try:
        return float(s)
    except ValueError:
        return 0.0


def to_int(v):
    return int(to_num(v))


def to_text(v):
    """维度值 → 去空白的字符串（None → ''）。"""
    if v is None:
        return ""
    return str(v).strip()


def rows_of_team(rows, team_id):
    """按站点过滤行；team_id 为空表示全部站点。"""
    tid = to_text(team_id)
    out = []
    for r in rows or []:
        if not isinstance(r, dict):
            continue
        if tid and to_text(r.get(F_TEAM_ID)) != tid:
            continue
        out.append(r)
    return out


def team_ids(rows):
    """落盘数据里出现过的全部站点 id（保持首次出现顺序）。"""
    seen = []
    for r in rows or []:
        if not isinstance(r, dict):
            continue
        tid = to_text(r.get(F_TEAM_ID))
        if tid and tid not in seen:
            seen.append(tid)
    return seen
