// Jest ESM 模式默认不注入 `jest` 全局对象（与 CJS 模式不同）。
// 单测沿用既有 `jest.fn()` / `jest.spyOn()` 写法，这里显式挂载官方 @jest/globals 实例，
// 避免Rewrite全部 78 个 spec 文件；不改变任何断言语义。
import { jest } from '@jest/globals';

globalThis.jest = jest;
