<template>
  <div class="bpc-panel">
    <div class="bpc-section">
      <div class="bpc-section-title">会话作用域</div>
      <div class="bpc-section-desc">
        决定群聊里的上下文怎么分。改这个会立刻改变会话 ID（历史会话不会自动合并）。
      </div>

      <el-radio-group :model-value="groupContext" class="bpc-radio" @change="onGroupContext">
        <el-radio v-for="opt in GROUP_CONTEXT_OPTIONS" :key="opt.value" :value="opt.value">
          {{ opt.label }}
        </el-radio>
      </el-radio-group>

      <div class="bpc-hint">{{ currentHint }}</div>

      <div class="bpc-preview">
        <div class="bpc-preview-label">会话 ID 格式</div>
        <code class="bpc-preview-code">{{ previewTemplate }}</code>
      </div>
    </div>

    <div class="bpc-section">
      <div class="bpc-section-title">处理阶段</div>
      <div class="bpc-section-desc">
        关闭某个阶段后，消息会跳过该环节。改动对之后进来的消息立即生效。
      </div>

      <div class="bpc-stages">
        <div v-for="def in PIPELINE_STAGE_DEFS" :key="def.id" class="bpc-stage">
          <el-switch
            :model-value="stageFlags[def.id] !== false"
            :active-text="def.label"
            @change="(v) => onStageToggle(def.id, v)"
          />
          <div class="bpc-stage-desc">{{ def.desc }}</div>
        </div>
      </div>
    </div>

    <div class="bpc-section">
      <div class="bpc-section-title">处理器编排</div>
      <div class="bpc-section-desc">
        决定这台机器人的消息交给哪些处理器处理、以及被调用时的先后顺序。
        关掉的处理器即使被路由规则命中也不会处理消息；
        多个处理器同时命中时，编排里靠前的先被调用。
      </div>

      <div v-if="!registry.length" class="bpc-empty">
        {{ registryLoaded ? '本部署还没有注册任何处理器。' : '正在读取处理器…' }}
      </div>

      <div v-else class="bpc-processors">
        <div v-for="(p, i) in processors" :key="p.id" class="bpc-processor">
          <el-switch
            :model-value="p.enabled"
            :active-text="p.name"
            @change="(v) => onProcessorToggle(p.id, v)"
          />
          <div class="bpc-processor-main">
            <div class="bpc-processor-id">{{ p.id }}</div>
            <div v-if="p.description" class="bpc-processor-desc">{{ p.description }}</div>
          </div>
          <div class="bpc-processor-actions">
            <el-button size="small" :disabled="i === 0" @click="moveProcessor(i, -1)">上移</el-button>
            <el-button
              size="small"
              :disabled="i === processors.length - 1"
              @click="moveProcessor(i, 1)"
            >下移</el-button>
          </div>
        </div>
      </div>
    </div>
  </div>
</template>

<script setup>
import { computed, onMounted, ref, watch } from 'vue';
import {
  GROUP_CONTEXT_OPTIONS, PIPELINE_STAGE_DEFS, groupContextOf, normalizePipelineConfig,
  sessionIdTemplate, stageFlagsOf,
} from './bot-pipeline-config.js';
import { fetchBotPlugins } from './bot-api.js';
import { normalizePlugins } from './bot-plugin-market.js';

/**
 * 处理器配置面板（对齐 LangBot 的流水线配置编辑器 ChatConfigEditor）。
 *
 * 落地三项：会话作用域（ai.runner.group-context）、编排阶段开关（stages）、
 * 处理器编排表（processors：谁参与、什么顺序）。
 */
const props = defineProps({
  /** 流水线配置对象（LangBot 形态：ai.runner['group-context'] + stages + processors）。 */
  modelValue: { type: Object, default: () => ({}) },
  /** 当前机器人 id：编排表要列出本部署真实注册的处理器。 */
  botId: { type: String, default: '' },
});

const emit = defineEmits(['update:modelValue']);

const config = computed(() => normalizePipelineConfig(props.modelValue));
const groupContext = computed(() => groupContextOf(config.value));
const currentHint = computed(
  () => GROUP_CONTEXT_OPTIONS.find((o) => o.value === groupContext.value)?.hint || '',
);
// 只展示 ID 的形态，不塞具体群号/成员号——这里没有真实会话可查。
const previewTemplate = computed(() => sessionIdTemplate(groupContext.value));
const stageFlags = computed(() => stageFlagsOf(config.value));

/** 本部署真实注册的处理器（来自插件市场目录接口）。 */
const registry = ref([]);
const registryLoaded = ref(false);

/**
 * 编排表视图：编排表里排过序的在前，其余已注册处理器按目录顺序接在后面。
 * 没在编排表里的处理器默认参与（enabled = true），与后端口径一致。
 */
const processors = computed(() => {
  const configured = new Map((config.value.processors || []).map((p) => [p.id, p]));
  const out = [];
  for (const p of config.value.processors || []) {
    const meta = registry.value.find((r) => r.id === p.id);
    out.push({
      id: p.id,
      name: meta?.name || p.id,
      description: meta?.description || '',
      enabled: p.enabled !== false,
    });
  }
  for (const r of registry.value) {
    if (configured.has(r.id)) continue;
    out.push({ id: r.id, name: r.name, description: r.description, enabled: true });
  }
  return out;
});

async function loadRegistry() {
  if (!props.botId) {
    registry.value = [];
    registryLoaded.value = true;
    return;
  }
  try {
    const r = await fetchBotPlugins(props.botId);
    registry.value = normalizePlugins(r?.plugins);
  } catch {
    registry.value = [];
  } finally {
    registryLoaded.value = true;
  }
}

function onGroupContext(value) {
  const next = normalizePipelineConfig(config.value);
  next.ai.runner['group-context'] = value === 'group' ? 'group' : 'member';
  emit('update:modelValue', next);
}

function onStageToggle(id, enabled) {
  const next = normalizePipelineConfig(config.value);
  const hit = next.stages.find((s) => s.id === id);
  if (hit) hit.enabled = enabled !== false;
  emit('update:modelValue', next);
}

/** 写编排表：把当前视图的启停与顺序整体落进去（表里列全，避免顺序歧义）。 */
function writeProcessors(list) {
  const next = normalizePipelineConfig(config.value);
  next.processors = list.map((p, i) => ({ id: p.id, enabled: p.enabled !== false, order: i }));
  emit('update:modelValue', next);
}

function onProcessorToggle(id, enabled) {
  writeProcessors(
    processors.value.map((p) => (p.id === id ? { ...p, enabled: enabled !== false } : p)),
  );
}

function moveProcessor(index, delta) {
  const list = [...processors.value];
  const target = index + delta;
  if (target < 0 || target >= list.length) return;
  const [item] = list.splice(index, 1);
  list.splice(target, 0, item);
  writeProcessors(list);
}

onMounted(loadRegistry);
watch(() => props.botId, loadRegistry);
</script>

<style scoped>
.bpc-panel { display: flex; flex-direction: column; gap: 16px; }
.bpc-section { border: 1px solid var(--el-border-color-lighter); border-radius: 8px; padding: 14px 16px; }
.bpc-section-title { font-size: 13px; font-weight: 600; color: var(--el-text-color-primary); }
.bpc-section-desc { margin-top: 4px; font-size: 12px; color: var(--el-text-color-secondary); }
.bpc-radio { margin-top: 10px; display: flex; flex-direction: column; gap: 6px; }
.bpc-hint { margin-top: 8px; font-size: 12px; color: var(--el-text-color-secondary); }
.bpc-preview { margin-top: 12px; }
.bpc-preview-label { font-size: 11px; color: var(--el-text-color-placeholder); }
.bpc-preview-code { display: inline-block; margin-top: 4px; padding: 3px 8px; border-radius: 4px; background: var(--el-fill-color-light); font-family: var(--el-font-family-monospace, monospace); font-size: 11px; color: var(--el-text-color-regular); word-break: break-all; }
.bpc-stages { margin-top: 10px; display: flex; flex-direction: column; gap: 10px; }
.bpc-stage { display: flex; flex-direction: column; gap: 2px; }
.bpc-stage-desc { font-size: 11px; color: var(--el-text-color-placeholder); }
.bpc-empty { margin-top: 10px; font-size: 12px; color: var(--el-text-color-placeholder); }
.bpc-processors { margin-top: 10px; display: flex; flex-direction: column; gap: 10px; }
.bpc-processor { display: flex; align-items: center; gap: 12px; }
.bpc-processor-main { flex: 1; min-width: 0; }
.bpc-processor-id { font-size: 12px; color: var(--el-text-color-regular); font-family: var(--el-font-family-monospace, monospace); word-break: break-all; }
.bpc-processor-desc { font-size: 11px; color: var(--el-text-color-placeholder); }
.bpc-processor-actions { display: flex; gap: 6px; }
</style>
