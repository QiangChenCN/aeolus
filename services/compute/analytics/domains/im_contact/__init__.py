"""IM 电联看板（独立看板，2026-10-17 新建）。

数据源：Quark/Aeolus FBI 报表 473269「电联 & IM 回复」（透视表，行维度到骑手）。
  · 取数 + 累计落库在 Nest `apps/api/src/modules/im-contact/`：默认取 T-1 所在月整月，
    按 送达日期+骑手id 去重 upsert 到 PostgreSQL 的 `im_contact_records` 表
    （跨月累计历史），同时每月导出可读备份 `apps/api/runtime/IM电联明细.YYYY-MM.json`；
    本包只读取库计算，零 HTTP。
  · 与考核看板（analytics/domains/assessment）**不共用任何业务代码**：字段口径、聚合逻辑
    均在本目录独立实现；仅复用基础设施 `analytics.core.cache`（进程内结果缓存 / 今日日期）。

口径（与报表一致，比率一律由单量重算、不跨行平均）：
  · 送达电联率   = 剔除后有效电联单量 / 剔除后接单量 × 100
  · IM及时回复率 = IM及时回复单量 / IM咨询单量 × 100

公开面（`__all__`）：
  · board.py   区间聚合（供 compute_api 的 /api/im-contact/data 调用）

跨看板边界（services/compute/scripts/check-arch.mjs 的 R4）：其它看板不得引用本包内部模块。
"""

__all__ = ['board']
