<template>
  <span class="mcr">
    <template v-if="chain">
      <template v-for="(c, i) in visible" :key="i">
        <span v-if="c.type === 'Plain'">{{ c.text }}</span>

        <el-tag v-else-if="c.type === 'At'" size="small" type="info" effect="light" class="mcr-chip">
          @{{ c.display || c.target }}
        </el-tag>

        <el-tag v-else-if="c.type === 'AtAll'" size="small" type="info" effect="light" class="mcr-chip">
          @All
        </el-tag>

        <a
          v-else-if="c.type === 'Image'"
          v-show="imageUrl(c)"
          class="mcr-image"
          :href="imageUrl(c)"
          target="_blank"
          rel="noopener"
        >
          <img :src="imageUrl(c)" :alt="c.key || '图片'" referrerpolicy="no-referrer" />
        </a>

        <el-tag v-else-if="c.type === 'File'" size="small" type="info" effect="plain" class="mcr-chip">
          📎 {{ c.name || 'File' }}
        </el-tag>

        <el-tag v-else-if="c.type === 'Voice'" size="small" type="info" effect="plain" class="mcr-chip">
          🔊 Voice{{ c.length ? ` ${c.length}s` : '' }}
        </el-tag>

        <el-tag v-else-if="c.type === 'Quote'" size="small" type="info" effect="plain" class="mcr-chip">
          {{ quoteText(c) }}
        </el-tag>

        <el-tag v-else size="small" type="info" effect="plain" class="mcr-chip">
          {{ c.text || `[${c.type}]` }}
        </el-tag>
      </template>
    </template>

    <span v-else-if="isEmpty" class="mcr-empty">[Empty message]</span>
    <span v-else>{{ content }}</span>
  </span>
</template>

<script setup>
import { computed } from 'vue';
import { mediaImageUrl } from './bot-media.js';
import {
  isEmptyMessage, parseMessageChain, quoteText, visibleComponents,
} from './message-content.js';

/**
 * 消息内容渲染器（对齐 LangBot 的 MessageContentRenderer）。
 *
 * 消息本体是组件链（Plain / At / AtAll / Image / File / Voice / Quote / Source），
 * 不是一段纯文本。组件链以 JSON 字符串存在消息内容里，
 * 这里先尝试解析，解析不出来就按纯文本渲染——与 LangBot 同一套判定。
 */
const props = defineProps({
  /** 消息内容（组件链 JSON 或纯文本）。 */
  content: { type: String, default: '' },
});

const chain = computed(() => parseMessageChain(props.content));
const visible = computed(() => visibleComponents(chain.value));
const isEmpty = computed(() => isEmptyMessage(props.content));

/** 图片地址：优先用落库后的对象键，其次平台原始直链。 */
function imageUrl(component) {
  if (component?.key) return mediaImageUrl(component.key);
  return component?.url || '';
}
</script>

<style scoped>
.mcr { word-break: break-word; }
.mcr-chip { margin: 0 2px; vertical-align: middle; }
.mcr-image { display: inline-block; margin: 2px; line-height: 0; vertical-align: middle; border-radius: 4px; overflow: hidden; border: 1px solid var(--el-border-color-lighter); }
.mcr-image img { display: block; width: 64px; height: 64px; object-fit: cover; }
.mcr-empty { color: var(--el-text-color-placeholder); font-style: italic; }
</style>
