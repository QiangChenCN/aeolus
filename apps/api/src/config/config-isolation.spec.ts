import { execFileSync } from 'child_process';
import { fileURLToPath } from 'node:url';
import * as fs from 'fs';
import * as path from 'path';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const REPO_ROOT = path.resolve(__dirname, '../../../..');

function git(...args: string[]): string {
  return execFileSync('git', ['-C', REPO_ROOT, ...args], {
    encoding: 'utf-8',
    stdio: ['ignore', 'pipe', 'ignore'], // 吞掉 --error-unmatch 探测未跟踪文件时的 stderr 噪音
  }).trim();
}

function isTracked(rel: string): boolean {
  try {
    git('ls-files', '--error-unmatch', rel);
    return true;
  } catch {
    return false;
  }
}

function isIgnored(rel: string): boolean {
  try {
    git('check-ignore', '-q', rel);
    return true;
  } catch {
    return false;
  }
}

describe('敏感/活数据配置隔离护栏', () => {
  // 与 config.registry.ts 的 secret + runtime 层 locator 对齐；注册表新增条目时须同步此处。
  const SENSITIVE = [
    'apps/api/config/bot_config.json',
    'apps/api/runtime/minio_config.json',
    'apps/api/runtime/qweather_config.json',
    'apps/api/runtime/teams.json',
    'apps/api/runtime/.service_quality_targets.json',
    'apps/api/runtime/bot_manifest.json',
    'services/compute/dashboard/standard/standard_grade_settings.json',
  ];

  it('注册表 secret/runtime 文件全部未被 git 跟踪且被忽略', () => {
    for (const rel of SENSITIVE) {
      expect(isTracked(rel)).toBe(false);
      expect(isIgnored(rel)).toBe(true);
    }
  });

  it('注册表声明的敏感文件与快照脚本覆盖清单一致', () => {
    const script = fs.readFileSync(path.join(REPO_ROOT, 'scripts', 'config-snapshot.sh'), 'utf-8');
    for (const rel of SENSITIVE) {
      expect(script).toContain(rel);
    }
  });

  it('code 层配置文件均被 git 跟踪（随代码发布/回滚）', () => {
    for (const file of ['paths.json', 'assessment-rules.json', 'compute-contract.json', 'tier-score-cases.json']) {
      expect(isTracked(`config/${file}`)).toBe(true);
    }
  });
});
