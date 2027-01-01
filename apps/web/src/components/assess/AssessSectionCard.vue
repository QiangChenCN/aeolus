<template>
  <el-card class="as-card" :class="{ 'as-card--fill': fill }" shadow="never">
    <template #header>
      <div class="as-card__head">
        <span class="as-card__title">{{ title }}</span>
        <span v-if="notice" class="as-card__notice">{{ notice }}</span>
        <slot name="notice" />
        <div class="as-card__tools">
          <slot name="actions" />
        </div>
      </div>
    </template>
    <slot />
  </el-card>
</template>

<script setup>
defineProps({
  title: { type: String, required: true },
  notice: { type: String, default: '' },
  fill: { type: Boolean, default: false },
});
</script>
