<template>
  <div class="bl-routes">
    <div class="bl-route-note">
      设置收到事件后交给哪个处理器。未被插件命令处理的事件按顺序匹配，交给第一条命中的规则。
    </div>

    <!-- 覆盖冲突提示（对齐 LangBot 的「部分路由存在覆盖冲突」） -->
    <el-alert
      v-if="conflicts.length"
      type="warning"
      :closable="false"
      show-icon
      class="bl-route-alert"
    >
      <template #title>部分路由存在覆盖冲突</template>
      <div v-for="c in conflicts.slice(0, 3)" :key="`${c.covers}-${c.shadowed}`" class="bl-route-conflict">
        第 {{ c.shadowed + 1 }} 条路由可能永远不会运行，因为第 {{ c.covers + 1 }} 条路由会先处理相同事件。
      </div>
      <div v-if="conflicts.length > 3" class="bl-route-conflict">另有 {{ conflicts.length - 3 }} 个路由冲突需要处理。</div>
    </el-alert>

    <!-- 兜底路由提示（对齐 LangBot 的 routeFallbackCatchAll / routeFallbackIgnored） -->
    <el-alert
      v-if="fallbackRoute"
      type="info"
      :closable="false"
      show-icon
      class="bl-route-alert"
    >
      <template #title>第 {{ fallbackRoute.index + 1 }} 条路由是兜底路由。</template>
      <div class="bl-route-conflict">
        未命中任何路由的事件会被忽略。只有需要为每个事件指定结果时，才添加全局兜底路由。
      </div>
    </el-alert>

    <div class="bl-route-toolbar">
      <div class="bl-route-tools">
        <!-- 单个摘要按钮：标签 + 数量 Badge（对齐 LangBot AdapterCapabilitySummary） -->
        <el-button size="small" text class="bl-route-events" @click="$emit('open-events')">
          <el-icon><Lightning /></el-icon>支持的事件
          <el-badge :value="events.length" :max="99" class="bl-route-badge" />
        </el-button>
        <el-button size="small" text @click="$emit('check-routes')">
          <el-icon><VideoPlay /></el-icon>检查路由
        </el-button>
        <el-button size="small" text @click="$emit('open-matches')">
          <el-icon><Tickets /></el-icon>匹配记录
        </el-button>
      </div>
    </div>

    <!-- 规则卡片（对齐 LangBot 的 BindingCardContent：拖拽手柄 + 整行可点展开） -->
    <div
      v-for="(rule, idx) in rules"
      :key="rule.id"
      class="bl-rule"
      :class="{
        expanded: expandedId === rule.id,
        disabled: !rule.enabled,
        'drag-over': dragOverId === rule.id,
      }"
      @dragover.prevent="onDragOver($event, rule)"
      @dragleave="onDragLeave(rule)"
      @drop.prevent="onDrop(rule)"
    >
      <div class="bl-rule-head">
        <!-- 拖拽手柄（对齐 LangBot 的 GripVertical）：只有启用的规则能拖 -->
        <span
          v-if="rule.enabled"
          class="bl-rule-grip"
          draggable="true"
          title="拖动排序"
          @dragstart="onDragStart($event, rule)"
          @dragend="onDragEnd"
        >
          <el-icon><Rank /></el-icon>
        </span>
        <span v-else class="bl-rule-grip bl-rule-grip-off" aria-hidden="true" />
        <span class="bl-rule-idx">{{ idx + 1 }}</span>
        <!-- 整行摘要可点展开（LangBot 的 route-summary 按钮） -->
        <button
          type="button"
          class="bl-rule-summary"
          :aria-expanded="expandedId === rule.id"
          @click="toggleExpand(rule)"
        >
          <span class="bl-rule-title">
            {{ rule.description || rule.target_name || '未选择处理器' }}
            <el-tag v-if="isFallback(rule)" size="small" type="info" effect="plain">兜底路由</el-tag>
          </span>
          <span class="bl-rule-desc">{{ summarize(rule) }}</span>
          <span class="bl-rule-meta">
            近 24 小时
            <template v-if="statParts(rule).length">
              <span v-for="p in statParts(rule)" :key="p.key" class="bl-stat-item">
                <i class="bl-stat-dot" :class="p.key" />{{ p.label }} {{ p.count }}
              </span>
            </template>
            <span v-else>没有消息</span>
          </span>
        </button>
        <el-switch
          :model-value="rule.enabled"
          size="small"
          @update:model-value="(v) => patch(rule, { enabled: v })"
        />
        <el-button size="small" text :title="expandedId === rule.id ? '收起' : '展开'" @click="toggleExpand(rule)">
          <el-icon><ArrowDown v-if="expandedId === rule.id" /><ArrowRight v-else /></el-icon>
        </el-button>
        <el-button size="small" text title="删除" @click="$emit('remove', rule)">
          <el-icon><Delete /></el-icon>
        </el-button>
      </div>

      <!-- 展开编辑 -->
      <div v-if="expandedId === rule.id" class="bl-rule-edit">
        <div class="bl-rule-field">
          <label class="bl-rule-label">事件</label>
          <el-select
            :model-value="rule.event_pattern"
            size="small"
            class="bl-rule-select"
            filterable
            @update:model-value="(v) => patch(rule, { event_pattern: v })"
          >
            <el-option-group v-for="g in eventGroups" :key="g.key" :label="g.label">
              <el-option v-for="e in g.items" :key="e" :label="eventLabel(e)" :value="e">
                <span>{{ eventLabel(e) }}</span>
                <span class="bl-rule-raw">{{ e }}</span>
              </el-option>
            </el-option-group>
          </el-select>
        </div>

        <div class="bl-rule-field">
          <label class="bl-rule-label">触发条件</label>
          <BotEventFilterEditor
            :model-value="rule.filters || []"
            :filter-fields="filterFields"
            :operators="operators"
            @update:model-value="(v) => patch(rule, { filters: v })"
          />
        </div>

        <div class="bl-rule-field">
          <label class="bl-rule-label">交给</label>
          <el-select
            :model-value="rule.target_uuid"
            size="small"
            filterable
            allow-create
            default-first-option
            class="bl-rule-select"
            placeholder="选择处理器或流水线"
            @update:model-value="(v) => patchTarget(rule, v)"
          >
            <el-option-group v-for="g in targetGroups" :key="g.label" :label="g.label">
              <el-option v-for="t in g.items" :key="t.id" :label="t.name" :value="t.id" />
            </el-option-group>
          </el-select>
          <span v-if="rule.target_name" class="bl-rule-hint">当前目标：{{ rule.target_name }}</span>
        </div>

        <div class="bl-rule-field">
          <label class="bl-rule-label">备注</label>
          <el-input
            :model-value="rule.description"
            size="small"
            maxlength="60"
            show-word-limit
            placeholder="选填，例如：客服群专用。会显示在路由列表和适用范围里。"
            @update:model-value="(v) => patch(rule, { description: v })"
          />
        </div>
      </div>
    </div>

    <div v-if="!rules.length" class="bl-route-empty">暂无事件路由</div>

    <!-- 添加行为（对齐 LangBot 的「添加行为」菜单：常用场景 + 配置其他事件子菜单） -->
    <el-dropdown trigger="click" @command="onAddCommand">
      <el-button size="small" class="bl-add">
        <el-icon><Plus /></el-icon>添加行为<el-icon class="bl-add-chevron"><ArrowDown /></el-icon>
      </el-button>
      <template #dropdown>
        <el-dropdown-menu>
          <el-dropdown-item disabled>常用场景</el-dropdown-item>
          <el-dropdown-item v-for="t in availableTemplates" :key="t.key" :command="t.key">
            <div class="bl-menu-item">
              <span class="bl-menu-label"><el-icon><component :is="templateIcon(t.key)" /></el-icon>{{ t.label }}</span>
              <span class="bl-menu-desc">{{ t.description }}</span>
            </div>
          </el-dropdown-item>
          <el-dropdown-item v-if="otherEventGroups.length" divided>
            <el-dropdown placement="right-start" trigger="hover">
              <div class="bl-menu-item">
                <span class="bl-menu-label"><el-icon><Operation /></el-icon>配置其他事件</span>
                <span class="bl-menu-desc">添加路由，并从此适配器支持的全部事件中选择。</span>
              </div>
              <template #dropdown>
                <el-dropdown-menu class="bl-submenu">
                  <template v-for="g in otherEventGroups" :key="g.key">
                    <el-dropdown-item disabled>{{ g.label }}</el-dropdown-item>
                    <el-dropdown-item v-for="e in g.items" :key="e" :command="`event:${e}`">
                      <span class="bl-menu-label">{{ eventLabel(e) }}</span>
                      <span class="bl-menu-desc">{{ e }}</span>
                    </el-dropdown-item>
                  </template>
                </el-dropdown-menu>
              </template>
            </el-dropdown>
          </el-dropdown-item>
        </el-dropdown-menu>
      </template>
    </el-dropdown>
  </div>
</template>

<script setup>
import { computed, ref } from 'vue';
import {
  ArrowDown, ArrowRight, Delete, Lightning, Rank, Tickets, VideoPlay,
  Plus, Operation, ChatDotRound, CirclePlus, CircleClose, User, Lock,
} from '@element-plus/icons-vue';
import BotEventFilterEditor from './BotEventFilterEditor.vue';
import { ROUTE_TEMPLATES, buildTemplateRules } from './route-templates.js';
import { eventNamespaces, groupEventPatterns } from './route-rules.js';

/**
 * 事件路由规则面板（对齐 LangBot 的 EventBindingsEditor）。
 *
 * 与 LangBot 的差别只有一处：LangBot 的目标可以是 Agent / 聊天 / 工作流三类，
 * 本项目的处理器模型更窄，这里用「处理器 id + 名称」表达目标。
 */
const props = defineProps({
  /** 规则列表（v-model）。 */
  rules: { type: Array, default: () => [] },
  /** 当前适配器支持的事件 key。 */
  events: { type: Array, default: () => [] },
  /** 事件目录：{ key, label, description }。 */
  eventCatalog: { type: Array, default: () => [] },
  /** 事件命名空间：{ key, label, description }（下拉按命名空间分组）。 */
  namespaces: { type: Array, default: () => [] },
  filterFields: { type: Array, default: () => [] },
  operators: { type: Array, default: () => [] },
  /** 最近匹配统计：{ [ruleId]: { count, last } }。 */
  matchStats: { type: Object, default: () => ({}) },
  /** 覆盖冲突：[{ covers, shadowed }]（下标）。 */
  conflicts: { type: Array, default: () => [] },
  /** 可选处理器：[{ id, name }]。 */
  targets: { type: Array, default: () => [] },
});
const emit = defineEmits(['update:rules', 'remove', 'open-events', 'check-routes', 'open-matches']);

const expandedId = ref('');

const catalogMap = computed(() => new Map(props.eventCatalog.map((e) => [e.key, e])));
const namespaceMap = computed(() => new Map(props.namespaces.map((n) => [n.key, n])));

/**
 * 事件下拉的候选项（对齐 LangBot 的 eventOptions）：
 * 全部事件 + 命名空间通配（同一命名空间有两个以上事件时）+ 具体事件。
 */
const eventOptions = computed(() => {
  const concrete = props.events?.length ? props.events : ['message.received'];
  const list = ['*', ...eventNamespaces(concrete), ...concrete];
  return list.filter((e, i, a) => a.indexOf(e) === i);
});

/** 事件中文名（通配按 LangBot 口径：* 显示「全部事件」，ns.* 显示原始模式）。 */
function eventLabel(key) {
  if (key === '*') return '全部事件';
  if (key.endsWith('.*')) return key;
  return catalogMap.value.get(key)?.label || key;
}

/** 事件下拉按命名空间分组（对齐 LangBot 的 groupEventPatterns）。 */
const eventGroups = computed(() => groupEventPatterns(eventOptions.value).map((g) => ({
  key: g.namespace,
  label: g.namespace === '*' ? '全部事件' : (namespaceMap.value.get(g.namespace)?.label || g.namespace),
  items: g.patterns,
})));

/** 规则摘要：事件 · 条件 → 目标（对齐 LangBot 的折叠卡片摘要）。 */
function summarize(rule) {
  const cond = (rule.filters || []).map((f) => `${filterLabel(f.field)} ${opLabel(f.operator)} ${filterValueLabel(f)}`);
  const target = rule.target_name || rule.target_uuid || '未选择处理器';
  return `${[eventLabel(rule.event_pattern), ...cond].join(' · ')} → ${target}`;
}

function filterLabel(field) {
  return props.filterFields.find((f) => f.key === field)?.label || field;
}
function opLabel(op) {
  return props.operators.find((o) => o.key === op)?.label || op;
}
function filterValueLabel(f) {
  if (f.field === 'is_at_bot') return f.value === true || f.value === 'true' ? '是' : '否';
  if (f.field === 'chat_type') return f.value === 'group' ? '群聊' : '私聊';
  return String(f.value ?? '');
}

/**
 * 近 24 小时统计：AI / 命令 / 插件 / 拦截四类（对齐 LangBot ROUTE_COUNT_KINDS）。
 * counts_24h 来自后端滚动 24h 计数桶（一条消息一类的真实信号）；无数据时显示「没有消息」。
 */
const STAT_KINDS = [
  { key: 'ai', label: 'AI' },
  { key: 'command', label: '命令' },
  { key: 'plugin', label: '插件' },
  { key: 'policy', label: '拦截' },
];
function statParts(rule) {
  const counts = props.matchStats?.[rule.id]?.counts_24h || {};
  return STAT_KINDS.filter((k) => Number(counts[k.key]) > 0)
    .map((k) => ({ ...k, count: counts[k.key] }));
}

/** 常用场景预设项的图标（对齐 LangBot BEHAVIOR_PRESETS 的 icon）。 */
const TEMPLATE_ICONS = {
  reply: ChatDotRound,
  welcome: CirclePlus,
  leave: CircleClose,
  friend: User,
  'group-admin': Lock,
};
function templateIcon(key) {
  return TEMPLATE_ICONS[key] || Operation;
}

/** 兜底路由：事件模式是「*」且没有任何触发条件（对齐 LangBot findCatchAllRouteIndex）。 */
function isFallback(rule) {
  return rule.event_pattern === '*' && !(rule.filters || []).length;
}

/** 生效的那条兜底路由：按 (priority 大, order 小) 取第一条。 */
const fallbackRoute = computed(() => {
  const candidates = props.rules
    .map((rule, index) => ({ rule, index }))
    .filter(({ rule }) => rule.enabled !== false && isFallback(rule));
  candidates.sort((a, b) => {
    const pa = Number.isFinite(a.rule.priority) ? a.rule.priority : 0;
    const pb = Number.isFinite(b.rule.priority) ? b.rule.priority : 0;
    if (pa !== pb) return pb - pa;
    return a.index - b.index;
  });
  return candidates[0] || null;
});

/** 更新规则字段。 */
function patch(rule, changes) {
  emit('update:rules', props.rules.map((r) => (r.id === rule.id ? { ...r, ...changes } : r)));
}

/** 目标项按类型分组：processor（处理器）/ pipeline（流水线），对齐 LangBot 的 agents/pipelines 分组。 */
const targetGroups = computed(() => {
  const processors = props.targets.filter((t) => t.type !== 'pipeline');
  const pipelines = props.targets.filter((t) => t.type === 'pipeline');
  const groups = [];
  if (processors.length) groups.push({ label: '处理器', items: processors });
  if (pipelines.length) groups.push({ label: '流水线', items: pipelines });
  return groups;
});

/** 选目标时同步名称与目标类型（pipeline 目标要写 target_type='pipeline'）。 */
function patchTarget(rule, uuid) {
  const target = props.targets.find((t) => t.id === uuid);
  patch(rule, {
    target_uuid: uuid,
    target_name: target?.name || '',
    target_type: target?.type === 'pipeline' ? 'pipeline' : 'processor',
  });
}

/* ── 拖拽排序（对齐 LangBot 的 dnd-kit 口径） ── */

/** 正在拖动的规则 id。 */
const dragId = ref('');
/** 拖拽经过的规则 id（用于落点提示）。 */
const dragOverId = ref('');

function onDragStart(e, rule) {
  dragId.value = rule.id;
  if (!e.dataTransfer) return;
  e.dataTransfer.effectAllowed = 'move';
  e.dataTransfer.setData('text/plain', rule.id);
  // 拖拽时展示整张卡片（而不是只有手柄）。
  const card = e.currentTarget?.closest?.('.bl-rule');
  if (card && e.dataTransfer.setDragImage) e.dataTransfer.setDragImage(card, 20, 20);
}

function onDragOver(e, rule) {
  if (!dragId.value || dragId.value === rule.id) return;
  dragOverId.value = rule.id;
}

function onDragLeave(rule) {
  if (dragOverId.value === rule.id) dragOverId.value = '';
}

function onDragEnd() {
  dragId.value = '';
  dragOverId.value = '';
}

function onDrop(rule) {
  const from = dragId.value;
  dragId.value = '';
  dragOverId.value = '';
  if (!from || from === rule.id) return;
  reorder(from, rule.id);
}

/**
 * 重排规则：只在启用的规则之间换位，停用的规则留在末尾（LangBot 同口径）。
 */
function reorder(fromId, toId) {
  const list = [...props.rules];
  const enabled = list.filter((r) => r.enabled !== false);
  const disabled = list.filter((r) => r.enabled === false);
  const fromIdx = enabled.findIndex((r) => r.id === fromId);
  const toIdx = enabled.findIndex((r) => r.id === toId);
  if (fromIdx < 0 || toIdx < 0) return;
  const [moved] = enabled.splice(fromIdx, 1);
  const insertAt = enabled.findIndex((r) => r.id === toId);
  enabled.splice(insertAt < 0 ? enabled.length : insertAt, 0, moved);
  emit('update:rules', [...enabled, ...disabled].map((r, i) => ({ ...r, order: i })));
}

function toggleExpand(rule) {
  expandedId.value = expandedId.value === rule.id ? '' : rule.id;
}

/**
 * 常用场景模板（对齐 LangBot 的「添加行为」菜单）由 route-templates.js 提供。
 * 模板可能一次生成多条规则（如「回复收到的消息」= 私聊直答 + 群聊 @ 才回）。
 */

/** 当前适配器支持的常用场景（LangBot：只列出支持的事件）。 */
const availableTemplates = computed(() => ROUTE_TEMPLATES.filter((t) => props.events.includes(t.event)));

/** 其余可配置的事件（LangBot 的「配置其他事件」）：按命名空间分组，含命名空间通配。 */
const otherEventGroups = computed(() => {
  const covered = new Set(ROUTE_TEMPLATES.map((t) => t.event));
  return groupEventPatterns(eventOptions.value.filter((e) => !covered.has(e)))
    .map((g) => ({
      key: g.namespace,
      label: g.namespace === '*' ? '全部事件' : (namespaceMap.value.get(g.namespace)?.label || g.namespace),
      items: g.patterns,
    }));
});

/** 菜单命令：模板 key 或 `event:<事件 key>`（其它事件）。 */
function onAddCommand(command) {
  if (String(command).startsWith('event:')) {
    addEventRule(String(command).slice('event:'.length));
    return;
  }
  addTemplate(command);
}

/** 应用模板：追加规则并重排 order。 */
function addTemplate(key) {
  const created = buildTemplateRules(key, {
    targets: props.targets,
    baseOrder: props.rules.length,
    idPrefix: `route-${Date.now()}`,
  });
  if (!created.length) return;
  emit('update:rules', [...props.rules, ...created]);
}

/** 直接按某个事件加一条规则（无触发条件）。 */
function addEventRule(event) {
  emit('update:rules', [
    ...props.rules,
    {
      id: `route-${Date.now()}`,
      event_pattern: event,
      target_type: 'processor',
      target_uuid: props.targets[0]?.id || '',
      target_name: props.targets[0]?.name || '',
      filters: [],
      priority: 0,
      enabled: true,
      description: eventLabel(event),
      order: props.rules.length,
    },
  ]);
}
</script>

<style scoped>
.bl-route-alert { margin-bottom: 8px; }
.bl-route-conflict { font-size: var(--el-font-size-extra-small); line-height: 1.6; }
.bl-rule { border: 1px solid var(--el-border-color-lighter); border-radius: var(--r-md); padding: 8px 10px; margin-bottom: 8px; }
.bl-rule.disabled { opacity: 0.6; border-style: dashed; }
.bl-rule.expanded { border-color: var(--el-color-primary-light-5); }
.bl-rule.drag-over { border-color: var(--el-color-primary); box-shadow: 0 0 0 2px var(--el-color-primary-light-8); }
.bl-rule-head { display: flex; align-items: center; gap: 6px; }
.bl-rule-grip { color: var(--el-text-color-placeholder); cursor: grab; flex: none; display: inline-flex; }
.bl-rule-grip:active { cursor: grabbing; }
.bl-rule-grip-off { cursor: default; }
.bl-rule-idx { width: 18px; text-align: center; color: var(--el-text-color-secondary); font-size: 12px; flex: none; }
.bl-rule-summary {
  flex: 1;
  min-width: 0;
  display: block;
  text-align: left;
  background: none;
  border: none;
  padding: 0;
  cursor: pointer;
  font: inherit;
  color: inherit;
}
.bl-rule-summary:hover .bl-rule-title { color: var(--el-color-primary); }
.bl-rule-title { font-size: 13px; font-weight: 600; display: flex; align-items: center; gap: 6px; flex-wrap: wrap; }
.bl-rule-desc { margin-top: 4px; font-size: 12px; color: var(--el-text-color-secondary); }
.bl-rule-meta { margin-top: 5px; font-size: 11px; color: var(--el-text-color-placeholder); }
.bl-rule-edit { margin-top: 10px; padding-top: 10px; border-top: 1px dashed var(--el-border-color-lighter); }
.bl-rule-field { display: flex; gap: 8px; margin-bottom: 8px; align-items: flex-start; }
.bl-rule-label { width: 60px; flex: none; font-size: 12px; color: var(--el-text-color-secondary); padding-top: 6px; }
.bl-rule-select { width: 220px; flex: none; }
.bl-rule-hint { font-size: 11px; color: var(--el-text-color-placeholder); align-self: center; }
.bl-rule-raw { margin-left: 6px; font-size: 11px; color: var(--el-text-color-placeholder); }
.bl-route-empty { padding: 14px 0; color: var(--el-text-color-placeholder); text-align: center; font-size: var(--el-font-size-small); }
.bl-menu-item { display: flex; flex-direction: column; gap: 2px; }
.bl-menu-label { font-size: 13px; display: inline-flex; align-items: center; gap: 4px; }
.bl-menu-desc { font-size: 11px; color: var(--el-text-color-secondary); }
.bl-add-chevron { margin-left: 4px; }
.bl-route-badge { margin-left: 5px; vertical-align: middle; }
.bl-submenu { max-height: 60vh; overflow-y: auto; }
.bl-stat-item { margin-left: 8px; display: inline-flex; align-items: center; gap: 3px; }
.bl-stat-dot { display: inline-block; width: 6px; height: 6px; border-radius: 50%; background: var(--el-color-primary); }
.bl-stat-dot.ai { background: #10b981; }
.bl-stat-dot.command { background: #0ea5e9; }
.bl-stat-dot.plugin { background: #8b5cf6; }
.bl-stat-dot.policy { background: #f59e0b; }
</style>
