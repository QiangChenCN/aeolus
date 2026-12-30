"""归属时间口径的回归测试：中文时间串与英文毫秒键必须等价。

背景（2026-12-30）：运单明细唯一落点收敛到 PG 后，核查发现**早期历史数据**
（2026-10-14 之前）只有「中文键 + 北京时间字符串」（如 `骑手接单时间: '2026-09-10 01:53:39'`），
没有后来才有的英文毫秒键（`assignAtLast`）。

配送超时看板早已能解析这种字符串，但 `order_rules.accept_ms` / `rider_dimension`
只认数字 → 同一份数据在不同看板间归属日口径不一致：早期数据在这些看板里
整批被判为「无法归属」而丢弃（历史单量偏少）。

现在时间解析上收到 `order_rules.to_ms`，各看板统一走它。本测试钉住：
  1. to_ms 对数字 / 数字字符串 / 中文时间串 / 非法值的处理；
  2. 同一时刻的两种形态解析结果完全一致（口径等价，不引入偏差）；
  3. accept_ms 在「只有中文键」的记录上能正确归属并兜底创建时间。
"""
import datetime

from analytics.core import order_rules as OR

BJ = datetime.timezone(datetime.timedelta(hours=8))


def _ms_of(text):
    dt = datetime.datetime.strptime(text, "%Y-%m-%d %H:%M:%S").replace(tzinfo=BJ)
    return int(dt.timestamp() * 1000)


def test_to_ms_accepts_number_and_string():
    assert OR.to_ms(1788976419000) == 1788976419000
    assert OR.to_ms("1788976419000") == 1788976419000
    assert OR.to_ms(1788976419000.0) == 1788976419000


def test_to_ms_parses_chinese_datetime_string():
    # 早期历史数据的形态：中文键值是北京时间字符串
    assert OR.to_ms("2026-09-10 01:53:39") == _ms_of("2026-09-10 01:53:39")
    assert OR.to_ms("2026-09-10 01:53") == _ms_of("2026-09-10 01:53:00")


def test_to_ms_rejects_invalid():
    assert OR.to_ms(None) is None
    assert OR.to_ms("") is None
    assert OR.to_ms("   ") is None
    assert OR.to_ms("不是时间") is None
    assert OR.to_ms("2026-13-45 99:99:99") is None


def test_english_ms_and_chinese_string_are_equivalent():
    """同一时刻的两种形态必须解析成同一毫秒 —— 否则口径会随数据批次漂移。"""
    ms = _ms_of("2026-09-10 01:53:39")
    assert OR.to_ms(ms) == OR.to_ms("2026-09-10 01:53:39")


def test_accept_ms_uses_chinese_key_when_english_missing():
    """早期数据只有中文键 → 仍要能算出归属时间（原实现返回 None，整批被丢弃）。"""
    row = {
        "trackingId": "5339315548560042064",
        "teamId": "917521136",
        "骑手接单时间": "2026-09-10 01:53:39",
    }
    ms = OR.accept_ms(row)
    assert ms == _ms_of("2026-09-10 01:53:39")
    assert OR.ms_to_ymd(ms) == "2026-09-10"


def test_accept_ms_falls_back_to_create_time():
    """接单时间缺失 → 兜底创建时间（口径不变，仅验证仍生效）。"""
    row = {"trackingCreatedAt": _ms_of("2026-09-10 08:00:00")}
    ms = OR.accept_ms(row)
    assert ms == _ms_of("2026-09-10 08:00:00")
    assert OR.ms_to_ymd(ms) == "2026-09-10"


def test_accept_ms_returns_none_when_no_timestamp_at_all():
    assert OR.accept_ms({"trackingId": "x"}) is None
    assert OR.accept_ms({"骑手接单时间": "不是时间"}) is None


def test_over_expect_seconds_works_with_chinese_time_keys():
    """T8 超时口径：送达时间 / 平台期望时间命中中文键时也要能算出超时秒数。

    早期历史数据只有中文键（'骑手送达时间' / '平台期望时间'），此前 int() 失败
    → over_expect_seconds 返回 None → 整批不参与超时判定。
    """
    row = {
        "状态描述": "配送成功",
        "骑手送达时间": "2026-09-10 12:10:00",
        "平台期望时间": "2026-09-10 12:00:00",
    }
    assert OR.over_expect_seconds(row) == 600
    assert OR.is_t8_timeout(row) is True  # 600s > 8 分钟


def test_over_expect_seconds_matches_between_english_and_chinese_keys():
    """同一时刻的两种形态，超时秒数必须一致（口径不随数据批次漂移）。"""
    cn = {"骑手送达时间": "2026-09-10 12:10:00", "平台期望时间": "2026-09-10 12:00:00"}
    ms = _ms_of("2026-09-10 12:00:00")
    en = {"completeAt": ms + 600_000, "logisticsPredictDeliveryAt": ms}
    assert OR.over_expect_seconds(cn) == OR.over_expect_seconds(en) == 600
