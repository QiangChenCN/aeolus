import * as fs from 'fs';
import { fileURLToPath } from 'node:url';
import * as path from 'path';

/**
 * P2 护栏：被多个看板/进程共享的表的 DDL 只能定义一次（modules/pg/ddl.ts）。
 * 过去这些 CREATE TABLE 在每个写入方各抄一份，且索引定义不一致（有的带 idx_，
 * 有的不带），导致最终表结构取决于哪个模块先初始化。此测试防止有人再抄回去。
 */
const SHARED_TABLES = ['delivery_realtime', 'violation_realtime', 'violation', 'cron_kv'];

function walk(dir: string): string[] {
  const out: string[] = [];
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const p = path.join(dir, entry.name);
    if (entry.isDirectory()) out.push(...walk(p));
    else if (entry.name.endsWith('.ts')) out.push(p);
  }
  return out;
}

describe('共享表 DDL 单一来源', () => {
const __dirname = path.dirname(fileURLToPath(import.meta.url));
  const srcRoot = path.resolve(__dirname, '../..');
  const canonical = path.resolve(__dirname, 'ddl.ts');

  it('每张共享表的 CREATE TABLE 只出现在 ddl.ts', () => {
    const files = walk(srcRoot).filter((f) => f !== canonical);
    for (const table of SHARED_TABLES) {
      const needle = `CREATE TABLE IF NOT EXISTS ${table} (`;
      const offenders = files.filter((f) => fs.readFileSync(f, 'utf-8').includes(needle));
      expect({ table, offenders }).toEqual({ table, offenders: [] });
    }
  });

  it('ddl.ts 收录全部共享表且索引齐全', () => {
    const ddl = fs.readFileSync(canonical, 'utf-8');
    for (const table of SHARED_TABLES) {
      expect(ddl).toContain(`CREATE TABLE IF NOT EXISTS ${table} (`);
    }
    expect(ddl).toContain('idx_delivery_realtime_date_team');
    expect(ddl).toContain('idx_violation_realtime_date');
    expect(ddl).toContain('idx_violation_date');
  });
});
