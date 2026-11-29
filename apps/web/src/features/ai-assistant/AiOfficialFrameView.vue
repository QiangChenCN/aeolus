<template>
  <div class="frame-page">
    <iframe
      ref="frameEl"
      class="frame"
      :src="src"
      title="DeepSeek Harness 官方 WebUI"
      allow="clipboard-read; clipboard-write"
    ></iframe>
  </div>
</template>

<script setup>
import { ref } from 'vue';

const frameEl = ref(null);
// 开发环境：Vite 的 proxy 不转发 WS upgrade（页面能开但 WebSocket 一直重连），
// 让 iframe 直连 NestJS 8787。cookie 是 host-only，5173/8787 共享，会话照常。
// 生产环境：前端静态资源由 Nest 同域托管，用相对路径即可。
const src = import.meta.env.DEV
  ? `${window.location.protocol}//${window.location.hostname}:8787/ai-official/`
  : '/ai-official/';
</script>

<style scoped>
/* 官方 WebUI 以 iframe 嵌入 Aeolus 主内容区，保留顶栏/侧栏，功能与原生完全一致。 */
.frame-page { height: 100%; width: 100%; background: #fff; }
.frame { display: block; width: 100%; height: 100%; border: 0; background: #fff; }
</style>
