import { describe, it, expect } from 'vitest';
import {
  filterPlugins, normalizePlugin, normalizePlugins, pluginStageLabels,
  pluginStatusLabel, pluginStatusType,
} from '../../../src/features/bot-console/bot-plugin-market.js';

/**
 * 插件市场模型（与后端 bot-plugin.service.ts 同口径）。
 *
 * 口径要点：目录只列本部署真实注册的处理器；安装＝接入路由规则，卸载＝移除规则。
 */
describe('插件市场模型', () => {
  it('归一化市场条目，缺字段不炸', () => {
    const p = normalizePlugin({ id: 'x', name: '处理器', tags: ['a'], stages: ['process'], installed: true, enabled: true });
    expect(p.id).toBe('x');
    expect(p.name).toBe('处理器');
    expect(p.tags).toEqual(['a']);
    expect(p.installed).toBe(true);
    expect(p.enabled).toBe(true);
    expect(p.bindingId).toBe('');
  });

  it('归一化列表时丢掉没有 id 的条目', () => {
    const list = normalizePlugins([{ id: 'a' }, { name: '无 id' }, null, 'x']);
    expect(list.map((p) => p.id)).toEqual(['a']);
  });

  it('关键词按名称、说明、标签匹配，空关键词返回全部', () => {
    const list = normalizePlugins([
      { id: 'a', name: '运力查询', description: '查骑手运力', tags: ['报表'] },
      { id: 'b', name: '天气播报', description: '每天播报', tags: ['天气'] },
    ]);
    expect(filterPlugins(list, '')).toHaveLength(2);
    expect(filterPlugins(list, '运力').map((p) => p.id)).toEqual(['a']);
    expect(filterPlugins(list, '天气').map((p) => p.id)).toEqual(['b']);
    expect(filterPlugins(list, '标签不存在')).toHaveLength(0);
  });

  it('安装状态文案与标签色', () => {
    expect(pluginStatusLabel({ installed: false })).toBe('未安装');
    expect(pluginStatusLabel({ installed: true, enabled: true })).toBe('已启用');
    expect(pluginStatusLabel({ installed: true, enabled: false })).toBe('已停用');
    expect(pluginStatusType({ installed: false })).toBe('info');
    expect(pluginStatusType({ installed: true, enabled: true })).toBe('success');
    expect(pluginStatusType({ installed: true, enabled: false })).toBe('warning');
  });

  it('阶段显示中文名', () => {
    expect(pluginStageLabels({ stages: ['process', 'command'] })).toEqual(['处理', '命令']);
    expect(pluginStageLabels({ stages: [] })).toEqual([]);
  });
});
