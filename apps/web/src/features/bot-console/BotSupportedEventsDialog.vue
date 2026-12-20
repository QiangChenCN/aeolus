<template>
  <el-dialog
    :model-value="modelValue"
    title="支持的事件"
    width="720px"
    @update:model-value="(v) => emit('update:modelValue', v)"
  >
    <div class="bl-ev">
      <p class="bl-ev-desc">共 {{ options.length }} 类</p>

      <div v-if="!groups.length" class="bl-ev-empty">当前适配器没有声明支持的事件。</div>

      <div v-for="g in groups" :key="g.namespace" class="bl-ev-group">
        <div class="bl-ev-group-title">{{ g.label }}</div>
        <div class="bl-ev-list">
          <div v-for="e in g.items" :key="e" class="bl-ev-item">
            <div class="bl-ev-item-main">
              <div class="bl-ev-item-title">
                {{ patternLabel(e) }}
                <el-tag v-if="e.endsWith('.*')" size="small" effect="plain" class="bl-ev-group-tag">事件组</el-tag>
              </div>
              <div class="bl-ev-item-desc">{{ patternDescription(e) }}</div>
              <code class="bl-ev-raw">{{ e }}</code>
            </div>
          </div>
        </div>
      </div>
    </div>

    <template #footer>
      <el-button @click="emit('update:modelValue', false)">关闭</el-button>
    </template>
  </el-dialog>
</template>

<script setup>
import { computed } from 'vue';
import { eventNamespaces, groupEventPatterns } from './route-rules.js';

/**
 * 「支持的事件」弹窗（对齐 LangBot EventBindingsEditor.AdapterCapabilitySummary）。
 *
 * 与参考一致，展示的是 groupEventPatterns 之后的可选模式：
 * 全部事件（`*`）+ 命名空间通配（`ns.*`）+ 具体事件，
 * 通配项带「事件组」Badge，描述取 eventDescription（对齐 bots.eventDescriptions.*）。
 */
const props = defineProps({
  modelValue: { type: Boolean, default: false },
  /** 当前适配器支持的事件 key 列表。 */
  events: { type: Array, default: () => [] },
  /** 事件目录：{ key, label, description, namespace }。 */
  catalog: { type: Array, default: () => [] },
  /** 事件命名空间：{ key, label, description }。 */
  namespaces: { type: Array, default: () => [] },
});
const emit = defineEmits(['update:modelValue']);

const byKey = computed(() => new Map(props.catalog.map((e) => [e.key, e])));
const nsMap = computed(() => new Map(props.namespaces.map((n) => [n.key, n])));

/** 可选模式：* + ns.* + 具体事件（对齐 LangBot 的 eventOptions）。 */
const options = computed(() => {
  const concrete = props.events?.length ? props.events : ['message.received'];
  const list = ['*', ...eventNamespaces(concrete), ...concrete];
  return list.filter((e, i, a) => a.indexOf(e) === i);
});

const groups = computed(() => groupEventPatterns(options.value).map((g) => ({
  namespace: g.namespace,
  label: g.namespace === '*' ? '全部事件'
    : g.namespace === 'custom' ? '自定义'
      : (nsMap.value.get(g.namespace)?.label || g.namespace),
  items: g.patterns,
})));

function patternLabel(key) {
  if (key === '*') return '全部事件';
  if (key.endsWith('.*')) return key;
  return byKey.value.get(key)?.label || key;
}

/** 事件说明（对齐 LangBot bots.eventDescriptions.*）。 */
function patternDescription(key) {
  const fromCatalog = byKey.value.get(key)?.description;
  if (fromCatalog) return fromCatalog;
  if (key === '*') return '匹配此适配器收到的全部事件。';
  if (key.endsWith('.*')) {
    const ns = key.slice(0, -2);
    const fixed = {
      bot: '匹配机器人入群、退群、禁言和解除禁言等状态事件。',
      feedback: '匹配平台或用户反馈事件。',
      friend: '匹配好友请求、好友添加成功等好友关系事件。',
      group: '匹配群成员变动、群信息更新等群组事件。',
      message: '匹配消息接收、编辑、删除和表态事件。',
      platform: '匹配适配器提供的平台专属事件。',
    };
    return fixed[ns] || `匹配所有${nsMap.value.get(ns)?.label || ns}事件。`;
  }
  return '自定义或暂未提供说明的事件。';
}
</script>

<style scoped>
.bl-ev-desc { margin: 0 0 10px; color: var(--el-text-color-secondary); font-size: var(--el-font-size-small); }
.bl-ev-empty { padding: 18px 0; color: var(--el-text-color-placeholder); text-align: center; }
.bl-ev-group { margin-bottom: 14px; }
.bl-ev-group-title { font-size: var(--el-font-size-small); font-weight: 600; color: var(--el-text-color-primary); }
.bl-ev-list { display: flex; flex-wrap: wrap; gap: 8px; margin-top: 8px; }
.bl-ev-item {
  flex: 1 1 300px; min-width: 260px; padding: 8px 10px;
  border: 1px solid var(--el-border-color-lighter); border-radius: var(--r-md); background: var(--el-fill-color-blank);
}
.bl-ev-item-title { font-size: var(--el-font-size-small); color: var(--el-text-color-primary); }
.bl-ev-group-tag { margin-left: 6px; }
.bl-ev-raw { display: block; margin-top: 3px; font-family: var(--el-font-family-monospace, monospace); font-size: var(--el-font-size-extra-small); color: var(--el-text-color-placeholder); }
.bl-ev-item-desc { margin-top: 3px; font-size: var(--el-font-size-extra-small); color: var(--el-text-color-secondary); line-height: 1.5; }
</style>
