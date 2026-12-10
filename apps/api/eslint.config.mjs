import tsParser from '@typescript-eslint/parser';

/* 后端 ESLint 9 扁平配置。
 * 使用 @typescript-eslint/parser 解析 TypeScript（含装饰器）；类型相关检查由
 * tsc（nest build）负责，这里只跑与 TS AST 兼容的核心语法/结构规则。
 * 存量代码里存在重复 import 与 finally 内 return，先降为 warn 不阻塞；
 * 可自动修复但存量命中较多的空白/转义规则不启用，避免 lint --fix 改动无关文件。
 */
export default [
  {
    files: ['src/**/*.ts'],
    languageOptions: {
      parser: tsParser,
      ecmaVersion: 2022,
      sourceType: 'module',
      parserOptions: {
        ecmaFeatures: { decorators: true },
      },
    },
    rules: {
      'no-dupe-args': 'error',
      'no-dupe-keys': 'error',
      'no-duplicate-imports': 'warn',
      'no-func-assign': 'error',
      'no-import-assign': 'error',
      'no-obj-calls': 'error',
      'no-self-assign': 'error',
      'no-sparse-arrays': 'error',
      'no-unexpected-multiline': 'error',
      'no-unsafe-finally': 'warn',
      'no-unsafe-negation': 'error',
      'use-isnan': 'error',
      'valid-typeof': 'error',
    },
  },
];
