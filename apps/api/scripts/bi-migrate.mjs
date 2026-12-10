import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import pg from 'pg';

const here = path.dirname(fileURLToPath(import.meta.url));
const schemaFile = path.resolve(here, '../src/modules/bi/bi-schema.ts');
const envFile = path.resolve(here, '../../../.env');

function databaseUrl() {
  if (process.env.DATABASE_URL) return process.env.DATABASE_URL;
  if (!fs.existsSync(envFile)) return '';
  const line = fs.readFileSync(envFile, 'utf8').split(/\r?\n/)
    .find((l) => /^DATABASE_URL=/.test(l));
  return line ? line.slice(line.indexOf('=') + 1).replace(/^["']|["']$/g, '').trim() : '';
}

const url = databaseUrl();
if (!url) {
  console.error('缺少 DATABASE_URL：请在仓库根 .env 配置，或导出环境变量');
  process.exit(1);
}

const source = fs.readFileSync(schemaFile, 'utf8');
const match = source.match(/const BI_DDL\s*=\s*`([\s\S]*?)`;/);
if (!match) {
  console.error('未能从 bi-schema.ts 提取 DDL');
  process.exit(1);
}

const client = new pg.Client({ connectionString: url });
try {
  await client.connect();
  await client.query(match[1]);
  console.log('BI DDL 已按幂等方式执行完成');
} catch (e) {
  console.error('BI 迁移失败：', e.message);
  process.exitCode = 1;
} finally {
  await client.end();
}
