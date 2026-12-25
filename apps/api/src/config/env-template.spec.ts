import * as fs from 'fs';
import { fileURLToPath } from 'node:url';
import * as path from 'path';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const REPO_ROOT = path.resolve(__dirname, '../../../..');
const TEMPLATE = path.join(REPO_ROOT, '.env.example');

/** 从模板提取「声明过的 key」（含被 # 注释掉的），用于覆盖度断言。 */
function declaredKeys(text: string): Set<string> {
  const keys = new Set<string>();
  for (const line of text.split(/\r?\n/)) {
    const m = line.match(/^#?\s*([A-Z][A-Z0-9_]*)=/);
    if (m) keys.add(m[1]);
  }
  return keys;
}

describe('env 模板单一来源', () => {
  const template = fs.readFileSync(TEMPLATE, 'utf-8');

  it('根模板存在且声明了启动必需与部署注入的关键 key', () => {
    const keys = declaredKeys(template);
    for (const required of [
      'PORT', 'NODE_ENV', 'AUTH_TOKEN', 'NEST_AUTH_TOKEN', 'WORKBENCH_DIR',
      'PYTHON_COMPUTE_URL', 'DATABASE_URL', 'PG_POOL_MAX', 'WB_ADMIN_PASSWORD',
      'OTEL_ENABLED', 'VITE_OTEL_ENABLED', 'QWEATHER_KEY', 'QWEATHER_GEO_KEY',
      'DEEPSEEK_API_KEY', 'DT_APP_KEY', 'DT_CORP_ID',
    ]) {
      expect(keys.has(required)).toBe(true);
    }
  });

  it('两个旧模板已降级为指向根模板的存根（无 env key）', () => {
    for (const stub of ['apps/api/.env.example', 'deploy/.env.example']) {
      const text = fs.readFileSync(path.join(REPO_ROOT, stub), 'utf-8');
      expect(declaredKeys(text).size).toBe(0);
      expect(text).toMatch(/\.env\.example/);
    }
  });

  it('部署脚本从根模板生成 .env', () => {
    for (const script of ['deploy/setup.sh', 'deploy/update.sh']) {
      const text = fs.readFileSync(path.join(REPO_ROOT, script), 'utf-8');
      expect(text).toMatch(/cp \.env\.example \/opt\/aeolus\/\.env/);
    }
  });

  it('DATABASE_URL 在模板中保持注释，避免部署脚本误判为已配置', () => {
    const lines = template.split(/\r?\n/);
    expect(lines.some((l) => /^#\s*DATABASE_URL=/.test(l))).toBe(true);
    expect(lines.some((l) => /^DATABASE_URL=/.test(l))).toBe(false);
  });
});
