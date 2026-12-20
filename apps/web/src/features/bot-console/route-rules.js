/**
 * 路由规则的纯逻辑（与后端 apps/api/src/modules/bots/bot-config.normalize.ts 同口径）。
 *
 * 之所以前端也有一份：覆盖冲突提示要在渲染时立刻算出来（后端目前只在保存时归一），
 * 放在前端可以让用户改规则的当下就看到「这条永远不会运行」。
 */

/**
 * 事件模式工具（对齐 LangBot web/src/app/home/components/event-patterns/event-pattern-groups.ts）。
 */

/** supported 是否覆盖 required。 */
export function eventPatternCovers(supported, required) {
  if (!supported || !required) return false;
  if (supported === '*' || supported === required) return true;
  return supported.endsWith('.*') && required.startsWith(supported.slice(0, -1));
}

/** 事件模式所属命名空间（`*` 单独成组）。 */
export function eventPatternNamespace(pattern) {
  if (!pattern) return '';
  return pattern === '*' ? '*' : pattern.split('.')[0] || pattern;
}

/**
 * 可选的命名空间通配：同一命名空间下有 2 个以上事件时才提供 `ns.*`。
 */
export function eventNamespaces(events) {
  const counts = new Map();
  (Array.isArray(events) ? events : []).forEach((e) => {
    if (!e || e === '*' || e.endsWith('.*')) return;
    const ns = eventPatternNamespace(e);
    counts.set(ns, (counts.get(ns) || 0) + 1);
  });
  return Array.from(counts.entries())
    .filter(([, n]) => n >= 2)
    .map(([ns]) => `${ns}.*`)
    .sort();
}

/** 按命名空间给事件模式分组（`*` 排最前，组内通配排最前）。 */
export function groupEventPatterns(patterns) {
  const groups = new Map();
  (Array.isArray(patterns) ? patterns : []).forEach((pattern) => {
    const ns = eventPatternNamespace(pattern);
    const group = groups.get(ns) || [];
    if (!group.includes(pattern)) group.push(pattern);
    groups.set(ns, group);
  });
  return Array.from(groups.entries())
    .sort(([l], [r]) => (l === '*' ? -1 : r === '*' ? 1 : l.localeCompare(r)))
    .map(([namespace, groupPatterns]) => ({
      namespace,
      patterns: groupPatterns.sort((l, r) => {
        const lw = l.endsWith('.*');
        const rw = r.endsWith('.*');
        if (lw !== rw) return lw ? -1 : 1;
        return l.localeCompare(r);
      }),
    }));
}

/**
 * 找出被覆盖的规则：{ shadowed: 下标, covers: 下标 }。
 *
 * 对齐 LangBot 的「部分路由存在覆盖冲突」：
 * 两条启用规则先按 (priority 大, order 小) 定胜者，胜者的事件模式覆盖落败者，
 * 且胜者无条件或两者条件完全相同时，落败者永远轮不到。
 */
export function findRouteConflicts(rules) {
  const enabled = (Array.isArray(rules) ? rules : [])
    .map((binding, index) => ({ binding, index }))
    .filter(({ binding }) => binding.enabled !== false);
  const out = [];
  for (let left = 0; left < enabled.length; left += 1) {
    for (let right = left + 1; right < enabled.length; right += 1) {
      const a = enabled[left];
      const b = enabled[right];
      const [winner, shadowed] = routePrecedes(a.binding, a.index, b.binding, b.index)
        ? [a, b]
        : [b, a];
      if (!eventPatternCovers(winner.binding.event_pattern, shadowed.binding.event_pattern)) continue;
      const winnerFilters = winner.binding.filters || [];
      if (!winnerFilters.length || filtersEqual(winner.binding, shadowed.binding)) {
        out.push({ shadowed: shadowed.index, covers: winner.index });
      }
    }
  }
  return out;
}

/** 谁先生效：优先级高的先，同优先级看 order 小的先。 */
function routePrecedes(a, aIndex, b, bIndex) {
  const aPriority = Number.isFinite(a.priority) ? a.priority : 0;
  const bPriority = Number.isFinite(b.priority) ? b.priority : 0;
  return aPriority === bPriority ? aIndex < bIndex : aPriority > bPriority;
}

/** 两条规则的条件是否完全相同。 */
function filtersEqual(a, b) {
  return JSON.stringify(a.filters || []) === JSON.stringify(b.filters || []);
}
