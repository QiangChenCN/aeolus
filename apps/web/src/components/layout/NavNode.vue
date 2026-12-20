<template>
  <template v-if="node.type === 'leaf' && node.external">
    <a :href="node.external" class="nv" :style="indent" @click.stop>
      <el-icon class="ic"><component :is="node.icon" /></el-icon>
      <span class="nm">{{ node.name }}</span>
    </a>
  </template>
  <template v-else-if="node.type === 'leaf'">
    <RouterLink :to="navTo(node)" class="nv" :class="{ on: navIsActive(node, route) }" :style="indent" @click.stop>
      <el-icon class="ic"><component :is="node.icon" /></el-icon>
      <span class="nm">{{ node.name }}</span>
      <span v-if="node.count != null" class="ct">{{ node.count }}</span>
      <span v-if="navBusy(node)" class="nv-dot nv-dot--busy"></span>
    </RouterLink>
  </template>

  <!-- 可跳转的一级页面：整行进入页面，同时展开二级菜单；箭头只负责展开/收起 -->
  <template v-else-if="node.kind">
    <div class="nv nv-parent" :class="{ open: isOpen, 'parent-on': navParentOn(node, route) }" :style="indent">
      <RouterLink :to="navTo(node)" class="nv-main" :class="{ on: navIsActive(node, route) }" @click.stop="openSelf">
        <el-icon class="ic"><component :is="node.icon" /></el-icon>
        <span class="nm">{{ node.name }}</span>
        <span v-if="node.count != null" class="ct">{{ node.count }}</span>
      </RouterLink>
      <button v-if="node.children && node.children.length" class="nv-arrow-btn" :title="isOpen ? '收起子菜单' : '展开子菜单'" @click.stop="toggle">
        <el-icon class="nv-arw"><ArrowRight /></el-icon>
      </button>
    </div>
    <div class="nv-subs-wrap" :class="{ open: isOpen }">
      <div class="nv-subs">
        <NavNode
          v-for="c in node.children"
          :key="childKey(c)"
          :node="c"
          :depth="depth + 1"
          :siblings="childKeys"
        />
      </div>
    </div>
  </template>

  <template v-else>
    <div class="nv nv-parent" :class="{ open: isOpen, 'parent-on': navParentOn(node, route) }" :style="indent" @click="toggle">
      <el-icon class="ic"><component :is="node.icon" /></el-icon>
      <span class="nm">{{ node.name }}</span>
      <span v-if="node.count != null" class="ct">{{ node.count }}</span>
      <el-icon class="nv-arw"><ArrowRight /></el-icon>
    </div>
    <div class="nv-subs-wrap" :class="{ open: isOpen }">
      <div class="nv-subs">
        <NavNode
          v-for="c in node.children"
          :key="childKey(c)"
          :node="c"
          :depth="depth + 1"
          :siblings="childKeys"
        />
      </div>
    </div>
  </template>
</template>

<script setup>
import { computed } from 'vue';
import { useRoute } from 'vue-router';
import { useAppStore } from '@shared/stores/app.js';
import NavNode from './NavNode.vue';
import { navTo, navIsActive, navBusy, navParentOn } from '@shared/utils/nav.js';

const props = defineProps({
  node: { type: Object, required: true },
  depth: { type: Number, default: 0 },
  siblings: { type: Array, default: () => [] },
});

const app = useAppStore();
// setup 阶段取一次 route：模板里若直接调 useRoute() 会因无 active instance 拿到 undefined。
const route = useRoute();
const isOpen = computed(() => app.navOpen[props.node.key] === true);
// 顶层不缩进；每深一层右移 16px（第 1 层 32px，与旧 .nv-sub 对齐）
const indent = computed(() =>
  props.depth === 0 ? null : { paddingLeft: 32 + (props.depth - 1) * 16 + 'px' },
);
const childKeys = computed(() => (props.node.children || []).map((c) => c.key));
function childKey(c) {
  return c.key || c.kind + (c.id || '');
}

// 手风琴：展开本节点时，收起同级其它父节点（互斥）；只做展开/收起，不跳转
function toggle() {
  const willOpen = !isOpen.value;
  collapseSiblings();
  app.setNavOpen(props.node.key, willOpen);
}

// 一级页面入口：进入该页面并同时展开它的二级菜单（箭头仍是唯一的收起入口）。
// 与 toggle 一样遵循手风琴互斥：展开本节点时收起同级其它父节点。
function openSelf() {
  collapseSiblings();
  app.setNavOpen(props.node.key, true);
}

function collapseSiblings() {
  props.siblings.forEach((k) => {
    if (k !== props.node.key) app.setNavOpen(k, false);
  });
}
</script>

<style scoped>
.nv {
  display: flex; align-items: center; gap: var(--sp-10);
  padding: var(--sp-10) var(--sp-12);
  border-radius: var(--el-border-radius-base);
  color: var(--el-text-color-regular); cursor: pointer;
  text-decoration: none; font-size: var(--el-font-size-base);
  position: relative;
  transition: background 0.18s ease, color 0.18s ease, transform 0.18s ease;
}
/* 悬停/选中时滑入的左侧品牌色竖条 */
.nv::before {
  content: '';
  position: absolute; left: 3px; top: 50%;
  width: 3px; height: 18px;
  background: var(--el-color-primary); border-radius: var(--r-pill);
  transform: translateY(-50%) scaleY(0); opacity: 0;
  transition: transform 0.18s ease, opacity 0.18s ease;
}
.nv:hover {
  background: color-mix(in srgb, var(--el-color-primary) 8%, transparent);
  color: var(--el-text-color-primary);
  transform: translateX(2px);
  box-shadow: 0 1px 6px rgba(0, 0, 0, 0.08);
}
.nv:hover::before, .nv.on::before {
  transform: translateY(-50%) scaleY(1); opacity: 1;
}
.nv.on { background: var(--el-color-primary-light-9); color: var(--el-color-primary); font-weight: var(--fw-semibibold); }
.nv .ic { font-size: 17px; }
.nv .nm { flex: 1; }
.nv .ct {
  font-size: 11px; color: var(--el-text-color-secondary); background: var(--el-fill-color-light);
  padding: 1px var(--sp-8); border-radius: var(--r-pill); min-width: 20px; text-align: center;
}
.nv-parent .nv-arw { transition: transform 0.18s ease; color: var(--el-text-color-secondary); }
.nv-parent.open .nv-arw { transform: rotate(90deg); }
/* 可跳转的一级页面：链接占据整行主体，箭头按钮独立承担展开/收起 */
.nv-main { display: flex; align-items: center; gap: var(--sp-10); flex: 1; min-width: 0; color: inherit; text-decoration: none; }
.nv-main.on { color: var(--el-color-primary); font-weight: var(--fw-semibold); }
.nv-arrow-btn { display: inline-flex; align-items: center; padding: 2px; border: none; background: transparent; color: var(--el-text-color-secondary); cursor: pointer; }
.nv-arrow-btn:hover { color: var(--el-color-primary); }
/* 仅「含当前选中子项」的父菜单加粗 */
.nv-parent.parent-on { color: var(--el-color-primary); font-weight: var(--fw-semibold); }
/* 手风琴折叠动画：grid-template-rows 0fr→1fr，无需知道子项数量 */
.nv-subs-wrap { display: grid; grid-template-rows: 0fr; transition: grid-template-rows 0.22s ease; }
.nv-subs-wrap.open { grid-template-rows: 1fr; }
.nv-subs { overflow: hidden; min-height: 0; display: flex; flex-direction: column; gap: 2px; margin: 0; }
.nv-subs-wrap.open .nv-subs { margin: 2px 0 var(--sp-4); }
.nv-dot--busy {
  position: absolute; right: var(--sp-10); top: 50%; transform: translateY(-50%);
  width: 7px; height: 7px; border-radius: 50%; background: var(--el-color-primary);
  box-shadow: 0 0 0 3px var(--el-color-primary-light-9);
}
</style>
