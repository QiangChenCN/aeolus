import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, resolve } from 'node:path';

const here = dirname(fileURLToPath(import.meta.url));
const sideSrc = readFileSync(resolve(here, '../../src/components/layout/AppSide.vue'), 'utf-8');
const routerSrc = readFileSync(resolve(here, '../../src/router/index.js'), 'utf-8');
const navSrc = readFileSync(resolve(here, '../../../shared/src/utils/nav.js'), 'utf-8');

/**
 * 系统设置一级菜单回归：它没有自己的落地页（总览页已下线），
 * 侧栏只作为分组存在——点击整行只展开子菜单，不得再跳转 /settings。
 */
describe('系统设置一级菜单', () => {
  it('侧栏系统设置为纯分组，不再带一级页面 kind', () => {
    expect(sideSrc).toContain("key: 'sys', name: '系统设置', icon: 'Setting', children: sysSubs");
    expect(sideSrc).not.toContain("kind: 'syscfg'");
  });

  it('旧 /settings 地址重定向到个人中心，总览页已下线', () => {
    expect(routerSrc).toContain("{ path: 'settings', redirect: { name: 'profile' } }");
    expect(routerSrc).not.toContain('SystemSettingsView');
  });

  it('navTo 不再映射 syscfg（无一级页面即无落地路径）', () => {
    expect(navSrc).not.toContain("case 'syscfg'");
  });
});
