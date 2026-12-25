import { copyFileSync, mkdirSync, readdirSync } from 'node:fs';
import { resolve } from 'node:path';
import { defineConfig } from 'tsup';

/**
 * 把跨语言事实源 JSON 原样拷到 dist/dicts/。
 *
 * TS 侧的 JSON 已被 esbuild 内联进 bundle（这是修掉「dist/esm 对 Node 原生 ESM
 * 不可用」的关键），但 **Python 计算侧读的是文件**：services/compute/analytics/core/field_dicts.py
 * 按 packages/shared/src/dicts → packages/shared/dist/dicts 的顺序找文件。
 * 服务器上 dist/ 会随 CI rsync 下发，故这里补一份 dist/dicts，让 Python 的兜底路径继续有效
 * （契约测试 test_field_dicts_contract.py 也校验 src/dist 内容一致）。
 *
 * 拷贝的是 src/dicts/*.json 这份**唯一事实源**，不是打包产物 —— 不存在第二份口径。
 * 只拷 *.json：不拷同目录的 .ts 派生层（那是 TS 源码，已被打进 bundle）。
 */
function copyDictFacts() {
  const src = resolve(__dirname, 'src', 'dicts');
  const dest = resolve(__dirname, 'dist', 'dicts');
  mkdirSync(dest, { recursive: true });
  for (const name of readdirSync(src)) {
    if (!name.endsWith('.json')) continue;
    copyFileSync(resolve(src, name), resolve(dest, name));
  }
}

/**
 * @aeolus/shared 的构建配置。
 *
 * 背景：此前本包用「3 个 tsconfig + 手工 postbuild 脚本」做 dual emit
 * （dist/cjs 走 CommonJS 给 NestJS，dist/esm 走 ESM 给 Vite），代价是：
 *   1. tsc 要跑两遍，产物 1.1M（源码仅 184K）；
 *   2. d.ts 也生成两份（cjs/esm 各一份），类型来源分裂；
 *   3. 为规避 dual package hazard，要手工往产物目录塞 package.json 标记 type；
 *   4. dist/esm/dicts/*.json 是「裸 JSON 导入」——tsc 原样保留 import raw from './x.json'，
 *      而 Node 原生 ESM 要求 JSON 导入带 with { type: 'json' }，
 *      所以 dist/esm 产物对 Node 原生 ESM **一直不可用**（只有 Vite 能消费，因为打包器处理 JSON）。
 *
 * 改用 tsup 后：
 *   · esbuild 原生内联 JSON 导入 → dist/esm 可被 Node 原生 ESM 直接加载（修掉上述 bug）；
 *   · dts 只生成一份，类型单一来源；
 *   · 不再需要手工 postbuild 塞 type 标记（tsup 用 .cjs/.mjs 后缀区分格式，天然规避 dual hazard）；
 *   · 源码 sourcemap/declarationMap 关闭（内部 monorepo 包用不上，产物显著瘦身）。
 *
 * 注意：JSON 的「跨语言事实源」语义不变 —— packages/shared/src/dicts/*.json 仍是唯一事实源，
 * Python 计算侧（services/compute/analytics/core/field_dicts.py）读的是 src/ 下的同一份文件，
 * 内联只发生在本包产物内部，不影响 Python 侧读取路径。
 */
export default defineConfig({
  entry: ['src/index.ts'],
  format: ['esm', 'cjs'],
  dts: true,
  // 内部 monorepo 包：消费方就在同仓库，源码就在旁边，sourcemap / declarationMap 无实际用途。
  sourcemap: false,
  clean: true,
  // 不做代码压缩：产物会随 NestJS 一起进服务端，保留可读 stack trace 便于排障。
  minify: false,
  // 保留模块结构与命名，便于服务端定位问题文件。
  splitting: false,
  target: 'node20',
  // 双格式各自独立入口，避免 require(esm) 在旧 Node 上的兼容分支。
  outExtension: ({ format }) => ({ js: format === 'cjs' ? '.cjs' : '.mjs' }),
  // 构建完成后把事实源 JSON 拷到 dist/dicts/（供 Python 侧按文件读取，见上方注释）。
  onSuccess: async () => {
    copyDictFacts();
  },
});
