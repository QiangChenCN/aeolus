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
  it('一级节点直达仪表盘，五个二级菜单与后端目录逐项对齐', () => {
    expect(sideSrc).toContain("kind: 'botcfg', id: 'manage'");
    for (const key of ['bot:schedules', 'bot:bots', 'bot:processors', 'bot:knowledge', 'bot:extensions']) {
      expect(sideSrc).toContain(`key: '${key}'`);
      expect(catalogSrc).toContain(`key: '${key}'`);
    }
    expect(sideSrc).not.toContain("key: 'bot:assembly'");
    expect(sideSrc).not.toContain("key: 'bot:credentials'");
    expect(sideSrc).not.toContain("key: 'bot:instances'");
  });

  it('bot:manage 保留为 hidden 授权叶子；归属按原版纠正', () => {
    expect(catalogSrc).toContain("key: 'bot:manage'");
    expect(catalogSrc).toContain('hidden: true');
    expect(sideSrc).toContain("kind: 'bot-accounts'");
    expect(sideSrc).toContain("kind: 'bot-runners'");
    expect(catalogSrc).toContain("kind: 'bot-accounts'");
    expect(catalogSrc).toContain("kind: 'bot-runners'");
    expect(catalogSrc).not.toContain("key: 'bot:assembly'");
  });
});
