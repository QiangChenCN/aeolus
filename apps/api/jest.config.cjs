/**
 * Jest 配置（ESM 模式；package.json "type": "module" 故本文件必须为 .cjs）。
 *
 * 用 ts-jest 直跑 `src/**\/*.spec.ts`：单测贴在源码旁边，与 Nest 的惯例一致；
 * node_modules 由 Jest 默认的 testPathIgnorePatterns 排除。
 *
 * ESM 要点：
 *  · useESM + extensionsToTreatAsEsm：ts-jest 输出 ESM，配合 NODE_OPTIONS=--experimental-vm-modules；
 *  · moduleNameMapper 把源码里的 `.js` 后缀映射回 `.ts`，与 NodeNext 编译产物保持一致；
 *  · ts-jest 从 tsconfig.json 读取 isolatedModules，单测只转译不类型检查，生产代码由 nest build 把关。
 */
module.exports = {
  preset: 'ts-jest/presets/default-esm',
  testEnvironment: 'node',
  rootDir: 'src',
  testRegex: '.*\\.spec\\.ts$',
  moduleFileExtensions: ['ts', 'js', 'json'],
  extensionsToTreatAsEsm: ['.ts'],
  setupFiles: ['<rootDir>/../jest.setup.mjs'],
  transform: {
    '^.+\\.tsx?$': ['ts-jest', { useESM: true }],
  },
  moduleNameMapper: {
    '^(\\.{1,2}/.*)\\.js$': '$1',
  },
};
