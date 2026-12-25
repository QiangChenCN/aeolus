import { Injectable } from '@nestjs/common';
import * as fs from 'fs';
import * as path from 'path';
import { dirs, ROOT } from '../../config/paths.js';

/**
 * 配置落盘的唯一底层入口：所有领域服务都通过它读写 JSON。
 * 保留原 ConfigService 的路径约定与原子写语义：
 *   · stdPath → services/compute/dashboard/standard/<name>
 *   · rootPath → PROJECT_ROOT/<relPath>
 *   · runtimePath → apps/api/runtime/<name>
 * 非法/损坏 JSON 一律读成 null，由调用方决定兜底（与原 readJson 完全一致）。
 */
@Injectable()
export class ConfigFileStoreService {
  readonly root: string = ROOT;
  readonly stdDir: string = dirs.computeStandard();

  stdPath(name: string): string {
    return path.join(this.stdDir, name);
  }

  rootPath(relPath: string): string {
    return path.join(this.root, ...relPath.split('/'));
  }

  runtimePath(name: string): string {
    return dirs.runtime(name);
  }

  readJson(file: string): any {
    try {
      return JSON.parse(fs.readFileSync(file, 'utf-8'));
    } catch {
      return null;
    }
  }

  atomicWrite(file: string, obj: unknown): void {
    const tmp = `${file}.tmp`;
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(tmp, JSON.stringify(obj, null, 2), 'utf-8');
    fs.renameSync(tmp, file);
  }

  readStdJson(name: string): any {
    return this.readJson(this.stdPath(name));
  }

  writeStdJson(name: string, obj: unknown): void {
    this.atomicWrite(this.stdPath(name), obj);
  }

  readRootJson(relPath: string): any {
    return this.readJson(this.rootPath(relPath));
  }

  writeRootJson(relPath: string, obj: unknown): void {
    this.atomicWrite(this.rootPath(relPath), obj);
  }
}
