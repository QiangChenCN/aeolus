<template>
  <!-- 历史入口：共享看板的 history 模式（默认昨天，只读区间筛选，保留全部指标列）。 -->
  <ServiceQualityBoard initial-mode="history" />
</template>

<script setup>
import ServiceQualityBoard from './ServiceQualityBoard.vue';
</script>
