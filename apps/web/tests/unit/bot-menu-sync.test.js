import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, resolve } from 'node:path';

const here = dirname(fileURLToPath(import.meta.url));
const sideSrc = readFileSync(resolve(here, '../../src/components/layout/AppSide.vue'), 'utf-8');
const catalogSrc = readFileSync(resolve(here, '../../../api/src/modules/auth/menu-catalog.ts'), 'utf-8');

/**
 * Bot 菜单同步回归：后端菜单目录、前端侧栏、路由三处的键必须一致。
 * 之前后端改成 bot:manage 却漏改静态侧栏，导致统一页无入口——此处钉死契约。
 */
describe('Bot 管理菜单契约', () => {
  it('前端侧栏使用 bot:manage 作为唯一入口', () => {
    expect(sideSrc).toContain("key: 'bot:manage'");
    expect(sideSrc).not.toContain("key: 'bot:assembly'");
    expect(sideSrc).not.toContain("key: 'bot:credentials'");
    expect(sideSrc).not.toContain("key: 'bot:instances'");
  });

  it('后端菜单目录与前端侧栏键一致', () => {
    expect(catalogSrc).toContain("key: 'bot:manage'");
    expect(catalogSrc).not.toContain("key: 'bot:assembly'");
  });
});
