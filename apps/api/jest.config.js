/**
 * Jest 配置（此前没有，`npm test` 实际因无法解析 TS 而跑不起来）。
 *
 * 用 ts-jest 直跑 `src/**\/*.spec.ts`：单测贴在源码旁边，与 Nest 的惯例一致；
 * node_modules 由 Jest 默认的 testPathIgnorePatterns 排除。
 */
module.exports = {
  preset: 'ts-jest',
  testEnvironment: 'node',
  rootDir: 'src',
  testRegex: '.*\\.spec\\.ts$',
  moduleFileExtensions: ['ts', 'js', 'json'],
  // ts-jest 29.4+ 从 tsconfig.json 读取 isolatedModules（见该文件）：单测只转译
  // 不类型检查，生产代码仍由 nest build/tsc 把关。不在 transform 里传已弃用选项。
};
