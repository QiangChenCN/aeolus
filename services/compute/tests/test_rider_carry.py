"""标准达成·全天背单时长门槛的回归测试。

字段口径：实时考勤 fullDayDeliveryTime（秒）→ 全天背单时长（分钟）。
判定口径：有效单量 + 有效在线时长 + 背单时长三条件同时满足才达成；
背单时长缺失 → achieved=None（背单时长未知），不判达成也不判未达成。
"""
from analytics.domains.standard import rider_dimension as RD

LEVELS = [
    {"level": 0, "name": "未定级", "min_valid_orders": 0, "min_valid_minutes": 0.0},
    {"level": 1, "name": "标准1", "min_valid_orders": 0, "min_valid_minutes": 0.0},
    {"level": 2, "name": "标准2", "min_valid_orders": 30, "min_valid_minutes": 420.0},
]


def _base_rider(**over):
    r = {
        "knightId": 1, "knightName": "测试骑手", "teamId": "917521130", "status": 2,
        "fullDayValidOnlineTime": 24000, "fullDayOnlineTime": 24000,
        "fullDayDeliveryTime": 14400, "workStatus": 5,
    }
    r.update(over)
    return r


def test_carry_minutes_parse():
    assert RD._carry_minutes({RD.CARRY_FIELD: 14400}) == 240.0
    assert RD._carry_minutes({RD.CARRY_FIELD: "bad"}) is None
    assert RD._carry_minutes({}) is None


def test_grade_requires_carry_threshold():
    short = RD._grade(20, 400, LEVELS, carry_min=239, carry_target_min=240)
    assert short["level"] == 0
    assert short["carry_gap"] == 1.0
    done = RD._grade(20, 400, LEVELS, carry_min=240, carry_target_min=240)
    assert done["level"] == 1
    assert done["carry_gap"] == 0.0
    assert RD._grade(20, 400, LEVELS, carry_min=None, carry_target_min=240)["carry_gap"] is None
    # 配置阈值 0 = 不考核背单时长
    assert RD._grade(20, 400, LEVELS, carry_min=None, carry_target_min=0)["level"] == 1


def test_predict_std1_carry_states():
    assert RD._predict_std1(20, 400, 0, 0, 0, carry_min=None, carry_target_min=240) == (
        RD.CARRY_UNKNOWN_LABEL, -2)
    assert RD._predict_std1(20, 400, 0, 0, 0, carry_min=60, carry_target_min=240) == (
        "不可达标", -1)
    assert RD._predict_std1(20, 400, 0, 0, 0, carry_min=240, carry_target_min=240) == (
        "已达成", 4)


def test_build_tristate(monkeypatch):
    monkeypatch.setattr(RD.GS, "site_levels", lambda month, team: LEVELS)
    monkeypatch.setattr(RD.GS, "site_carry_min_hours", lambda month, team: 4.0)

    def run(rider):
        res = RD._build("917521130", "2026-12-01", "2026-12-01", "2026-12",
                        [rider], [], None, "test")
        return res["rows"][0]

    ok = run(_base_rider())
    assert ok["achieved"] is True
    assert ok["achieved_standard"] == "标准1"
    assert ok["full_day_carry_min"] == 240.0
    assert ok["carry_gap_min"] == 0.0
    assert ok["std1_forecast"] == "已达成"

    short = run(_base_rider(fullDayDeliveryTime=60))
    assert short["achieved"] is False
    assert short["achieved_standard"] == "未达标"
    assert short["full_day_carry_min"] == 1.0
    assert short["carry_gap_min"] == 239.0

    unknown = run({k: v for k, v in _base_rider().items() if k != RD.CARRY_FIELD})
    assert unknown["achieved"] is None
    assert unknown["achieved_label"] == RD.CARRY_UNKNOWN_LABEL
    assert unknown["achieved_standard"] == RD.CARRY_UNKNOWN_LABEL
    assert unknown["std1_forecast"] == RD.CARRY_UNKNOWN_LABEL
    assert unknown["carry_gap_min"] is None
