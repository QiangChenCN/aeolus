<template>
  <!-- 实时入口：共享看板的 today 模式；按既有决定隐藏电联率/IM 回复率/商家拜访率三列。 -->
  <ServiceQualityBoard initial-mode="today" :show-extended-metrics="false" />
</template>

<script setup>
import ServiceQualityBoard from './ServiceQualityBoard.vue';
</script>
