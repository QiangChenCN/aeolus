import * as fs from 'fs';
import { fileURLToPath } from 'node:url';
import * as os from 'os';
import * as path from 'path';
import { validateRootConfigs, configSchemas } from './config.schema.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const REPO_ROOT = path.resolve(__dirname, '../../../..');

describe('仓库根 config schema 启动校验', () => {
  it('真实仓库根的四个配置文件全部通过 schema', () => {
    const validated = validateRootConfigs(REPO_ROOT);
    expect(validated.sort()).toEqual(
      Object.keys(configSchemas).map((f) => `config/${f}`).sort(),
    );
  });

  it('缺失文件跳过，不报错', () => {
    const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'aeolus-schema-'));
    try {
      expect(validateRootConfigs(tmp)).toEqual([]);
    } finally {
      fs.rmSync(tmp, { recursive: true, force: true });
    }
  });

  it('存在但结构损坏的文件 fail-fast', () => {
    const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'aeolus-schema-'));
    try {
      fs.mkdirSync(path.join(tmp, 'config'));
      fs.writeFileSync(
        path.join(tmp, 'config', 'paths.json'),
        JSON.stringify({ repoRootEnv: 'AEOLUS_REPO_ROOT', dirs: {} }),
      );
      expect(() => validateRootConfigs(tmp)).toThrow(/paths\.json 结构校验失败/);
    } finally {
      fs.rmSync(tmp, { recursive: true, force: true });
    }
  });

  it('非法 JSON fail-fast', () => {
    const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'aeolus-schema-'));
    try {
      fs.mkdirSync(path.join(tmp, 'config'));
      fs.writeFileSync(path.join(tmp, 'config', 'paths.json'), '{not json');
      expect(() => validateRootConfigs(tmp)).toThrow(/不是合法 JSON/);
    } finally {
      fs.rmSync(tmp, { recursive: true, force: true });
    }
  });
});
