/**
 * 仓库根定位：后端唯一实现。
 *
 * 优先级：AEOLUS_REPO_ROOT → PROJECT_ROOT → 向上查找 .git。
 * 与 services/compute/analytics/core/paths.py 同算法、同 env 名，避免两侧漂移。
 *
 * 背景：历史上 configuration.ts 用「同时含 apps/ 与 services/」判定、paths.ts 用
 * 「.git」判定，两套算法在旧布局（根目录 backend/）与新布局（apps/api）间曾各算错
 * 一层（apps/apps/api）。统一到本文件后，任何调用方都得到同一个仓库根。
 *
 * 不要在 .env 里设 PROJECT_ROOT=.. 这类相对值：本函数对显式值只做 path.resolve，
 * 相对值会相对 cwd 解析，部署 cwd 变化时算错。不设即可，自动向上找 .git 最稳。
 */
import * as fs from 'fs';
import * as path from 'path';

export const REPO_ROOT_ENV = 'AEOLUS_REPO_ROOT';

/** 每次调用都重新解析：支持测试运行期注入临时根（config.service.spec.ts / raw-cache.spec.ts）。 */
export function resolveRepoRoot(from: string = process.cwd()): string {
  const explicit = process.env[REPO_ROOT_ENV] || process.env.PROJECT_ROOT;
  if (explicit && explicit.trim()) return path.resolve(explicit.trim());

  let dir = path.resolve(from);
  while (dir && dir !== path.dirname(dir)) {
    if (fs.existsSync(path.join(dir, '.git'))) return dir;
    dir = path.dirname(dir);
  }
  // 兜底与旧实现一致：找不到 .git（如打包后仅拷贝源码）时退回上一级目录。
  return path.resolve(from, '..');
}
