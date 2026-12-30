#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""时段出勤看板 —— 共用数据源（single source of truth）。

把「站点数据」与「骑手明细」两处视图收敛到同一数据层，确保一次查询、同时同步、数据一致。

设计要点
========
1. 唯一真相源：以 rider_period_detail.compute(team, date) 的「骑手×时段」结果为底层真相。
   compute 已包含：每位骑手每时段的单量/在线时长/达标判定、排班目标 actual_num/predict_num、
   以及「全天」行的 full_day_schedule（predict_num/actual_num）。站点数据是它的**纯投影**，
   不再单独打任何接口、不再单独维护缓存。

2. **按需计算，不再有派生数据集**（2026-12-30 收敛）：
   此前这里把「排班目标原始层 + 实时考勤快照」加工成一份**落盘的全量共享数据集**
   （runtime/raw/attend_ds_v2/__all___<date>.json），各看板读同一份快照。该形态有三个
   固有代价：
     · 全量共享一份 → 受数据权限限制的用户会读到全量站点（实测 208 骑手 / 3 站）；
     · 单站查询永远命中不了（磁盘上只有 __all__ 文件）→ 大屏每站时段列恒为 null；
     · 快照落后于原始层时看板就一直显示旧值（fetched_at 是构建时刻，不是数据时刻）。
   现在改为：**每次请求按数据权限裁剪站点 → 逐站读本地原始层现算**。
   原始层只有一个来源（后台固定周期同步写 sched JSON + PG attendance_realtime），
   计算全程只读本地，不触达上游。
   代价是每次请求要重算 —— 实测全量 9 站约 0.22s，用进程内 memo 兜住：
   analytics.core.cache.get_result/put_result 命中前校验 Nest 写的共享 generation 代号，
   原始层一变即自动失效，跨 gunicorn worker 也一致。

3. 数据源结构（AttendPeriodDataset）：
   {
     "team": "__all__" | 站点ID,
     "date": "YYYY-MM-DD",
     "fetched_at": 数据时刻（各源最近取数时间的最晚值，'YYYY-MM-DD HH:MM:SS'）,
     "source": "cache" | "none",
     "periods": [ {time_code, time_name, start_time, end_time, orders_req,
                   online_req_h, weight, configured, actual_num, predict_num} ],  # 真实时段（不含 9999/2）
     "rider_rows": [ {rider_id, rider_name, team_id, team_name, cells:{tc:{...}},
                      full_day_*, ...} ],                                   # 骑手×时段明细
     "full_day_schedule": {"predict_num", "actual_num"},                   # 排班目标 9999 行
     "station_rows": [ {team_id, team_name, metrics:{tc:{rate,target,scheduled,achieved,order,weight}, "9999":{...}}} ]
   }

4. 对外接口：
   · get_dataset(team, date, refresh=False, teams=None) —— 唯一入口。
     teams 是**数据权限裁剪后的站点列表**，读路径与重算路径都必须传（不传会退化成全量）；
     refresh=True 只表示「跳过进程内 memo 重算」，**不会**触达上游 —— 上游取数由
     Nest 后台固定周期同步负责。

数据口径（2026-09-13 与用户确认）：
  · 达标 = 单量达标 且 在线时长达标（阈值取 period_config 的 orders + effective_online_req_h），
    与 rider_period_detail.cells[].achieved 完全一致。
  · 时段达成率 = 达标人数 ÷ 时段目标人数（predict_num），保留 1 位小数（%），展示时不封顶。
  · 排班人数 = 排班目标 actual_num；时段排班且有单人数 = 该时段有排班(scheduled) 且 timeFinishOrder > 0。
  · 全天列（2026-11-10 起）：仅「时段有效达成率」一张表由前端按各时段值与
    「考核设置 → 时段设置」的权重加权平均（未结束/无目标按 100%，其余加权时封顶 100%）；
    另外三张表仍读后端 metrics['9999'] 原口径（full_day_* + full_day_schedule）；
    其中「有效达成」在投影时按当月全天标准重算，使历史数据也能即时反映标准变更。
    各时段列展示原始达成率，不封顶。
"""
import datetime

from analytics.core.paths import ROOT, PY_HOME, _ROOT  # noqa: E402,F401 <<<


import sys
from sources import TEAM_NAMES
from analytics.core import cache as CACHE
from analytics.core import period_config as PC
from analytics.domains.attend_period import rider_period_detail as RPD

BJ = datetime.timezone(datetime.timedelta(hours=8))
DAY_TIME_CODE = "9999"     # 全天汇总行（排班目标接口）
REST_STATES = {2}          # 小休（暂离）
OFFLINE_STATES = {3}       # 下线（未在线装备）

# 进程内 memo 的模块名：按「站点+日期」缓存单站骑手明细结果。
# 走 analytics.core.cache 的结果缓存 —— 命中前校验 Nest 写的共享 generation 代号
# （global + "<team>:<date>"），原始层一变即自动失效，跨 gunicorn worker 一致。
_TEAM_MEMO_MODULE = "attend_period_team"


def _log(msg):
    ts = datetime.datetime.now(BJ).strftime("%H:%M:%S")
    print(f"[{ts}] [attend_period_source] {msg}", flush=True)


def _norm_int(v):
    """整数；缺失/非法返回 None（目标为 0/None 时达成率记 None）。"""
    try:
        if v is None or v == "":
            return None
        return int(float(v))
    except (TypeError, ValueError):
        return None


def _rate(actual, target):
    """达成率（百分数，保留 1 位）。分子缺失或分母为 0/None 时返回 None。"""
    if actual is None or target in (None, 0):
        return None
    return round(actual / target * 1000) / 10


def _fmt_dur(sec):
    """秒 → 'XhYm' / 'Ym' / '0'。"""
    sec = int(sec or 0)
    if sec <= 0:
        return "0"
    h = sec // 3600
    m = (sec % 3600) // 60
    return f"{h}h{m}m" if h > 0 else f"{m}m"


# ----------------------- 投影：站点数据（由 rider_rows 派生） -----------------------
def _project_team_metrics(rows, periods, fd_sched):
    """单站：由骑手明细行投影出 时段→{rate,target,scheduled,achieved,order,weight}。

    rows      : 该站点的骑手明细列表（compute.rows 子集）
    periods   : compute.periods（真实时段，含 weight / predict_num / actual_num）
    fd_sched  : compute.full_day_schedule（全天行 predict/actual）

    全天列（9999）保持原有口径：达标/有单取自 full_day_*，目标/排班取
    full_day_schedule，供「时段排班有效出勤率 / 时段出勤满足率 / 时段排班出勤率」
    三张表使用。只有「时段有效达成率」的全天列由前端按时段权重加权计算，不读这里。
    weight 仅透出给前端加权使用，不参与本函数的全天汇总。
    """
    metrics = {}
    for pd in periods:
        tc = pd["time_code"]                 # 原始类型，与 cells 键一致
        target = _norm_int(pd.get("predict_num"))
        scheduled = _norm_int(pd.get("actual_num"))
        achieved = sum(1 for r in rows
                       if r.get("cells", {}).get(tc, {}).get("achieved") is True)
        # 时段排班且有单人数：仅统计「该时段有排班(scheduled=True) 且 单量>0」的骑手
        order = sum(1 for r in rows
                    if r.get("cells", {}).get(tc, {}).get("scheduled") is True
                    and (r.get("cells", {}).get(tc, {}).get("orders") or 0) > 0)
        metrics[str(tc)] = {
            "rate": _rate(achieved, target),
            "target": target, "scheduled": scheduled,
            "achieved": achieved, "order": order,
            "weight": PC.norm_weight(pd.get("weight")),
        }
    # 全天列（9999）：达标/有单取自 full_day_*，目标/排班取自 full_day_schedule
    fd_target = _norm_int(fd_sched.get("predict_num")) if fd_sched else None
    fd_scheduled = _norm_int(fd_sched.get("actual_num")) if fd_sched else None
    fd_achieved = sum(1 for r in rows if r.get("full_day_achieved") is True)
    fd_order = sum(1 for r in rows if (r.get("full_day_orders") or 0) > 0)
    metrics[DAY_TIME_CODE] = {
        "rate": _rate(fd_achieved, fd_target),
        "target": fd_target, "scheduled": fd_scheduled,
        "achieved": fd_achieved, "order": fd_order,
    }
    return metrics


def _full_day_standard(month):
    """取当月「时段设置」里的全天标准 (单量, 有效在线时长h)；未配置返回 None。"""
    if not month:
        return None
    cfg = PC.load(month=month)
    fd = next((p for p in cfg.get("periods") or []
               if p.get("name") == "全天"
               or (p.get("start"), p.get("end")) == ("00:00", "00:00")), None)
    if not fd:
        return None
    try:
        return (int(float(fd.get("orders") or 0)),
                float(fd.get("effective_online_req_h") or 0))
    except (TypeError, ValueError):
        return None


def _full_day_achieved(riders, std):
    """按全天标准统计达标人数（与 rider_period_detail 的全天判定同口径）。"""
    if std is None:
        return None
    orders_req, online_req_h = std
    n = 0
    for r in riders or []:
        orders = r.get("full_day_orders") or 0
        online_h = r.get("full_day_online_h") or 0
        if (orders_req == 0 or orders >= orders_req) and \
                (online_req_h == 0 or online_h >= online_req_h):
            n += 1
    return n


def _config_periods(schedule_periods, month):
    """以「考核设置 → 时段设置」为准生成看板时段列（不含全天）。

    与排班目标时段按「时段名称 / 起止时间」匹配，取其 time_code 与目标/排班数；
    未匹配到排班时段的配置项仍保留为列（无数据，前端展示为空 / 未排班）。
    """
    cfg_periods = [p for p in (PC.load(month=month).get("periods") or [])
                   if p.get("name") != "全天"
                   and (p.get("start"), p.get("end")) != ("00:00", "00:00")]
    if not cfg_periods:
        return []
    by_name = {}
    by_time = {}
    for p in schedule_periods or []:
        by_name.setdefault(str(p.get("time_name")), p)
        by_time.setdefault((str(p.get("start_time")), str(p.get("end_time"))), p)
    out = []
    for c in cfg_periods:
        sp = by_name.get(str(c.get("name"))) \
            or by_time.get((str(c.get("start")), str(c.get("end"))))
        tc = sp.get("time_code") if sp else f"cfg_{c.get('start')}-{c.get('end')}"
        out.append({
            "time_code": str(tc),
            "time_name": c.get("name"),
            "start_time": c.get("start"),
            "end_time": c.get("end"),
            "orders_req": c.get("orders"),
            "online_req_h": c.get("effective_online_req_h"),
            "weight": PC.norm_weight(c.get("weight")),
            "coefficient": PC.norm_coefficient(c.get("coefficient")),
            "configured": True,
            "actual_num": (sp or {}).get("actual_num"),
            "predict_num": (sp or {}).get("predict_num"),
            "error": None,
        })
    return out


def _board_periods(periods, station_rows):
    """保留全部配置时段列（含整列无目标的时段）。

    无目标时段在站点看板「得分」列按达成处理（前端判定 noTarget → 达标），
    其余三张率值表展示为空；若在此过滤掉，这些时段就无法参与计分。
    """
    return list(periods or [])


def _station_periods(periods, date=None):
    """站点卡片时段列顺序：全天(9999) 排第一，真实时段按传入顺序（时段设置保存顺序）。

    旧落盘快照（加权口径上线前生成）的 periods 不带 weight / coefficient：按「时段设置」
    的名称 / 起止时间回填，让历史缓存无需重新拉取实时数据也能按当前配置计算得分。

    ended：按北京时间判断该时段是否已结束（历史日期全部已结束、未来日期全部未结束、
    当天按 end_time 比较；end <= start 视为跨到次日，当天内不算结束）。
    coefficient：时段系数（0-10，缺省 1.0），站点看板「得分」列按达标时段累加。
    """
    date_str = str(date or "")[:10]
    month = date_str[:7] if date_str else None
    now = datetime.datetime.now(BJ)
    today = now.strftime("%Y-%m-%d")
    now_hm = now.hour * 60 + now.minute

    by_name = {}
    by_time = {}
    coeff_by_name = {}
    coeff_by_time = {}
    if month:
        for c in PC.load(month=month).get("periods") or []:
            w = PC.norm_weight(c.get("weight"))
            by_name.setdefault(c.get("name"), w)
            by_time.setdefault((c.get("start"), c.get("end")), w)
            cf = PC.norm_coefficient(c.get("coefficient"))
            coeff_by_name.setdefault(c.get("name"), cf)
            coeff_by_time.setdefault((c.get("start"), c.get("end")), cf)

    def _weight_of(p):
        if p.get("weight") is not None:
            return PC.norm_weight(p.get("weight"))
        w = by_name.get(p.get("time_name"))
        if w is None:
            w = by_time.get((p.get("start_time"), p.get("end_time")))
        return 100.0 if w is None else w

    def _coefficient_of(p):
        if p.get("coefficient") is not None:
            return PC.norm_coefficient(p.get("coefficient"))
        cf = coeff_by_name.get(p.get("time_name"))
        if cf is None:
            cf = coeff_by_time.get((p.get("start_time"), p.get("end_time")))
        return 1.0 if cf is None else cf

    def _hm(s):
        if not s or ":" not in str(s):
            return 9999
        try:
            a, b = str(s).split(":")
            return int(a) * 60 + int(b)
        except Exception:
            return 9999

    def _ended(p):
        if not date_str or date_str < today:
            return True
        if date_str > today:
            return False
        s, e = _hm(p.get("start_time")), _hm(p.get("end_time"))
        if s == 9999 or e == 9999:
            return True
        if e <= s:                 # 跨日时段（如 22:00-00:00）：当天内视为未结束
            return False
        return now_hm >= e

    real = [{
        "time_code": str(p.get("time_code")),
        "time_name": p.get("time_name"),
        "is_full_day": False,
        "weight": _weight_of(p),
        "coefficient": _coefficient_of(p),
        "ended": _ended(p),
        "end_time": p.get("end_time"),
    } for p in periods]
    # 时段列顺序以「时段设置」保存顺序为准，不再按开始时间重排
    return [{"time_code": DAY_TIME_CODE, "time_name": "全天",
             "is_full_day": True, "weight": None, "ended": True}] + real


# ----------------------- 构建唯一真相源 -----------------------
def _team_result(team_id, date, refresh=False):
    """单站骑手明细结果（进程内 memo，按共享 generation 代号自动失效）。

    memo 走 analytics.core.cache 的结果缓存：命中前校验 Nest 写入的共享代号
    （global + "<team>:<date>"），原始层一变就自动重算，跨 gunicorn worker 也一致。
    """
    month = str(date)[:7]
    if not refresh:
        hit = CACHE.get_result(_TEAM_MEMO_MODULE, team_id, date, month, "cache")
        if hit is not None and hit.get("result") is not None:
            return hit["result"]
    res = RPD.compute(team_id, date)
    # 结果裹一层再入缓存：CACHE.get_result 会覆盖顶层 source 字段，
    # 裹一层才能保留 compute 结果里自己的 source（none / cache）。
    CACHE.put_result(_TEAM_MEMO_MODULE, team_id, date, month, "cache", {"result": res})
    return res


def build_dataset(team, date, teams=None, refresh=False):
    """按需构建统一数据集（**只读本地原始层**，不触达上游）。

    teams: 显式站点 id 列表（服务端按用户数据权限裁剪）；不传时 team=="__all__"
           取全部已知站点（站点目录落盘文件），不再依赖任何「展示站点」配置。
    refresh: True = 跳过进程内 memo 重算（数据仍来自本地原始层）。
    """
    team = str(team)
    if teams is not None:
        teams = [str(t) for t in teams]
    else:
        teams = list(TEAM_NAMES.keys()) if team == "__all__" else [team]

    rider_rows = []
    station_rows = []
    periods_tpl = None
    fd_sched_tpl = None
    config_flags = []
    config_note = None
    n_local = 0
    latest_at = ""
    for tid in teams:
        res = _team_result(tid, date, refresh=refresh)
        # 未保存月份：RPD.compute 直接返回 not_configured 空结果，此处汇总为数据集级状态。
        config_flags.append(res.get("configured", True))
        if res.get("data_status") != "no_local_data":
            n_local += 1
            # 只有「整月没配时段规则」这类真提示才上屏；
            # 个别站点当天没有排班原始层（该站当天本就未开线 / 站点目录后来新增）
            # 属于常态，不逐站刷屏。
            if res.get("data_note") and not config_note:
                config_note = res["data_note"]
        # 数据时刻取各源最近取数时间（不是构建时刻）—— 看板要显示的是数据的新鲜度。
        _at = str(res.get("fetched_at") or "")
        if _at > latest_at:
            latest_at = _at
        rows = res.get("rows") or []
        pers = res.get("periods") or []
        fds = res.get("full_day_schedule") or {}
        metrics = _project_team_metrics(rows, pers, fds)
        # 只展示有应排人数（predict_num → metrics.target）的站点：无目标站不进入任何视图。
        if not any((_norm_int(m.get("target")) or 0) > 0 for m in metrics.values()):
            continue
        rider_rows.extend(rows)
        if periods_tpl is None and pers:
            periods_tpl = pers
            fd_sched_tpl = fds
        station_rows.append({
            "team_id": str(tid),
            "team_name": TEAM_NAMES.get(str(tid), res.get("teamName", tid)),
            "metrics": metrics,
        })

    if periods_tpl is None:
        periods_tpl = []
    # 站点/骑手看板的时段列以「考核设置 → 时段设置」为准（不回落排班默认），全天列另由投影补齐
    periods_tpl = _config_periods(periods_tpl, str(date)[:7])
    configured = all(config_flags) if config_flags else True
    if not configured:
        data_status = "not_configured"
    elif teams and n_local == 0:
        # 本地原始层（sched JSON / 考勤快照）都还没有这一天 → 提示等后台同步，不出假空表。
        data_status = "no_local_data"
        config_note = config_note or (
            "本地原始层尚未同步到该日期的数据（%s），请等待后台定时同步" % str(date))
    else:
        data_status = "ok"
    _log("统一数据集构建完成：%s，%d 名骑手，%d 站（%s）"
         % (team, len(rider_rows), len(station_rows), data_status))
    return {
        "team": team,
        "date": date,
        "fetched_at": latest_at,
        "source": "cache" if configured else "none",
        "periods": periods_tpl,
        "rider_rows": rider_rows,
        "full_day_schedule": fd_sched_tpl or {"predict_num": None, "actual_num": None},
        "station_rows": station_rows,
        "configured": configured,
        "data_status": data_status,
        "data_note": config_note,
    }


def get_dataset(team, date, refresh=False, teams=None):
    """单一入口：按需读取统一数据集（**只读本地原始层**，不触达上游）。

    teams: 数据权限裁剪后的站点 id 列表。**读路径也必须传** —— 不传会退化成全量站点，
           受限用户就会读到别人的数据（这是此前落盘共享快照形态的固有漏洞）。
    refresh: True = 跳过进程内 memo 重算；仍然只读本地，不发起任何上游请求。
    """
    return build_dataset(team, date, teams=teams, refresh=refresh)


# ----------------------- 投影：两视图读取接口（无重算） -----------------------
def to_rider_detail(ds):
    """投影为「骑手明细」接口返回结构。"""
    rider_rows = ds.get("rider_rows") or []
    # 时段列以「考核设置 → 时段设置」为准（兼容旧缓存快照，投影时按当前配置重排）；
    # 保留全部配置时段，无目标时段在站点看板按达成计分
    periods = _board_periods(
        _config_periods(ds.get("periods") or [], str(ds.get("date") or "")[:7]),
        ds.get("station_rows") or [],
    )
    summary = {
        "rider_count": len(rider_rows),
        "scheduled_total": sum(r.get("scheduled_periods", 0) for r in rider_rows),
        "achieved_total": sum(r.get("achieved_periods", 0) for r in rider_rows),
        "period_count": len(periods),
        "configured_periods": sum(1 for p in periods if p.get("configured")),
    }
    return {
        "ok": True,
        "team": ds.get("team"),
        "teamName": ("全部站点（%d 站）" % len(ds.get("station_rows") or []))
                    if ds.get("team") == "__all__" else TEAM_NAMES.get(str(ds.get("team")), ds.get("team")),
        "date": ds.get("date"),
        "periods": periods,
        "rows": rider_rows,
        "summary": summary,
        "fetched_at": ds.get("fetched_at"),
        "source": ds.get("source"),
        "configured": ds.get("configured", True),
        "data_status": ds.get("data_status", "ok"),
        "data_note": ds.get("data_note") or "",
    }


def to_station_data(ds):
    """投影为「站点数据」接口返回结构（4 张卡片数据源）。

    全天列「有效达成」按当月「时段设置」的全天标准判定：数据是按需现算的，但
    「时段设置」可能在这批数据之后被改过（full_day_achieved 按算的时候的标准得出），
    这里用骑手明细的 full_day_orders / full_day_online_h 按当前标准重算，无需重算明细。
    只有「时段排班有效出勤率」用到该分子，另两张表用「有单人数」不受影响。
    """
    station_rows = ds.get("station_rows") or []
    rider_rows = ds.get("rider_rows") or []
    std = _full_day_standard(str(ds.get("date") or "")[:7])
    if std is not None:
        for sr in station_rows:
            cell = (sr.get("metrics") or {}).get(DAY_TIME_CODE)
            if not isinstance(cell, dict):
                continue
            riders = [r for r in rider_rows
                      if str(r.get("team_id")) == str(sr.get("team_id"))]
            n = _full_day_achieved(riders, std)
            if n is None:
                continue
            cell["achieved"] = n
            cell["rate"] = _rate(n, cell.get("target"))
    # 所有站点都没有目标的时段列不展示（全天列不受影响）
    periods = _board_periods(
        _station_periods(
            _config_periods(ds.get("periods") or [], str(ds.get("date") or "")[:7]),
            str(ds.get("date") or ""),
        ),
        station_rows,
    )
    return {
        "ok": True,
        "team": ds.get("team"),
        "teamName": ("全部站点（%d 站）" % len(station_rows)) if ds.get("team") == "__all__" else None,
        "date": ds.get("date"),
        "periods": periods,
        "rows": station_rows,
        "missing_teams": None,
        # 本地原始层还没同步到这一天 → 与顶层 need_refresh 同口径
        "need_refresh": ds.get("data_status") == "no_local_data",
        "source": ds.get("source"),
        "fetched_at": ds.get("fetched_at"),
        "configured": ds.get("configured", True),
        "data_status": ds.get("data_status", "ok"),
        "data_note": ds.get("data_note") or "",
    }


def to_time_period(ds):
    """投影为「时段出勤」返回结构（跨站点按时段合并）。

    完全由 rider_rows + station_rows 派生，口径与旧的 attend_period_all.valid_all 一致：
    有效出勤 = 该时段 scheduled 骑手中 workStatus ∉ {2 小休, 3 下线}；
    时段目标/排班 = 各站 metrics 同 time_code 之和（periods 模板的 predict_num 仅首站，不可跨站直接取）；
    缺勤 = 目标 - 在线；达成率 = 在线 / 目标。不二次取数。
    """
    rider_rows = ds.get("rider_rows") or []
    periods = ds.get("periods") or []
    station_rows = ds.get("station_rows") or []

    # 站点口径时间戳辅助
    def _hm(s):
        if not s or ":" not in str(s):
            return 9999
        try:
            a, b = str(s).split(":")
            return int(a) * 60 + int(b)
        except Exception:
            return 9999

    # 跨站点目标 / 排班按 time_code 求和
    target_sum = {}
    sched_sum = {}
    for sr in station_rows:
        tid = str(sr.get("team_id"))
        for tc, m in (sr.get("metrics") or {}).items():
            t = _norm_int(m.get("target")) or 0
            s = _norm_int(m.get("scheduled")) or 0
            target_sum[tc] = target_sum.get(tc, 0) + t
            sched_sum[tc] = sched_sum.get(tc, 0) + s

    # 逐骑手归并到「全局时段」的有效出勤
    g_online = {}
    g_offline = {}
    g_rest = {}
    g_dur = {}
    for r in rider_rows:
        tid = str(r.get("team_id"))
        for tc_raw, cell in (r.get("cells") or {}).items():
            tc = str(tc_raw)
            if not cell or not cell.get("scheduled"):
                continue
            ws = cell.get("work_status")
            if ws in OFFLINE_STATES:
                g_offline[tc] = g_offline.get(tc, 0) + 1
            elif ws in REST_STATES:
                g_rest[tc] = g_rest.get(tc, 0) + 1
            else:
                g_online[tc] = g_online.get(tc, 0) + 1
                sec = cell.get("online_sec")
                if sec:
                    g_dur[tc] = g_dur.get(tc, 0) + sec

    real_periods = sorted(periods, key=lambda p: _hm(p.get("start_time")))
    rows = []
    for p in real_periods:
        tc = str(p.get("time_code"))
        t_on = g_online.get(tc)
        t_target = target_sum.get(tc) or None
        t_sched = sched_sum.get(tc) or None
        rate = _rate(t_on, t_target)
        absent = (t_target - t_on) if (t_target not in (None, 0) and t_on is not None) else None
        dur = g_dur.get(tc) or 0
        rows.append({
            "time_code": tc,
            "time_name": p.get("time_name"),
            "start_time": p.get("start_time"),
            "end_time": p.get("end_time"),
            "target": t_target,
            "scheduled": t_sched,
            "online": t_on,
            "offline": g_offline.get(tc) or None,
            "rest": g_rest.get(tc) or None,
            "absent": absent,
            "rate": rate,
            "valid_dur_sec": dur or None,
            "valid_dur": _fmt_dur(dur),
            "error": None,
        })

    tot_t = sum((r["target"] or 0) for r in rows if r["target"] is not None)
    tot_o = sum((r["online"] or 0) for r in rows if r["online"] is not None)
    tot_abs = sum((r["absent"] or 0) for r in rows if r["absent"] is not None)
    summary = {
        "target": tot_t, "online": tot_o, "absent": tot_abs,
        "rate": _rate(tot_o, tot_t), "period_count": len(rows),
        "team_count": len(station_rows),
    }
    return {
        "ok": True,
        "team": ds.get("team"),
        "teamName": ("全部站点（%d 站）" % len(station_rows)) if ds.get("team") == "__all__"
                    else TEAM_NAMES.get(str(ds.get("team")), ds.get("team")),
        "date": ds.get("date"),
        "rows": rows,
        "summary": summary,
        "missing_teams": None,
        # 本地原始层还没同步到这一天 → 与顶层 need_refresh 同口径
        "need_refresh": ds.get("data_status") == "no_local_data",
        "source": ds.get("source"),
        "fetched_at": ds.get("fetched_at"),
        "configured": ds.get("configured", True),
        "data_status": ds.get("data_status", "ok"),
        "data_note": ds.get("data_note") or "",
    }


if __name__ == "__main__":
    import json as _json
    import argparse as _ap
    _a = _ap.ArgumentParser()
    _a.add_argument("--team", default="__all__")
    _a.add_argument("--date", default=datetime.datetime.now(BJ).strftime("%Y-%m-%d"))
    _ns = _a.parse_args()
    ds = build_dataset(_ns.team, _ns.date)
    print(_json.dumps({
        "rider_detail": to_rider_detail(ds),
        "station_data": to_station_data(ds),
    }, ensure_ascii=False, indent=2, default=str))
