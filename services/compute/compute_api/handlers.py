"""Aeolus 计算 handler 库（原 server.py 的计算子集）。

背景：`server.py` 曾同时充当「工作台 HTTP 单体」与「计算 handler 库」两个角色。
工作台职责（路由 / 鉴权 / RBAC / 任务队列 / 静态托管 / 产物 / SSE / 诊断）已全部迁到
NestJS（`apps/api/`），HTTP 外壳（8917）也已移除；本文件只保留 compute_api 真正
需要的计算侧，故从根目录 `server.py` 迁到 `compute_api/` 下。

保留内容（由 AST 传递闭包精确确定，非手工增删）：
  · 命名空间 handler：standard / attend-period / overview / assessment
  · 其依赖：速率限制、站点缓存、Cookie 探针

已剔除（迁 NestJS 或废弃，约 900 行）：
  RunManager（任务队列）、产物列举、静态托管、鉴权令牌、诊断规则、
  任务注册表读写、data-perms 站点快照、_is_loopback_origin。

调用约定：handler 形如 `fn(h, qs|data)`；h 为 compute_api 的 `_GatewayHandler`
替身，只实现 `_json` / `_enforce_team_scope` / `_scoped_universe` / `_visible_ids` /
`session` / `client_address`。数据权限一律由 Nest 下发的 `x-scope` 裁决。
"""
import hashlib
import json
import logging
import os

from analytics.core.paths import ROOT, PY_HOME, _ROOT  # noqa: E402,F401 <<<


import sys
import threading
import time
import urllib.error
import urllib.request
from datetime import datetime

# 统一路径契约：ROOT / PY_HOME 由 analytics.core.paths 推导。
for _d in [ROOT, os.path.join(PY_HOME, "workbench"), os.path.join(PY_HOME, "common")]:
    if _d not in sys.path:
        sys.path.insert(0, _d)

# 取数统一经 nest_client：它会把网关下发的会话令牌（X-Token）透传给 Nest，
# 因此在机器令牌缺失/不一致时，只要前端已登录即可通过 Nest 鉴权闸门。
from common import nest_client

log = logging.getLogger("workbench")

# 频控的兜底指纹：原先由全局 API_TOKEN 派生，但鉴权已整体收敛到 NestJS，
# 本进程不再持有令牌 —— 也就不该再读写 .api_token（那是「鉴权」的副作用，
# 不属于计算服务）。正常路径按 Nest 下发的 x-user 分桶（见 _rate_user_fp），
# 这里仅在取不到用户时兜底成一个共用桶，与原行为语义一致。
_USER_FP = "anon"


# —— 标准达成「查询（实时刷新）」频控（2026-09-09）——
# 目的：查询间隔太近会触发上游「请求太频繁」。
# 维度：用户/会话（token 指纹 + 客户端地址）× 端点；以**服务端时间**为准，
#       不读任何前端传来的时间戳（前端那层只是体验优化，可被绕过）。
# 说明：仅内存态，重启自动清空；拒绝时不刷新计时（冷却到期时间不变）。
RATE_LIMIT_SEC = 60                    # 标准达成 / 骑手 / 成就 通用窗口
ATTEND_PERIOD_RATE_LIMIT_SEC = 5       # 时段出勤「时段有效 / 骑手明细」实时查询窗口（2026-09-12 用户要求改为 5s）
# 注：原 `REFRESH_ALL_GLOBAL_GAP_SEC`（全量刷新的全局最小间隔）已随 refresh-all 迁到 Nest
# —— 见 apps/api/src/infra/fetch/runners/refresh-runner.service.ts。
_RATE_STATE = {}                 # key -> 上次放行的服务端时间戳（秒）
_RATE_LOCK = threading.Lock()


def _rate_user_fp(handler):
    """频控的「用户维度」指纹（决定限流桶归属）。

    此前用 _USER_FP（由全局 API_TOKEN 派生）+ IP 作键，而经 compute_api 调用时
    client_address 恒为 127.0.0.1，于是**所有用户共用同一个桶** —— A 刷新完 60s 内
    B 再点就被 429 挡住。这里改为按登录用户名分桶：

      · 网关（compute_api）：取 Nest 下发的 x-user（_GatewayHandler._user）
      · 单体直跑：取会话里的 user
      · 都取不到（未登录 / 匿名）：回落到全局指纹 _USER_FP，保持原行为

    用户名不落盘明文，只取 sha256 前 12 位。
    """
    user = ""
    try:
        user = str(getattr(handler, "_user", "") or "").strip()
    except Exception:
        user = ""
    if not user or user == "gateway":
        try:
            sess = getattr(handler, "session", None) or {}
            user = str(sess.get("user") or "").strip()
        except Exception:
            user = ""
    if user and user != "gateway":
        return "u:" + hashlib.sha256(user.encode("utf-8")).hexdigest()[:12]
    return _USER_FP


def _rate_key(fp, ip, endpoint):
    return "%s|%s|%s" % (fp, ip, endpoint)


def _rate_peek(key, window):
    """只读判断是否放行 —— 不登记时间戳（供多重检查先统一判定）。"""
    now = time.time()
    with _RATE_LOCK:
        last = _RATE_STATE.get(key)
        if last is not None and (now - last) < window:
            return False, int(window - (now - last)) + 1
        return True, 0


def _rate_commit(key):
    with _RATE_LOCK:
        _RATE_STATE[key] = time.time()


def _rate_check(handler, endpoint, window=RATE_LIMIT_SEC):
    """服务端频控：返回 (allowed, retry_after_sec)。

    allowed=True   已登记本次时间戳，调用方继续执行查询；
    allowed=False  retry_after 为还需等待秒数，调用方直接回 429、不执行查询。

    桶维度 = 用户 × IP × 端点（同一账号换 IP 仍是独立桶，防误伤）。
    """
    try:
        ip = (handler.client_address or ("",))[0] or ""
    except Exception:
        ip = ""
    key = _rate_key(_rate_user_fp(handler), ip, endpoint)
    ok, wait = _rate_peek(key, window)
    if ok:
        _rate_commit(key)
    return ok, wait


# 注：原 `_rate_check_multi`（用户桶 + 全局桶双重频控）只被 refresh-all 使用，
# 已随该端点迁到 Nest（refresh-runner.service.ts::rateCheck）。其余 handler 用单桶
# 的 `_rate_check`，仍然保留。


def _rate_limited_json(handler, endpoint, retry_after, window=RATE_LIMIT_SEC):
    """统一的 429 响应体（带明确错误码，供前端校正按钮倒计时）。"""
    handler._json({
        "ok": False,
        "code": "RATE_LIMITED",
        "error": ("查询太频繁，请 %d 秒后再试（实时查询每 %d 秒限一次）"
                  % (retry_after, window)),
        "retry_after": retry_after,
        "endpoint": endpoint,
    }, 429)


# ---------------------------------------------------------------- 站点选择器缓存
# 「实时在线播报」多选站点选择器的内存缓存。键：「data」= 最新响应体；「ts」= 拉取时刻。
# 5 分钟 TTL：弹窗反复开关不重打风神；TTL 到了再走一次 xtop 接口。
_TEAMS_CACHE = {"data": None, "ts": 0}
_TEAMS_CACHE_TTL = 300
def _teams_with_names():
    """全部站点 [(team_id, name)]：优先 /api/teams 的 5 分钟内存缓存，否则读落盘站点目录文件。

    仅供「系统设置 → 参与站点」与「全部站点」合并取数使用；不主动打接口
    （缓存没有就读取盘文件，等 /api/teams 被前端触发过自然就有全量了）。
    """
    cached = _TEAMS_CACHE.get("data") or {}
    items = cached.get("teams") or cached.get("fallback") or []
    out = []
    for t in items or []:
        tid = str((t or {}).get("id") or "").strip()
        if tid:
            out.append((tid, (t or {}).get("name") or tid))
    if out:
        return out
    from analytics.core import teams_config as TCFG
    return [(tid, name) for tid, name in TCFG.get_team_names().items()]


def _configured_teams():
    """「参与站点」配置 ∩ 已知站点名 → [(team_id, name)]，顺序同配置。"""
    from analytics.core import teams_config as TCFG
    names = dict(_teams_with_names())
    ids = TCFG.get_teams()
    return [(str(t), names.get(str(t), str(t))) for t in ids]


def _part_teams(month):
    """参与考核的站点 [(team_id, name)]（标准达成设置：某月下【配置了记录的站点】即参与）。

    标准达成看板仅展示这些站点，实现「站点考核按需配置 + 看板联动」。
    """
    from analytics.core import grade_standards as GS
    from analytics.core import teams_config as TCFG
    names = dict(_teams_with_names())
    names.update(TCFG.get_team_names())
    out = []
    for tid in GS.graded_team_ids(month):
        out.append((tid, names.get(tid, tid)))
    return out


def _nest_base():
    """NestJS 基址：`NEST_BASE` / `DING_NEST_BASE` → 回落 loopback。

    与 `common/nest_client.nest_base` 同口径。两个服务同机时无需任何配置
    （`NEST_FETCH_URL` 那套推导已随阶段 0 原生化一并废弃）。
    """
    for key in ("NEST_BASE", "DING_NEST_BASE"):
        v = (os.environ.get(key) or "").strip()
        if v:
            return v.rstrip("/")
    return "http://127.0.0.1:8787"


def _fetch_all_teams():
    """全部站点 [{id, name}]：取数已迁 NestJS —— 这里只转发 `GET /api/fetch/teams`。

    为什么不再自己打 xtop：站点目录属于「取数」，按分工归 Nest；且前端 `/api/teams`
    （`apps/api/src/modules/teams/`）与本函数的消费者（`_teams_with_names`）必须共用
    **同一份**缓存，否则两侧各存 5 分钟 TTL、各打一次风神。

    保留一层本地 5 分钟缓存（TTL 与 Nest 侧一致）：Nest 短暂不可用时不必每次都打空。
    Nest 整体不可达时退回本地末位兜底清单，绝不让选择器空白。
    """
    now = time.time()
    cached = _TEAMS_CACHE.get("data")
    if cached and (now - _TEAMS_CACHE.get("ts", 0)) < _TEAMS_CACHE_TTL:
        return cached

    out = None
    try:
        # 改走 nest_client：自动带上网关下发的会话令牌（X-Token），在机器令牌缺失/不一致时
        # 也能凭前端登录态通过 Nest 鉴权闸门（原先裸 urllib 只带机器令牌，故一直 401）。
        j = nest_client.get_json("/api/fetch/teams")
        if isinstance(j, dict) and "teams" in j:
            out = j
        else:
            raise RuntimeError("Nest 返回结构异常: " + str(j)[:200])
    except Exception as e:
        out = {"ok": False, "teams": [], "source": "fallback", "stale": False,
               "fetched_at": now,
               "error": "Nest 站点取数不可达: %s: %s" % (type(e).__name__, e)}

    if not out.get("teams") and not out.get("fallback"):
        # Nest 整体不可达时的末位兜底：读上次落盘的站点目录文件（不再硬编码任何清单）。
        from analytics.core import teams_config as TCFG
        nm = TCFG.get_team_names()
        out["fallback"] = [{"id": tid, "name": name} for tid, name in nm.items()]

    _TEAMS_CACHE["data"] = out
    _TEAMS_CACHE["ts"] = now
    return out


def _attend_period_visible_teams(mode, val):
    """排班出勤看板的候选站点：全部可见站点（站点目录落盘文件），不再读展示站点配置。"""
    ids = [str(tid) for tid, _ in _teams_with_names()]
    if mode == "all":
        return ids
    if mode == "scoped":
        visible = {str(t) for t in (val or [])}
        return [tid for tid in ids if tid in visible]
    if mode == "one":
        return [str(val)]
    return []


# 注：原 `check_cookie_status` / `_check_aeolus_cookie` / `_check_quark_cookie` 三个登录态
# 探针函数已于 2026-09-23 迁为 NestJS 原生实现，供 `GET /api/cookies/status`：
#   · 风神 validToken 探针 → `apps/api/src/infra/fetch/runners/cookie-status.service.ts`
#   · Quark DA 缓存 + 探针 → `apps/api/src/infra/fetch/creds/quark-creds.service.ts`
#     （`probeDetail` 用 curl 的 `%{http_code}` 区分「401/403 硬拒」与「HTML 登录页」，
#       `cacheStatus` 区分「未兑换」与「缓存损坏」）
# 计算进程不再持有登录态探针，也不读写任何凭证缓存 —— 登录态归 Nest。


def _get_std_achievement(self, qs):
    from analytics.core import cache as CACHE
    from analytics.domains.standard import multi_team as MT
    team = (qs.get("team") or ["917521136"])[0]
    start = (qs.get("start") or [""])[0] or CACHE.today_ymd()
    end = (qs.get("end") or [""])[0] or CACHE.today_ymd()
    refresh = (qs.get("refresh") or ["0"])[0] == "1"
    mode, val = self._enforce_team_scope(team)
    if mode == "deny":
        return
    if team == MT.ALL_TEAM_ID:
        if refresh:
            self._json({"ok": False, "code": "USE_REFRESH_ALL",
                        "error": "全部站点不支持同步实时拉取，请点「刷新数据」走全量刷新",
                        "rows": [], "summary": None}, 400)
            return
        _teams = _configured_teams() if mode == "all" else \
            [t for t in _configured_teams() if t[0] in val]
        self._json(MT.achievement_all(_teams, start, end))
        return
    if refresh:
        _ok, _wait = _rate_check(self, "achievement")
        if not _ok:
            _rate_limited_json(self, "achievement", _wait)
            return
    try:
        from analytics.domains.standard import achievement as AC
        data = (AC.compute(team, start, end) if refresh
                else AC.recompute(team, start, end))
        self._json(data)
    except Exception as e:
        self._json({"ok": False, "error": "%s: %s" % (type(e).__name__, e),
                    "team": team, "start": start, "end": end,
                    "source": "error", "rows": [], "summary": None,
                    "attendance": None, "need_refresh": False})


def _get_std_riders(self, qs):
    from analytics.core import cache as CACHE
    from analytics.domains.standard import multi_team as MT
    team = (qs.get("team") or ["917521136"])[0]
    start = (qs.get("start") or [""])[0] or CACHE.today_ymd()
    end = (qs.get("end") or [""])[0] or CACHE.today_ymd()
    tc = (qs.get("tc") or [""])[0] or None
    month = (qs.get("month") or [""])[0].strip() or None
    refresh = (qs.get("refresh") or ["0"])[0] == "1"
    mode, val = self._enforce_team_scope(team)
    if mode == "deny":
        return
    if team == MT.ALL_TEAM_ID:
        if refresh:
            self._json({"ok": False, "code": "USE_REFRESH_ALL",
                        "error": "全部站点不支持同步实时拉取，请点「刷新数据」走全量刷新",
                        "rows": [], "summary": None}, 400)
            return
        _part = _part_teams(month)
        _teams = _part if mode == "all" else \
            [(t, n) for (t, n) in _part if t in val]
        self._json(MT.riders_all(_teams, start, end,
                                 time_code=tc, month=month))
        return
    # 单站：未启用考核（该月无配置记录）则看板隐藏（与站点报表一致）
    from analytics.core import grade_standards as GS
    if str(team) not in GS.graded_team_ids(month):
        self._json({"ok": True, "team": team, "rows": [],
                    "data_status": "not_enabled",
                    "data_note": "该站点未启用考核，已在看板中隐藏",
                    "need_refresh": False})
        return
    if refresh:
        _ok, _wait = _rate_check(self, "riders")
        if not _ok:
            _rate_limited_json(self, "riders", _wait)
            return
    try:
        from analytics.domains.standard import rider_dimension as RD
        if refresh:
            data = RD.compute(team, time_code=tc, start=start, end=end, month=month)
        else:
            data = RD.recompute(team, time_code=tc, start=start, end=end, month=month)
        self._json(data)
    except Exception as e:
        self._json({"ok": False, "error": "%s: %s" % (type(e).__name__, e),
                    "team": team, "start": start, "end": end,
                    "source": "error", "rows": [], "summary": None,
                    "need_refresh": False})


def _get_std_station_report(self, qs):
    from analytics.core import cache as CACHE
    from analytics.domains.standard import multi_team as MT
    team = (qs.get("team") or ["__all__"])[0]
    start = (qs.get("start") or [""])[0] or CACHE.today_ymd()
    end = (qs.get("end") or [""])[0] or CACHE.today_ymd()
    month = (qs.get("month") or [""])[0].strip() or None
    mode, val = self._enforce_team_scope(team)
    if mode == "deny":
        return
    if team == MT.ALL_TEAM_ID:
        try:
            from analytics.domains.standard import station_report as SR
            _part = _part_teams(month)
            _teams = _part if mode == "all" else \
                [(t, n) for (t, n) in _part if t in val]
            payload = SR.build_all(_teams, start, end, month)
            # 隐藏未启用考核的站点（防御性双保险；_part_teams 已过滤）
            payload["rows"] = [r for r in (payload.get("rows") or [])
                              if r.get("data_status") != "not_enabled"]
            # 取数时间：全部站点原始数据最近一次落盘时间（北京时间），用于前端判断是否过期
            payload["data_time"] = CACHE.latest_cache_time_all(start)
            self._json(payload)
        except Exception as e:
            self._json({"ok": False, "error": "%s: %s" % (type(e).__name__, e),
                        "team": team, "rows": [], "data_status": "error"})
        return
    try:
        from analytics.domains.standard import station_report as SR
        row = SR.build_one(team, start, end, month, "cache")
        miss = bool(row.get("need_refresh"))
        hidden = (row.get("data_status") == "not_enabled")
        self._json({
            "ok": True,
            "team": team,
            "teamName": row.get("team_name"),
            "start": start, "end": end, "basis": "day",
            "rows": [] if (miss or hidden) else [row],
            "data_status": ("not_enabled" if hidden else ("no_data" if miss else "ok")),
            "data_note": row.get("data_note"),
            "need_refresh": miss,
            "data_time": CACHE.latest_cache_time(team, start),
        })
    except Exception as e:
        self._json({"ok": False, "error": "%s: %s" % (type(e).__name__, e),
                    "team": team, "start": start, "end": end,
                    "data_status": "error", "need_refresh": False})


# 注：`/api/standard/refresh-all-status` 已于 2026-09-23 迁为 NestJS 原生端点
# （`apps/api/src/modules/standard/refresh.controller.ts` → `RefreshRunnerService.status()`）。
# 全量刷新的**编排**（阶段调度 / 状态机 / 日志 / 单飞 / 频控 / 数据权限收敛）归 Nest；
# **计算**留在本服务，见 compute_api/main.py 的 `/api/compute/{violations,rider-dimension,achievement}`。


# 注：`POST /api/standard/refresh-all` 已于 2026-09-23 迁为 NestJS 原生端点。
# 频控（60s/用户 + 15s 全局间隔）、数据权限收敛（收敛为空必须 403，绝不能把空列表交给
# 编排器 —— 那会回落成全量参与站点，等于越权）、单飞接入，现全在
# `apps/api/src/infra/fetch/runners/refresh-runner.service.ts::startFromRequest`，
# 并由 `apps/api/src/infra/fetch/runners/refresh-runner.spec.ts` 覆盖。


def _get_ap_valid(self, qs):
    from analytics.core import cache as CACHE
    team = (qs.get("team") or ["917521136"])[0]
    date = (qs.get("start") or [""])[0] or CACHE.today_ymd()
    refresh = (qs.get("refresh") or ["0"])[0] == "1"
    mode, val = self._enforce_team_scope(team)
    if mode == "deny":
        return
    # 未保存月份口径：与达标计算链路一致，不按默认规则出数。
    from analytics.core import period_config as PC
    _cfg = PC.load(month=str(date)[:7])
    if not _cfg.get("periods"):
        self._json({"ok": True, "need_refresh": False, "rows": [], "summary": None,
                    "team": team, "date": date, "source": "none",
                    "configured": False, "data_status": "not_configured",
                    "data_note": PC.unconfigured_note(date, configured=_cfg.get("configured", False))})
        return
    if not refresh:
        self._json({"ok": True, "need_refresh": True, "rows": [],
                    "summary": None, "team": team, "date": date,
                    "source": "none",
                    "data_note": "请点「查询」拉取实时数据"})
        return
    _ok, _wait = _rate_check(self, "attend_period", window=ATTEND_PERIOD_RATE_LIMIT_SEC)
    if not _ok:
        _rate_limited_json(self, "attend_period", _wait, window=ATTEND_PERIOD_RATE_LIMIT_SEC)
        return
    try:
        if team == "__all__":
            from analytics.domains.attend_period import attend_period_all as APA
            _ids = _attend_period_visible_teams(mode, val)
            data = APA.valid_all(_ids, date)
        else:
            from analytics.domains.attend_period import attend_period as AP
            data = AP.compute_valid(team, date)
        self._json(data)
    except Exception as e:
        self._json({"ok": False, "error": "%s: %s" % (type(e).__name__, e),
                    "team": team, "date": date, "rows": [], "summary": None})


def _get_ap_rider_detail(self, qs):
    from analytics.core import cache as CACHE
    team = (qs.get("team") or ["917521136"])[0]
    date = (qs.get("start") or [""])[0] or CACHE.today_ymd()
    refresh = (qs.get("refresh") or ["0"])[0] == "1"
    mode, val = self._enforce_team_scope(team)
    if mode == "deny":
        return
    if not refresh:
        self._json({"ok": True, "need_refresh": True, "rows": [], "periods": [],
                    "summary": None, "team": team, "date": date,
                    "source": "none",
                    "data_note": "请点「查询」拉取实时数据"})
        return
    _ok, _wait = _rate_check(self, "attend_period", window=ATTEND_PERIOD_RATE_LIMIT_SEC)
    if not _ok:
        _rate_limited_json(self, "attend_period", _wait, window=ATTEND_PERIOD_RATE_LIMIT_SEC)
        return
    try:
        from analytics.domains.attend_period import attend_period_source as APSRC
        if team == "__all__":
            _ids = _attend_period_visible_teams(mode, val)
            ds = APSRC.get_dataset("__all__", date, refresh=True, teams=_ids)
        else:
            ds = APSRC.get_dataset(team, date, refresh=True)
        self._json(APSRC.to_rider_detail(ds))
    except Exception as e:
        self._json({"ok": False, "error": "%s: %s" % (type(e).__name__, e),
                    "team": team, "date": date, "rows": [], "periods": [],
                    "summary": None})


def _get_ap_station_data(self, qs):
    from analytics.core import cache as CACHE
    team = (qs.get("team") or ["917521136"])[0]
    date = (qs.get("start") or [""])[0] or CACHE.today_ymd()
    refresh = (qs.get("refresh") or ["0"])[0] == "1"
    mode, val = self._enforce_team_scope(team)
    if mode == "deny":
        return
    if not refresh:
        self._json({"ok": True, "need_refresh": True, "rows": [], "periods": [],
                    "team": team, "date": date, "source": "none",
                    "data_note": "请点「查询」拉取实时数据"})
        return
    _ok, _wait = _rate_check(self, "attend_period", window=ATTEND_PERIOD_RATE_LIMIT_SEC)
    if not _ok:
        _rate_limited_json(self, "attend_period", _wait, window=ATTEND_PERIOD_RATE_LIMIT_SEC)
        return
    try:
        from analytics.domains.attend_period import attend_period_source as APSRC
        if team == "__all__":
            _ids = _attend_period_visible_teams(mode, val)
            ds = APSRC.get_dataset("__all__", date, refresh=True, teams=_ids)
        else:
            ds = APSRC.get_dataset(team, date, refresh=True)
        self._json(APSRC.to_station_data(ds))
    except Exception as e:
        self._json({"ok": False, "error": "%s: %s" % (type(e).__name__, e),
                    "team": team, "date": date, "rows": [], "periods": []})


def _get_ap_dataset(self, qs):
    from analytics.core import cache as CACHE
    from analytics.domains.attend_period import attend_period_source as APSRC
    team = (qs.get("team") or ["__all__"])[0]
    date = (qs.get("start") or [""])[0] or CACHE.today_ymd()
    refresh = (qs.get("refresh") or ["0"])[0] == "1"
    mode, val = self._enforce_team_scope(team)
    if mode == "deny":
        return
    ds = None
    if not refresh:
        # 只读缓存（进程内 / 落盘），绝不实时拉取；未命中返回 need_refresh 提示点刷新。
        # 例外：未保存月份直接给出完整空 dataset + 「未配置」提示（build_dataset 会短路，
        # 不拉取实时数据也不落缓存），让用户进页面就知道需要先保存时段设置。
        from analytics.core import period_config as PC
        if not PC.load(month=str(date)[:7]).get("periods"):
            ds = APSRC.get_dataset(team, date, refresh=True)
        else:
            ds = APSRC.get_dataset(team, date, refresh=False)
        if ds is None:
            self._json({"ok": True, "need_refresh": True, "dataset": None,
                        "team": team, "date": date, "source": "none",
                        "data_note": "请点「刷新数据」拉取实时数据"})
            return
    else:
        _ok, _wait = _rate_check(self, "attend_period", window=ATTEND_PERIOD_RATE_LIMIT_SEC)
        if not _ok:
            _rate_limited_json(self, "attend_period", _wait, window=ATTEND_PERIOD_RATE_LIMIT_SEC)
            return
        if team == "__all__":
            _ids = _attend_period_visible_teams(mode, val)
            ds = APSRC.get_dataset("__all__", date, refresh=True, teams=_ids)
        else:
            ds = APSRC.get_dataset(team, date, refresh=True)
    if ds is None:
        self._json({"ok": True, "need_refresh": True, "dataset": None,
                    "team": team, "date": date, "source": "none",
                    "data_note": "暂无数据"})
        return
    # 未配置月份：dataset 仍给完整空结构（前端据此走正常渲染分支），
    # 由顶层 data_note 触发看板横幅提示，避免被误判成「加载失败」。
    self._json({"ok": True, "team": ds["team"], "date": ds["date"],
                "fetched_at": ds["fetched_at"], "source": ds["source"],
                "configured": ds.get("configured", True),
                "data_status": ds.get("data_status", "ok"),
                "data_note": ds.get("data_note") or "",
                "dataset": {"rider_detail": APSRC.to_rider_detail(ds),
                            "station_data": APSRC.to_station_data(ds),
                            "time_period": APSRC.to_time_period(ds)}})


# ---------------- 实时数据：站点概览（推配送单量 / 配送完成单） ----------------
# 计算逻辑已迁至 analytics/domains/assessment/board.py；此处仅做站点权限闸门 + 转发。
def _station_month_windows(start, end, today):
    """[start, end] 与自然月的交集窗口（裁到昨天）：月度达成按月分别走 build_period。"""
    from datetime import date as _date, timedelta
    yesterday = (_date.fromisoformat(today) - timedelta(days=1)).isoformat()
    clamped_end = min(end, yesterday)
    if start > clamped_end:
        return []
    windows = []
    cur = _date.fromisoformat(start)
    while cur.isoformat() <= clamped_end:
        m_start = cur.replace(day=1)
        nxt = _date(m_start.year + 1, 1, 1) if m_start.month == 12 else m_start.replace(month=m_start.month + 1)
        m_end = min((nxt - timedelta(days=1)).isoformat(), clamped_end)
        windows.append((m_start.isoformat(), m_end))
        cur = nxt
    return windows


def _get_assessment_station(self, qs):
    from analytics.domains.assessment import board as RTB
    from analytics.domains.assessment import period as PERIOD
    from analytics.domains.assessment import violations as RV
    from analytics.core import cache as CACHE
    today = CACHE.today_ymd()
    start = (qs.get("start") or [None])[0] or today
    end = (qs.get("end") or [None])[0] or today
    # 分组模式（历史看板三个 tab）：month=自然月一行、day=逐日一行、layer=日期类型×天气一行。
    # 白名单校验，未知值回落默认（一站一行），避免外部参数影响计算路径。
    group_by = (qs.get("group_by") or [None])[0] or ""
    if group_by not in ("month", "day", "layer"):
        group_by = ""
    # 单日且为今天 → 实时（build_one，+15 假设）；其余 → 历史区间（build_range 分层加权）。
    # 分组模式一律走历史口径（今天仍在累积，不参与历史分组）。
    is_realtime = (start == end == today and not group_by)
    basis = "day" if is_realtime else "period"
    mode = "realtime" if is_realtime else "period"
    key = today if is_realtime else "%s~%s" % (start, end)
    # 支持批量：teams=id1,id2,id3（逗号分隔）一次性取回多站；单站 team=id 保持向后兼容。
    team_param = (qs.get("team") or [None])[0]
    teams_param = (qs.get("teams") or [None])[0]
    if teams_param:
        team_ids = [t.strip() for t in teams_param.split(",") if t.strip()]
    elif team_param:
        team_ids = [team_param]
    else:
        self._json({"ok": False, "error": "缺少 team 或 teams 参数"}, 400); return
    # 按 x-scope 过滤可见站点（逐个 _enforce_team_scope 会在 deny 时重复写 403 响应，故这里直接算可见集）。
    scope = getattr(self, "_scope", "*")
    allowed = None if scope in ("*", None) else set(str(i) for i in scope)
    team_ids = [t for t in team_ids if allowed is None or str(t) in allowed]
    if not team_ids:
        self._json({"ok": False, "error": "无权访问该站点数据", "code": "DATA_SCOPE_DENIED"}, 403); return
    try:
        rows = []
        # 违规明细是全站单份：一次 station 请求只打 Nest 一次，各站点本地按团队 ID 过滤。
        # 旧实现每站至少 2 次（指标 + 文案）全站拉取，9 站即 18 次跨进程往返。
        violation_payload = RV._fetch_day_payload(today) if is_realtime else RV.UNSET
        month_windows = _station_month_windows(start, end, today) if group_by == "month" else []
        for team in team_ids:
            try:
                if group_by == "day":
                    team_rows = PERIOD.build_day_rows(team, start, end)
                elif group_by == "layer":
                    team_rows = PERIOD.build_layer_rows(team, start, end)
                elif group_by == "month":
                    team_rows = []
                    for m_start, m_end in month_windows:
                        r = PERIOD.build_range(team, m_start, m_end)
                        r["group_key"] = m_start[:7]
                        r["group_label"] = m_start[:7]
                        team_rows.append(r)
                    if not team_rows:
                        # 区间只含今天：保留 build_period 的「查看今天请用实时模式」提示。
                        team_rows = [PERIOD.build_range(team, start, end)]
                else:
                    team_rows = [RTB.build_one(team, today, violation_payload) if is_realtime
                                 else PERIOD.build_range(team, start, end)]
            except Exception:
                continue  # 单站计算异常不拖垮整批，该站不出现于结果
            rows.extend(team_rows)
        # 顶层状态：任一站 no_data（含本次拉取失败）→ no_data（前端弹「未落盘」横幅）；
        # 否则任一站 partial → partial；否则 ok。data_note 取首个 no_data 站的说明。
        any_no_data = any((r.get("need_refresh") or r.get("data_status") == "no_data") for r in rows)
        any_partial = any(r.get("data_status") == "partial" for r in rows)
        any_empty = bool(rows) and all(r.get("data_status") == "empty" for r in rows)
        if any_no_data:
            data_note = next((r.get("data_note") for r in rows
                             if (r.get("need_refresh") or r.get("data_status") == "no_data")
                             and r.get("data_note")), None)
            data_status, need_refresh = "no_data", True
        elif any_partial:
            data_status, need_refresh, data_note = "partial", False, None
        elif any_empty:
            data_status, need_refresh = "empty", False
            data_note = next((r.get("data_note") for r in rows if r.get("data_note")), None)
        else:
            data_status, need_refresh, data_note = "ok", False, None
        self._json({
            "ok": True,
            "teams": team_ids,
            "start": start, "end": end, "basis": basis, "mode": mode,
            "group_by": group_by,
            "rows": rows,
            # 不能写死 ok：行里可能是 partial（违规明细不可用，运单指标仍有效）。
            "data_status": data_status,
            "data_note": data_note,
            "need_refresh": need_refresh,
            # 更新时间：考核数据（违规明细 + 运单明细两份全站单文件）最近一次取数/落盘时间；
            # 前端据此展示「更新时间」，刷新页面（仅读盘重算）不跳动，真正重新取数后才更新。
            "fetched_at": (RTB.latest_assessment_data_time(today) if is_realtime else None),
        })
    except Exception as e:
        self._json({"ok": False, "error": "%s: %s" % (type(e).__name__, e),
                    "start": start, "end": end, "data_status": "error", "need_refresh": False})


# ---------------- IM 电联看板（电联率 / IM 及时回复率，站点 + 骑手）----------------
# 实现已迁到本看板私有包 analytics/domains/im_contact/handler.py。
# 这里只做一行转发：共享文件里不再含任何 IM 电联的业务逻辑（与配送超时同法处理）。
def _get_im_contact(self, qs):
    from analytics.domains.im_contact.handler import get_im_contact
    return get_im_contact(self, qs)


# ---------------- 配送超时看板（站点超时汇总 + 订单明细）----------------
# 实现已迁到本看板私有包 analytics/domains/delivery_timeout/handler.py。
# 这里只做一行转发：保持「首次请求才导入」的延迟习惯，且不再内含任何本看板逻辑 ——
# 改超时口径不必、也不会碰到本文件（反之亦然，避免一处改动波及多个看板）。
def _get_delivery_timeout(self, qs):
    from analytics.domains.delivery_timeout.handler import get_delivery_timeout
    return get_delivery_timeout(self, qs)


def _get_delivery_timeout_history_orders(self, qs):
    """单项考核·超时：历史运单明细中的 T8 超时明细。"""
    from analytics.domains.delivery_timeout.history_orders import get_history_timeout_orders
    return get_history_timeout_orders(self, qs)


def _get_delivery_timeout_history_trend(self, qs):
    """单项考核·超时：历史 T8 超时单量 / 复合超时时长趋势（单日按小时、多日按天）。"""
    from analytics.domains.delivery_timeout.history_orders import get_history_timeout_trend
    return get_history_timeout_trend(self, qs)


def _get_ov_site_orders(self, qs):
    """数据大屏 —— 站点维度「接单量 / 配送完成量」。

    归属口径：骑手接单时间（acceptAtLast）的北京时间自然日，跨午夜归接单当天；
    数据来自本地运单缓存 apps/api/runtime/raw/orders_<team>_<date>.json（口径单一来源 order_rules）。
    默认区间：end（默认今天）往前 7 天。
    """
    import datetime as _dt
    from analytics.core import cache as CACHE
    from analytics.domains.standard import site_orders as SO
    end = (qs.get("end") or [""])[0].strip() or CACHE.today_ymd()
    start = (qs.get("start") or [""])[0].strip()
    if not start:
        start = (_dt.date.fromisoformat(end) - _dt.timedelta(days=6)).isoformat()
    try:
        _allowed = self._scoped_universe(_configured_teams())
        payload = SO.build_site_orders(start, end, teams=[t[0] for t in _allowed] or None)
    except Exception as e:
        payload = {"ok": False, "error": "%s: %s" % (type(e).__name__, e),
                   "range": {"start": start, "end": end}, "sites": [], "totals": {}}
    self._json(payload)


def _get_ov_standard(self, qs):
    """数据大屏 —— 站点维度「标准达成」（今日）。

    直接复用 station_report（站点维度报表）这一单一来源：规模目标 / 排班 / 出勤 / 达标人数 /
    标准1~5 等级分布 / 门槛人数 / 封顶人数，口径与「标准达成」视图完全一致。
    注意该报表是**单日**口径（只看 date 那一天，不看区间），所以大屏上固定标「今日」。
    三源（排班目标 / 运单明细 / 考勤）缺任一则该站落 need_refresh，被排除在 rows 外并给出 note。
    """
    from analytics.core import cache as CACHE
    date = (qs.get("date") or [""])[0].strip() or CACHE.today_ymd()
    month = (qs.get("month") or [""])[0].strip() or None
    try:
        from analytics.domains.standard import station_report as SR
        payload = SR.build_all(self._scoped_universe(_configured_teams()), date, date, month)
    except Exception as e:
        payload = {"ok": False, "error": "%s: %s" % (type(e).__name__, e),
                   "start": date, "end": date, "rows": []}
    payload["date"] = date
    self._json(payload)


def _get_ov_assessment(self, qs):
    """考核结算大屏 —— 跨源聚合（运力达标 / 大网质量 / 时段出勤 / 历史对比 / 红黄灯）。

    只读 apps/api/runtime/raw 三源缓存（与「标准达成」「时段出勤」同源，零口径漂移），
    时段出勤复用 attend_period_source 的进程内数据集缓存（用户未点查询则留空提示）。
    支持 ?date=YYYY-MM-DD（默认今天）与 ?refresh=1（清模块缓存重算）。
    """
    from analytics.core import cache as CACHE
    date = (qs.get("date") or [""])[0].strip() or CACHE.today_ymd()
    refresh = (qs.get("refresh") or [""])[0].strip() in ("1", "true", "yes")
    try:
        from analytics.domains.assessment import assessment_overview as AO
        payload = AO.build_assessment(date, self._scoped_universe(_configured_teams()), refresh=refresh)
    except Exception as e:
        payload = {"ok": False, "error": "%s: %s" % (type(e).__name__, e), "date": date}
    self._json(payload)


# ---------------- BI 表计算（聚合 / 透视 / 窗口）----------------
def _post_bi_table_calc(self, data):
    from analytics.domains.bi.handler import get_bi_table_calc
    return get_bi_table_calc(self, data)


def _post_bi_preagg(self, data):
    from analytics.domains.bi.handler import get_bi_preagg
    return get_bi_preagg(self, data)


GET_ROUTES = {
    "/api/standard/achievement": _get_std_achievement,
    "/api/standard/riders": _get_std_riders,
    "/api/standard/station-report": _get_std_station_report,
    "/api/attend-period/valid": _get_ap_valid,
    "/api/attend-period/rider-detail": _get_ap_rider_detail,
    "/api/attend-period/station-data": _get_ap_station_data,
    "/api/attend-period/dataset": _get_ap_dataset,
    "/api/overview/site-orders": _get_ov_site_orders,
    "/api/overview/standard": _get_ov_standard,
    "/api/overview/assessment": _get_ov_assessment,
    "/api/assessment/station":    _get_assessment_station,
    "/api/delivery-timeout/data": _get_delivery_timeout,
    "/api/delivery-timeout/history-orders": _get_delivery_timeout_history_orders,
    "/api/delivery-timeout/history-trend": _get_delivery_timeout_history_trend,
    "/api/im-contact/data":       _get_im_contact,
}

# 写端点已全部迁 Nest（配置、原始层落盘、刷新编排）；此处仅保留 BI 表计算的纯计算 POST。
POST_ROUTES = {
    "/api/bi/table-calc": _post_bi_table_calc,
    "/api/bi/preagg": _post_bi_preagg,
}
