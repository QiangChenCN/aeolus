<template>
  <div v-if="visible" class="pn-wrap" :class="isLimited ? 'is-limited' : 'is-open'">
    <template v-if="isLimited">
      <div class="pn-limited-title">
        <el-icon><WarningFilled /></el-icon>
        <span>这个平台限制机器人主动发消息（定时任务、提醒）：</span>
      </div>
      <ul class="pn-notes">
        <li v-for="(note, i) in info.notes" :key="i">{{ note }}</li>
      </ul>
      <div class="pn-meta">
        <span>核对于 {{ info.checked }}</span>
        <a v-if="info.source" :href="info.source" target="_blank" rel="noopener noreferrer">
          官方规则 <el-icon><TopRight /></el-icon>
        </a>
      </div>
    </template>
    <template v-else>
      <span>这个平台允许机器人主动发消息。</span>
      <BotHelpPopover label="这个平台的限制" placement="top-start" :width="360">
        <ul class="pn-notes">
          <li v-for="(note, i) in info.notes" :key="i">{{ note }}</li>
        </ul>
        <div class="pn-meta">
          <span>核对于 {{ info.checked }}</span>
          <a v-if="info.source" :href="info.source" target="_blank" rel="noopener noreferrer">
            官方规则 <el-icon><TopRight /></el-icon>
          </a>
        </div>
      </BotHelpPopover>
    </template>
  </div>
</template>

<script setup>
import { computed } from 'vue';
import { WarningFilled, TopRight } from '@element-plus/icons-vue';
import BotHelpPopover from './BotHelpPopover.vue';

/**
 * 主动消息能力提示（对齐 LangBot web/.../proactive/ProactiveNotice.tsx）。
 *
 * 平台是否允许机器人主动发消息（定时任务、会话提醒、工作流发消息）来自
 * LangBot 的 proactive.py 目录，由生成器注入渠道清单的 proactive 字段。
 * level=yes 显示一句「允许」+ 问号气泡（详情），level=limited 显示限制说明列表，
 * unknown / 缺失不显示。文案逐字对齐 LangBot zh-Hans.ts 的 proactive.*；
 * 本项目无 i18n 框架，notes 由后端取简体中文后下发。
 */
const props = defineProps({
  info: { type: Object, default: null },
});

const visible = computed(() => !!props.info && !!props.info.level && props.info.level !== 'unknown');
const isLimited = computed(() => props.info?.level === 'limited');
</script>

<style scoped>
.pn-wrap { font-size: 12px; color: var(--el-text-color-secondary); margin-top: 6px; line-height: 1.5; }
.pn-wrap.is-open { display: flex; align-items: center; gap: 4px; }
.pn-wrap.is-limited {
  border: 1px solid var(--el-color-warning-light-5); background: var(--el-color-warning-light-9);
  border-radius: 6px; padding: 8px 10px; color: var(--el-color-warning-dark-2);
}
.pn-limited-title { display: flex; align-items: center; gap: 4px; font-weight: 600; }
.pn-notes { margin: 4px 0 0; padding-left: 18px; list-style: disc; }
.pn-notes li { margin: 2px 0; }
.pn-meta { display: flex; flex-wrap: wrap; align-items: center; gap: 8px; margin-top: 6px; font-size: 11px; opacity: 0.8; }
.pn-meta a { display: inline-flex; align-items: center; gap: 2px; color: inherit; }
</style>
