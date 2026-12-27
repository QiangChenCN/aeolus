<template>
  <!-- 实时监控 → 服务质量：重设计后的实时巡检看板；按既有决定隐藏电联率/IM 回复率/商家拜访率三列。 -->
  <ServiceQualityRealtimeBoard :show-extended-metrics="false" />
</template>

<script setup>
import ServiceQualityRealtimeBoard from './ServiceQualityRealtimeBoard.vue';
</script>
