/**
 * 插件市场模型（与后端 bot-plugin.service.ts 同口径）。
 *
 * 口径要点（与 LangBot 的差异，界面上必须说清楚）：
 *  - 市场目录来自本部署**真实注册**的处理器，不是远程插件商店；
 *  - 「安装」＝把处理器接到该机器人的路由规则末尾（兜底规则）；
 *  - 「卸载」＝移除那条规则；「启用/停用」＝切换该规则是否生效。
 */

/** 阶段中文名（与 bot-pipeline-config.js 的阶段表一致）。 */
export const PLUGIN_STAGE_LABELS = {
  preproc: '预处理',
  admission: '准入',
  command: '命令',
  process: '处理',
  respback: '回复后',
};

/** 归一化一条市场条目。 */
export function normalizePlugin(raw) {
  const src = raw && typeof raw === 'object' ? raw : {};
  return {
    id: String(src.id || ''),
    name: String(src.name || src.id || ''),
    author: String(src.author || ''),
    version: String(src.version || ''),
    description: String(src.description || ''),
    type: String(src.type || 'plugin'),
    tags: Array.isArray(src.tags) ? src.tags.map((t) => String(t)) : [],
    stages: Array.isArray(src.stages) ? src.stages.map((s) => String(s)) : [],
    installed: src.installed === true,
    enabled: src.enabled === true,
    bindingId: String(src.binding_id || ''),
    bindingSummary: String(src.binding_summary || ''),
  };
}

/** 归一化整份市场列表。 */
export function normalizePlugins(list) {
  return (Array.isArray(list) ? list : []).map(normalizePlugin).filter((p) => p.id);
}

/** 关键词过滤（按名称、说明、标签、id 匹配，空关键词返回全部）。 */
export function filterPlugins(plugins, keyword) {
  const list = Array.isArray(plugins) ? plugins : [];
  const kw = String(keyword || '').trim().toLowerCase();
  if (!kw) return list;
  return list.filter((p) => {
    const haystack = [p.name, p.description, p.id, ...p.tags].join(' ').toLowerCase();
    return haystack.includes(kw);
  });
}

/** 安装状态文案。 */
export function pluginStatusLabel(plugin) {
  if (!plugin.installed) return '未安装';
  return plugin.enabled ? '已启用' : '已停用';
}

/** 安装状态标签色（Element Plus 的 tag type）。 */
export function pluginStatusType(plugin) {
  if (!plugin.installed) return 'info';
  return plugin.enabled ? 'success' : 'warning';
}

/** 阶段中文名列表。 */
export function pluginStageLabels(plugin) {
  return (plugin?.stages || []).map((s) => PLUGIN_STAGE_LABELS[s] || s);
}
