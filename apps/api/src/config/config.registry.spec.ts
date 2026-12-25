import { CONFIG_REGISTRY, schemaEntries, entriesByLayer, getEntry } from './config.registry.js';
import { ConfigRepository } from './config.repository.js';

describe('配置注册表与类型化访问层', () => {
  it('注册表四层齐全，code 层四个条目都带 schema', () => {
    const code = entriesByLayer('code');
    expect(code.map((e) => e.key).sort()).toEqual(
      ['assessmentRules', 'computeContract', 'paths', 'tierScoreCases'].sort(),
    );
    for (const e of code) {
      expect(e.versioned).toBe(true);
      expect(e.schema).toBeDefined();
    }
    expect(entriesByLayer('secret').every((e) => !e.versioned)).toBe(true);
    expect(entriesByLayer('runtime').every((e) => !e.versioned)).toBe(true);
  });

  it('schemaEntries 与注册表 code 层一一对应', () => {
    expect(schemaEntries()).toHaveLength(entriesByLayer('code').length);
    for (const s of schemaEntries()) expect(s.locator).toMatch(/^config\//);
  });

  it('getEntry 能解析已知键', () => {
    expect(getEntry('paths').locator).toBe('config/paths.json');
    expect(getEntry('botCredentials').layer).toBe('secret');
  });

  it('readConfig 从真实仓库根读出类型化配置', () => {
    const repo = new ConfigRepository();
    const paths = repo.readConfig('paths');
    expect(paths).not.toBeNull();
    expect(paths!.dirs.appsApiRuntime).toContain('apps/api/runtime');

    const contract = repo.readConfig('computeContract');
    expect(contract!.pythonGetRoutes.length).toBeGreaterThan(0);

    const rules = repo.readConfig('assessmentRules');
    expect(rules!.metrics.length).toBeGreaterThan(0);
  });
});
