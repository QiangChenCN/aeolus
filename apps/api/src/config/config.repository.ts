/**
 * 类型化配置访问层：业务侧读 code 层配置的推荐入口。
 *
 * 相比各模块自己 `fs.readFileSync(path.join(root, ...))`，这里：
 *  - 路径来自 config.registry（单一声明），不再硬编码相对层级；
 *  - 读取后按 schema 校验，坏数据返回 null 而非把非法结构带进业务；
 *  - 返回类型由 CodeConfigValueMap 推断，调用方无需 `as any`。
 *
 * 不改动 ConfigFileStoreService / ConfigService 门面的既有签名（行为锁定），
 * 本服务是新增能力，供新代码与后续迁移使用。
 */
import { Injectable } from '@nestjs/common';
import * as fs from 'fs';
import * as path from 'path';
import { resolveRepoRoot } from './repo-root.js';
import { CONFIG_REGISTRY, ConfigKey } from './config.registry.js';
import { CodeConfigKey, CodeConfigValueMap } from './config.types.js';

@Injectable()
export class ConfigRepository {
  /** 读 code 层配置并校验；文件缺失或结构非法返回 null（启动期已 fail-fast，此处防御运行期改动）。 */
  readConfig<K extends CodeConfigKey>(key: K): CodeConfigValueMap[K] | null {
    const entry = CONFIG_REGISTRY[key];
    if (!entry || entry.layer !== 'code' || !entry.schema) return null;

    const abs = path.join(resolveRepoRoot(), entry.locator);
    if (!fs.existsSync(abs)) return null;

    try {
      const raw = JSON.parse(fs.readFileSync(abs, 'utf-8'));
      const { error, value } = entry.schema.validate(raw, { abortEarly: false });
      if (error) return null;
      return value as CodeConfigValueMap[K];
    } catch {
      return null;
    }
  }

  /** 仅供审计/工具：按注册表键取绝对路径，业务代码不应直接用它读 secret/runtime。 */
  resolvePath(key: ConfigKey): string {
    return path.join(resolveRepoRoot(), CONFIG_REGISTRY[key].locator);
  }
}
