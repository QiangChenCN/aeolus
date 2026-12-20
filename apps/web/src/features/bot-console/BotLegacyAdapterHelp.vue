<template>
  <BotHelpPopover label="旧版适配器" :width="320" placement="top-start">
    <h4 class="bl-lh-title">旧版适配器</h4>
    <p class="bl-lh-text">{{ LEGACY_ADAPTERS_HINT }}</p>
  </BotHelpPopover>
</template>

<script setup>
import BotHelpPopover from './BotHelpPopover.vue';

/**
 * 旧版适配器说明（对齐 LangBot 的 LegacyAdapterHelp）。
 *
 * 放在「平台/适配器选择」旁，点问号才展开——原文很长，常显会挤占表单。
 * 文案逐字取自 LangBot zh-Hans.ts 的 bots.legacyAdaptersHint。
 */
const LEGACY_ADAPTERS_HINT = '旧版主要用于消息收发，保留用于兼容已有机器人配置。\n'
  + '新版是同一平台的事件驱动接入，除消息外，还可处理该平台支持的好友请求、群成员变化等事件，并通过事件路由交给处理器。\n'
  + '新建机器人优先选择新版。已有机器人可继续使用旧版；切换时请按新版接入要求重新检查连接参数和事件路由，并非直接升级平台账号。';
</script>

<style scoped>
.bl-lh-title { margin: 0 0 6px; font-size: 13px; font-weight: 500; color: var(--el-text-color-primary); }
.bl-lh-text { margin: 0; font-size: 13px; line-height: 1.7; color: var(--el-text-color-secondary); white-space: pre-line; }
</style>
