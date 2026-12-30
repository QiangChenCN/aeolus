#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""时段出勤看板 —— 时段出勤率 / 明细 / 全站合并（看板私有）。

成员：
  · rider_period_detail —— 骑手×时段明细（唯一真相源：只读本地 sched 原始层 + 考勤快照）
  · attend_period_source —— 共用数据源：按需现算 + 两个视图的纯投影

2026-12-30 收敛：删掉了原先直连上游的 attend_period / attend_period_all /
attend_period_station 三件套 —— 上游取数已归 Nest 后台固定周期同步，计算侧一律
只读本地原始层；「时段有效出勤（全站合并）」改由 attend_period_source.to_time_period
本地派生，口径与旧的 attend_period_all.valid_all 一致。

站点范围按用户数据权限裁剪；无应排人数（predictNum=0）的站点不进入看板。

只依赖 `analytics/core/`；不得引用其它看板的域包。
"""
