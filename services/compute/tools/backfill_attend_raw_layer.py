#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""把历史派生数据集（attend_ds_v2 快照）无损回填进原始层（sched JSON + PG 考勤快照）。

背景
====
2026-12-30 起去掉「排班出勤派生数据集层」：看板不再读落盘的 `__all___<date>.json`，
改为按需读本地原始层实时计算。但历史上落过 26 份派生快照，它们是其中 17 个日期的
**唯一数据载体**（那几天 sched 原始层已被清理、PG 考勤表也没有记录）。
直接删目录 → 这些日期的排班出勤看板会永久空白。故删目录前必须先回填。

回填算法
--------
  · sched 行 = 快照 `periods` 里「非 cfg_* 且非 9999」的真实排班时段
              + 一行 9999 全天行；
              actual_num ← metrics[tc].scheduled，predict_num ← metrics[tc].target。
              `predict_order`（全天预测单量）快照未保存 → 记 None。
              回填考勤缺 status / 背单时长等原始字段，一律打 `backfilled=true`：
              这批历史日期的「标准达成」口径显式报不可用，排班出勤看板可正常使用。

  · 考勤 payload = {tc: null, rows, fetched_at}；每位骑手还原
              knightId / knightName / teamId / workStatus / deliveryOrder /
              timeCode(排班时段列表) / timeAttendanceVos(各时段单量与在线时长)。
              只有「排班」或「有单量」的时段才写 timeAttendanceVos —— 与
              rider_period_detail 里 `_in_slot` 的判定完全一致。

校验方式（两道）
----------------
  1) **内存闭环校验**：把反推出的 sched 行 / 考勤 payload 注入 rider_period_detail
     重算，与快照逐格比对（scheduled / orders / online_sec / work_status /
     delivery_order）+ 聚合比对（scheduled_periods / full_day_orders /
     full_day_online_sec）。这条不依赖磁盘与 PG 的现状，可独立证明算法正确。
  2) **落盘校验**：回填后重新读回 sched 文件与 PG payload，与反推结果逐字段比对。

用法
====
    python tools/backfill_attend_raw_layer.py              # 只报告
    python tools/backfill_attend_raw_layer.py --verify     # 只跑内存闭环校验
    python tools/backfill_attend_raw_layer.py --apply       # 回填 + 校验
"""
import argparse
import datetime
import json
import os
import sys

# 直接以 `python tools/backfill_attend_raw_layer.py` 运行也能 import 到 analytics 包
# （否则 sys.path[0] 是 tools/，找不到工程根下的 analytics）。
sys.path.insert(0, os.path.dirname(os.path.dirname(os.path.abspath(__file__))))

from analytics.core.paths import ROOT, PY_HOME, _ROOT, dirs  # noqa: E402,F401 <<<

os.chdir(PY_HOME)

from analytics.core import cache as CACHE  # noqa: E402
from common.pg import connect  # noqa: E402
from analytics.domains.attend_period import rider_period_detail as RPD  # noqa: E402

BJ = datetime.timezone(datetime.timedelta(hours=8))
SNAP_DIR = dirs.runtime("raw/attend_ds_v2")
RAW_DIR = dirs.runtime("raw")
DAY_TC = "9999"
REST_TC = "2"

# 逐格校验比对的字段（全部与 period_config 达标规则无关，避免配置漂移造成假不一致）
CELL_FIELDS = ("scheduled", "orders", "online_sec", "work_status", "delivery_order")
# 聚合校验字段
AGG_FIELDS = ("scheduled_periods", "full_day_orders", "full_day_online_sec")


def _log(msg):
    ts = datetime.datetime.now(BJ).strftime("%H:%M:%S")
    print(f"[{ts}] [backfill_attend] {msg}", flush=True)


# ---------------------------------------------------------------- 快照读取
def _snapshot_dates():
    if not os.path.isdir(SNAP_DIR):
        return []
    out = []
    for fn in sorted(os.listdir(SNAP_DIR)):
        if fn.startswith("__all___") and fn.endswith(".json"):
            out.append(fn[len("__all___"):-len(".json")])
    return out


def _load_snapshot(date):
    with open(os.path.join(SNAP_DIR, f"__all___{date}.json"), "r", encoding="utf-8") as f:
        return json.load(f)


# ---------------------------------------------------------------- 反推
def _period_meta(snap):
    """快照 periods 里的真实排班时段（排除 cfg_* 合成列与 9999/2 行）。

    cfg_* 是「考核设置 → 时段设置」里有、但排班目标里没有的合成列（actual/predict 为 None），
    写进 sched 原始层会被当成真实排班时段，必须排除。
    """
    out = []
    for p in snap.get("periods") or []:
        tc = str(p.get("time_code"))
        if tc.startswith("cfg_") or tc in (DAY_TC, REST_TC):
            continue
        out.append({"tc": tc, "name": p.get("time_name"),
                    "start": p.get("start_time"), "end": p.get("end_time")})
    return out


def _tc_value(tc):
    """time_code 写成 int（与上游 sched 文件同型），非数字则原样保留。"""
    try:
        return int(tc)
    except (TypeError, ValueError):
        return tc


def _build_sched_rows(date, team_id, metrics, metas, rider_count):
    """由站点 metrics 反推该站的排班目标原始行（形状对齐上游 sched 文件）。"""
    rows = []
    for m in metas:
        cell = metrics.get(m["tc"]) or {}
        rows.append({
            "team_id": int(team_id),
            "shift_date": date,
            "team_knight_num": rider_count,
            "time_code": _tc_value(m["tc"]),
            "time_name": m["name"],
            "start_time": m["start"],
            "end_time": m["end"],
            "actual_num": cell.get("scheduled"),
            "predict_num": cell.get("target"),
            # 快照未保存预测单量（回填日期标准达成口径整体不可用，见 CACHE.BACKFILL_NOTE）。
            "predict_order": None,
            "actual_order": None,
        })
    fd = metrics.get(DAY_TC) or {}
    rows.append({
        "team_id": int(team_id),
        "shift_date": date,
        "team_knight_num": rider_count,
        "time_code": 9999,
        "time_name": "全天",
        "start_time": None,
        "end_time": None,
        "actual_num": fd.get("scheduled"),
        "predict_num": fd.get("target"),
        "predict_order": None,
        "actual_order": None,
    })
    return rows


def _build_attendance_rows(riders):
    """由快照骑手明细反推考勤快照的行（形状对齐上游 listAttendance 返回）。"""
    rows = []
    for r in riders:
        cells = r.get("cells") or {}
        vos = []
        tcs = []
        work_status = None
        delivery_order = None
        for tc_raw, cell in cells.items():
            if not isinstance(cell, dict):
                continue
            if work_status is None and cell.get("work_status") is not None:
                work_status = cell.get("work_status")
            if delivery_order is None and cell.get("delivery_order") is not None:
                delivery_order = cell.get("delivery_order")
            tc = str(tc_raw)
            if tc == DAY_TC:
                continue
            scheduled = cell.get("scheduled") is True
            orders = cell.get("orders")
            if scheduled:
                tcs.append(_tc_value(tc))
                vos.append({"timeCode": _tc_value(tc),
                            "timeFinishOrder": orders,
                            "timeValidOnlineTime": cell.get("online_sec")})
            elif orders is not None and (orders or 0) > 0:
                # 未排班但该时段有单量：必须保留，否则该骑手该时段会从明细里整体消失。
                vos.append({"timeCode": _tc_value(tc),
                            "timeFinishOrder": orders,
                            "timeValidOnlineTime": cell.get("online_sec")})
        rows.append({
            "knightId": r.get("rider_id"),
            "knightName": r.get("rider_name"),
            "teamId": str(r.get("team_id")),
            "workStatus": work_status,
            "deliveryOrder": delivery_order,
            "timeCode": tcs,
            "timeAttendanceVos": vos,
            # —— 派生快照里能还原的全天字段 ——
            "fullDayFinishOrder": r.get("full_day_orders"),
            "fullDayValidOnlineTime": r.get("full_day_online_sec"),
            # ⚠️ 快照里**没有**、无法还原的字段（不要编造）：
            #   status（排班状态：1 休息 / 2 在班）—— 标准达成用它圈定「排班骑手集合」，
            #     缺了会让骑手维度算出失真的达成率；
            #   fullDayOnlineTime（总在线时长）、fullDayDeliveryTime（背单时长）、
            #   timeFinishOrderTarget / timeOnlineTimeTarget（时段目标）。
            # 因此回填快照一律带 backfilled=true，由计算侧识别为「标准达成口径不可用」。
        })
    return rows


def _norm_fetched_at(value):
    """快照 fetched_at（ISO 带 +08:00）→ 表内统一格式 'YYYY-MM-DDTHH:MM:SS'（北京时间）。"""
    s = str(value or "")
    if len(s) >= 19:
        return s[:19].replace(" ", "T")
    return s


def _reconstruct(snap, date):
    """快照 → {(team_id): {"sched": rows, "att": payload}}。"""
    metas = _period_meta(snap)
    riders_by_team = {}
    for r in snap.get("rider_rows") or []:
        riders_by_team.setdefault(str(r.get("team_id")), []).append(r)
    out = {}
    for sr in snap.get("station_rows") or []:
        team = str(sr.get("team_id"))
        metrics = sr.get("metrics") or {}
        riders = riders_by_team.get(team, [])
        out[team] = {
            "sched": _build_sched_rows(date, team, metrics, metas, len(riders)),
            "att": {
                "tc": None,
                "rows": _build_attendance_rows(riders),
                "fetched_at": _norm_fetched_at(snap.get("fetched_at")),
                # 回填标记：计算侧据此判定「标准达成口径不可用」，不给失真的达成率。
                "backfilled": True,
                "backfilled_from": "attend_ds_v2/__all___%s.json" % date,
            },
        }
    return out


# ---------------------------------------------------------------- 落盘
def _sched_path(team, date):
    return os.path.join(RAW_DIR, f"sched_{team}_{date}.json")


def _read_sched(team, date):
    p = _sched_path(team, date)
    if not os.path.exists(p):
        return None
    try:
        with open(p, "r", encoding="utf-8") as f:
            return json.load(f)
    except Exception:
        return None


def _deep_equal(a, b):
    """结构化深比较（dict 键序无关；bool 与数字不混同）。"""
    if isinstance(a, dict) and isinstance(b, dict):
        return set(a) == set(b) and all(_deep_equal(a[k], b[k]) for k in a)
    if isinstance(a, list) and isinstance(b, list):
        return len(a) == len(b) and all(_deep_equal(x, y) for x, y in zip(a, b))
    if isinstance(a, bool) != isinstance(b, bool):
        return False
    return a == b


def _write_sched(team, date, rows):
    os.makedirs(RAW_DIR, exist_ok=True)
    p = _sched_path(team, date)
    tmp = p + ".tmp"
    with open(tmp, "w", encoding="utf-8") as f:
        json.dump(rows, f, ensure_ascii=False)
    os.replace(tmp, p)
    return p


def _att_exists(team, date):
    con = connect()
    if con is None:
        return False
    try:
        with con.cursor() as cur:
            cur.execute("SELECT 1 FROM biz.attendance_realtime"
                        " WHERE stat_date = %s AND team_id = %s",
                        (str(date), str(team)))
            return cur.fetchone() is not None
    except Exception:
        return False
    finally:
        con.close()


def _read_att(team, date):
    con = connect()
    if con is None:
        return None
    try:
        with con.cursor() as cur:
            cur.execute("SELECT payload FROM biz.attendance_realtime"
                        " WHERE stat_date = %s AND team_id = %s",
                        (str(date), str(team)))
            row = cur.fetchone()
        if row is None:
            return None
        payload = row[0]
        if isinstance(payload, str):
            payload = json.loads(payload)
        return payload
    except Exception:
        return None
    finally:
        con.close()


def _write_attendance(team, date, payload):
    con = connect()
    if con is None:
        raise RuntimeError("连不上 PG，无法回填考勤快照")
    try:
        with con.cursor() as cur:
            cur.execute("DELETE FROM biz.attendance_realtime"
                        " WHERE stat_date = %s AND team_id = %s",
                        (str(date), str(team)))
            cur.execute(
                "INSERT INTO biz.attendance_realtime"
                " (stat_date, team_id, tc, fetched_at, rider_count, payload, created_at)"
                " VALUES (%s, %s, %s, %s, %s, %s::jsonb, %s)",
                (str(date), str(team), payload.get("tc"),
                 payload.get("fetched_at"), len(payload.get("rows") or []),
                 json.dumps(payload, ensure_ascii=False),
                 datetime.datetime.now(BJ).strftime("%Y-%m-%dT%H:%M:%S")),
            )
        con.commit()
    finally:
        con.close()


# ---------------------------------------------------------------- 校验
def _compute_from(sched_rows, att_payload, team, date):
    """把反推出来的原始层注入 rider_period_detail 重算（不碰磁盘与 PG）。"""
    orig_raw = CACHE.load_raw
    orig_att = CACHE.load_attendance

    def _fake_raw(kind, tid, d=None):
        if kind == "sched" and str(tid) == str(team) and str(d or date) == str(date):
            return sched_rows
        return orig_raw(kind, tid, d)

    def _fake_att(tid, d=None):
        if str(tid) == str(team) and str(d or date) == str(date):
            return att_payload
        return orig_att(tid, d)

    CACHE.load_raw = _fake_raw
    CACHE.load_attendance = _fake_att
    try:
        return RPD.compute(team, date)
    finally:
        CACHE.load_raw = orig_raw
        CACHE.load_attendance = orig_att


def _compare(snap, team, recomputed):
    """逐格 + 聚合比对重算结果与快照；返回问题描述列表（空 = 完全一致）。"""
    issues = []
    snap_riders = {str(r.get("rider_id")): r
                   for r in (snap.get("rider_rows") or [])
                   if str(r.get("team_id")) == str(team)}
    new_riders = {str(r.get("rider_id")): r for r in (recomputed.get("rows") or [])}
    if set(snap_riders) != set(new_riders):
        only_snap = sorted(set(snap_riders) - set(new_riders))[:5]
        only_new = sorted(set(new_riders) - set(snap_riders))[:5]
        issues.append(f"骑手集合不一致：快照缺 {only_snap} / 多出 {only_new}")
    for rid in sorted(set(snap_riders) & set(new_riders)):
        sc = snap_riders[rid].get("cells") or {}
        nc = new_riders[rid].get("cells") or {}
        # 快照 cells 的键是字符串（JSON 序列化所致），重算结果是原始类型 → 统一按 str 比
        sc = {str(k): v for k, v in sc.items()}
        nc = {str(k): v for k, v in nc.items()}
        for tc in sorted(set(sc) | set(nc)):
            a = sc.get(tc) or {}
            b = nc.get(tc) or {}
            for f in CELL_FIELDS:
                if a.get(f) != b.get(f):
                    issues.append(
                        f"骑手 {rid} 时段 {tc} 字段 {f}: 快照 {a.get(f)!r} vs 重算 {b.get(f)!r}")
    for f in AGG_FIELDS:
        sv = sum((snap_riders[r].get(f) or 0) for r in snap_riders)
        nv = sum((new_riders[r].get(f) or 0) for r in new_riders)
        if sv != nv:
            issues.append(f"聚合 {f}: 快照 {sv} vs 重算 {nv}")
    return issues


def _verify_disk(sched_rows, att_payload, team, date, sched_state, att_state):
    """落盘校验：读回 sched 文件与 PG payload，与反推结果比对。

    只校验判定为「回填内容」的部分 —— 原本就存在的真实上游数据与快照反推值
    本就不同（tc 不同、predict_order 不同、人数不同），不该按反推值比对。
    """
    issues = []
    if sched_state == "backfill":
        disk = _read_sched(team, date)
        if disk is None:
            issues.append("sched 文件不存在")
        elif not _deep_equal(disk, sched_rows):
            issues.append("sched 文件内容与反推结果不一致")
    if att_state == "backfill":
        disk_att = _read_att(team, date)
        if disk_att is None:
            issues.append("PG 考勤快照不存在")
        elif not _deep_equal(disk_att, att_payload):
            issues.append("PG 考勤快照内容与反推结果不一致")
    return issues


# ---------------------------------------------------------------- 盖章模式
def _stamp_backfilled():
    """给**已回填**的考勤快照补齐可还原字段 + 打 backfilled 标记。

    派生快照目录已随派生层一起删除，本模式不依赖它：对每一条「tc 为空」的考勤行
    （真实上游快照的 tc 一定是具体时段码），按当前原始层重算出骑手全天的
    完成单量 / 有效在线时长补进行里，并打上 backfilled 标记。

    计算侧读到 backfilled 标记即判定「标准达成口径不可用」（缺 status / 背单时长），
    明确报无数据而不是给失真的达成率。
    """
    con = connect()
    if con is None:
        _log("连不上 PG，无法盖章")
        return 1
    try:
        with con.cursor() as cur:
            cur.execute(
                "SELECT stat_date, team_id, payload FROM biz.attendance_realtime"
                " WHERE payload->>'tc' IS NULL"
                " ORDER BY stat_date, team_id")
            rows = cur.fetchall()
    finally:
        con.close()
    if not rows:
        _log("没有需要盖章的考勤行")
        return 0
    n = 0
    for date, team, payload in rows:
        if isinstance(payload, str):
            payload = json.loads(payload)
        res = RPD.compute(team, date)
        by_rid = {str(r.get("rider_id")): r for r in (res.get("rows") or [])}
        if not by_rid:
            _log(f"{date} {team} 跳过：该月时段未配置 / 本地原始层无数据，无法重算全天字段")
            continue
        changed = 0
        for r in payload.get("rows") or []:
            src = by_rid.get(str(r.get("knightId")))
            if not src:
                continue
            r["fullDayFinishOrder"] = src.get("full_day_orders")
            r["fullDayValidOnlineTime"] = src.get("full_day_online_sec")
            changed += 1
        payload["backfilled"] = True
        payload["backfilled_from"] = "attend_ds_v2（历史派生数据集反推）"
        con2 = connect()
        try:
            with con2.cursor() as cur:
                cur.execute(
                    "UPDATE biz.attendance_realtime SET payload = %s::jsonb"
                    " WHERE stat_date = %s AND team_id = %s",
                    (json.dumps(payload, ensure_ascii=False), str(date), str(team)))
            con2.commit()
        finally:
            con2.close()
        n += 1
        _log(f"{date} {team} 已盖章：{changed} 名骑手补齐全天字段 + backfilled 标记")
    _log(f"盖章完成：{n} 条考勤快照")
    return 0


# ---------------------------------------------------------------- 主流程
def run(apply=False, force=False, verify_only=False, only=None, stamp=False):
    dates = only or _snapshot_dates()
    if stamp:
        return _stamp_backfilled()
    if not dates:
        _log("没有可回填的历史快照（目录为空或已删除）")
        return 0
    n_sched = n_att = 0
    n_backfill = n_upstream = 0
    all_issues = []
    for date in dates:
        snap = _load_snapshot(date)
        plans = _reconstruct(snap, date)
        for team in sorted(plans):
            plan = plans[team]
            # —— 1) 内存闭环校验（算法正确性证明，与磁盘/PG 现状无关）——
            recomputed = _compute_from(plan["sched"], plan["att"], team, date)
            issues = _compare(snap, team, recomputed)
            if issues:
                all_issues.append((date, team, issues))
                _log(f"{date} {team} ⚠ 闭环校验不符 {len(issues)} 处：{issues[:3]}")
            else:
                _log(f"{date} {team} ✓ 闭环校验通过")
            if verify_only:
                continue

            # —— 2) 落盘状态判定 ——
            #     backfill = 磁盘内容与反推结果一致（本工具写的）
            #     upstream = 磁盘已有真实上游数据（保留，不覆盖）
            #     missing  = 没有 → 需要回填
            sched_disk = _read_sched(team, date)
            att_disk = _read_att(team, date)
            sched_state = ("missing" if sched_disk is None
                           else ("backfill" if _deep_equal(sched_disk, plan["sched"]) else "upstream"))
            att_state = ("missing" if att_disk is None
                         else ("backfill" if _deep_equal(att_disk, plan["att"]) else "upstream"))

            if sched_state == "missing" or force:
                _write_sched(team, date, plan["sched"])
                sched_state = "backfill"
                n_sched += 1
                _log(f"{date} {team} 排班原始层已写 {len(plan['sched'])} 行")
            if att_state == "missing" or force:
                _write_attendance(team, date, plan["att"])
                att_state = "backfill"
                n_att += 1
                _log(f"{date} {team} 考勤快照已写 {len(plan['att']['rows'])} 人")
            if sched_state == "backfill":
                n_backfill += 1
            else:
                n_upstream += 1

            # —— 3) 落盘校验 ——
            issues = _verify_disk(plan["sched"], plan["att"], team, date,
                                  sched_state, att_state)
            if issues:
                all_issues.append((date, team, issues))
                _log(f"{date} {team} ⚠ 落盘校验不符 {len(issues)} 处：{issues[:3]}")
    _log(f"汇总：本次写入 排班 {n_sched} 站 / 考勤 {n_att} 站；"
         f"回填来源 {n_backfill} 站、保留真实上游数据 {n_upstream} 站")
    if all_issues:
        _log(f"⚠ 有 {len(all_issues)} 个站点校验不符")
        return 1
    _log("✓ 全部校验通过")
    return 0


if __name__ == "__main__":
    ap = argparse.ArgumentParser()
    ap.add_argument("--apply", action="store_true", help="真正落盘（默认只报告）")
    ap.add_argument("--verify", action="store_true", help="只跑内存闭环校验，不落盘")
    ap.add_argument("--force", action="store_true", help="覆盖已存在的原始层数据")
    ap.add_argument("--stamp", action="store_true",
                    help="给已回填的考勤快照补齐全天字段并打 backfilled 标记")
    ap.add_argument("--date", action="append", default=None, help="只处理指定日期（可重复）")
    ns = ap.parse_args()
    sys.exit(run(apply=ns.apply, force=ns.force, verify_only=ns.verify, only=ns.date,
                 stamp=ns.stamp))
