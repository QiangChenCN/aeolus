<template>
  <BotHelpPopover label="什么是事件路由？" :width="460" placement="right-start">
    <div class="bl-rh">
      <h3 class="bl-rh-title">什么是事件路由？</h3>
      <p class="bl-rh-intro">机器人不只会收到消息，也会收到好友请求、加入群聊等事件。</p>
      <div class="bl-rh-map">
        <div class="bl-rh-map-head">
          <span>机器人收到事件</span>
          <span class="bl-rh-map-head-right">交给不同 Agent</span>
        </div>
        <div v-for="row in rows" :key="row.kind" class="bl-rh-row" :class="row.kind">
          <span class="bl-rh-node">{{ row.event }}</span>
          <span class="bl-rh-arrow" aria-hidden="true">→</span>
          <span class="bl-rh-node bl-rh-target">{{ row.action }}</span>
        </div>
        <div class="bl-rh-rules">按您设置的规则分配 · 示例</div>
      </div>
      <p class="bl-rh-text">Agent 按您的指令调用工具，完成回复、审核等操作。</p>
    </div>
  </BotHelpPopover>
</template>

<script setup>
import BotHelpPopover from './BotHelpPopover.vue';

/**
 * 事件路由说明气泡（对齐 LangBot 的 EventRoutingHelp）。
 *
 * 放在「事件路由」标题旁，用一个问号图标点开，说明：
 * 机器人会收到哪些事件、事件按规则交给谁处理、Agent 再做什么。
 *
 * 文案逐字取自 LangBot zh-Hans.ts 的 bots.routingHelp.*。
 * 概念映射：LangBot 的 Agent 在本项目对应「处理器」（EventBinding.target_type
 * 指向的 processor），路由规则决定哪条消息交给哪个处理器。
 */
const rows = [
  { kind: 'message', event: '收到消息', action: '问答 Agent → 回复' },
  { kind: 'friend', event: '好友请求', action: '审核 Agent → 处理申请' },
  { kind: 'group', event: '加入群聊', action: '欢迎 Agent → 打招呼' },
];
</script>

<style scoped>
.bl-rh-title { margin: 0 0 6px; font-size: 13px; font-weight: 600; color: var(--el-text-color-primary); }
.bl-rh-intro { margin: 0; font-size: 13px; line-height: 1.7; color: var(--el-text-color-regular); }
.bl-rh-map {
  margin: 12px 0; padding: 12px; border: 1px solid var(--el-border-color-lighter);
  border-radius: 8px; background: var(--el-fill-color-lighter);
}
.bl-rh-map-head {
  display: grid; grid-template-columns: 1fr 1fr; font-size: 11px;
  color: var(--el-text-color-placeholder); margin-bottom: 8px;
}
.bl-rh-map-head-right { text-align: right; }
.bl-rh-row {
  display: grid; grid-template-columns: minmax(0, 1fr) 32px minmax(0, 1fr);
  align-items: center; gap: 8px; margin-bottom: 8px;
}
.bl-rh-node {
  border: 1px solid var(--el-border-color); border-radius: 6px; padding: 6px 8px;
  text-align: center; font-size: 12px; color: var(--el-text-color-regular);
}
.bl-rh-target { font-weight: 500; }
.bl-rh-arrow { text-align: center; color: var(--el-text-color-placeholder); }
.bl-rh-row.message .bl-rh-node { border-color: #bae0ff; background: #f0f9ff; color: #0c4a6e; }
.bl-rh-row.friend .bl-rh-node { border-color: #fde68a; background: #fffbeb; color: #78350f; }
.bl-rh-row.group .bl-rh-node { border-color: #a7f3d0; background: #ecfdf5; color: #064e3b; }
.bl-rh-rules { font-size: 11px; color: var(--el-text-color-placeholder); }
.bl-rh-text { margin: 0; font-size: 13px; line-height: 1.7; color: var(--el-text-color-regular); }
</style>
