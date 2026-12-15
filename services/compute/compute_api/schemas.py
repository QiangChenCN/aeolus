#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""计算端点的请求体 schema（Pydantic v2）—— 只做边界校验，不改变响应形状。

设计原则（H3）：
- 只覆盖两个「显式」compute 端点（rider-dimension / achievement）。通配 `/api/*`
  端点的查询参数在 handlers 里按「多值取首项」的口径解析，此处不碰以免改变行为。
- 复刻原端点的手动校验语义：team/start 经 `str(v or "").strip()` 后必须非空。
  用 before-validator 做同样的强转 + strip，确保模型接受的输入集合与原代码完全一致
  （Pydantic v2 默认不会把 int 强转 str，也不会 strip，故必须显式复刻）。
- `extra="allow"`：未知字段原样保留。校验只用于「达标判定」，真正交给 handler 的
  仍是**原始 dict**（main.py 里 `data` 不变），因此 handler 看到的每个值与以前逐字相同，
  响应形状不可能变化。
"""
from pydantic import BaseModel, ConfigDict, Field, ValidationError, field_validator


def _coerce_nonempty(v):
    """与原 `str(data.get(k) or "").strip()` 完全一致。"""
    return str(v or "").strip()


class _ComputeIn(BaseModel):
    model_config = ConfigDict(extra="allow")

    team: str = Field(min_length=1)
    start: str = Field(min_length=1)

    @field_validator("team", "start", mode="before")
    @classmethod
    def _strip(cls, v):
        return _coerce_nonempty(v)

    @classmethod
    def invalid_message(cls) -> str:
        return "缺少 team 或 start"


class RiderDimensionIn(_ComputeIn):
    pass


class AchievementIn(_ComputeIn):
    pass


def validate_compute_in(model, data):
    """校验请求体；返回 None 表示通过，否则返回原端点完全一致的错误文案。

    只做这一件事：把原来散落在端点里的
        team = str(data.get("team") or "").strip()
        start = str(data.get("start") or "").strip()
        if not team or not start: return 400 ...
    收口到 schema 层。err_message 与原代码逐字一致，故响应不变。
    """
    try:
        model.model_validate(data if isinstance(data, dict) else {})
        return None
    except ValidationError:
        return model.invalid_message()
