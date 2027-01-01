<template>
  <!-- 页面级统一 small：考核设置下所有 tab 页面（含 router-view 子组件）的 Element Plus 组件默认尺寸为 small -->
  <el-config-provider size="small">
    <div class="assess">
      <div class="assess-bar">
        <el-tabs
          v-model="activePath" class="assess-tabs"
          @tab-change="(p) => $router.push(String(p))"
        >
          <el-tab-pane label="服务质量设置" name="/assess/service" />
          <el-tab-pane label="标准达成设置" name="/assess/standard" />
          <el-tab-pane label="时段设置" name="/assess/period" />
          <el-tab-pane label="天气设置" name="/assess/weather" />
          <el-tab-pane label="展示站点设置" name="/assess/display-sites" />
        </el-tabs>
      </div>
      <router-view v-slot="{ Component }">
        <component :is="Component" />
      </router-view>
    </div>
  </el-config-provider>
</template>

<script setup>
import { computed } from 'vue';
import { useRoute, useRouter } from 'vue-router';

const route = useRoute();
const router = useRouter();
const activePath = computed({
  get() {
    const p = route.path;
    if (p.startsWith('/assess/service')) return '/assess/service';
    if (p.startsWith('/assess/standard')) return '/assess/standard';
    if (p.startsWith('/assess/period')) return '/assess/period';
    if (p.startsWith('/assess/weather')) return '/assess/weather';
    if (p.startsWith('/assess/display-sites')) return '/assess/display-sites';
    return '/assess/service';
  },
  set(v) { /* 选中由 @tab-change 路由跳转驱动，v-model 仅承接回显 */ },
});
</script>

<style scoped>
.assess { display: flex; flex-direction: column; height: 100%; min-height: 0; }
.assess-bar { padding: var(--sp-12) var(--sp-20) 0; background: var(--el-bg-color); flex: 0 0 auto; }
/* 子页面根元素占满 tabs 以下空间，保证各页主从分区与内部滚动可用 */
.assess > :not(.assess-bar) { flex: 1 1 auto; min-height: 0; }
/* 内容区由 router-view 渲染，仅隐藏 tabs 自带内容区；标签栏走 Element Plus 默认样式 */
.assess-tabs :deep(.el-tabs__content) { display: none; }
</style>
