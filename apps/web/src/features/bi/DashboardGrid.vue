<template>
  <div
    ref="rootRef"
    class="dg"
    :class="{ 'dg-readonly': !editable }"
    :style="{ minHeight: `${canvasHeight}px` }"
    @click.self="emit('select', null)"
  >
    <div
      v-for="item in items"
      :key="item.id"
      class="dg-item"
      :class="{ 'dg-selected': selectedId === item.id, 'dg-moving': dragging?.id === item.id }"
      :style="itemStyle(item)"
      @click.stop="emit('select', item)"
    >
      <div class="dg-head" @pointerdown.stop="startDrag($event, item)">
        <span v-if="editable" class="dg-grip">⋮⋮</span>
        <span class="dg-title">{{ item.title || defaultTitle(item) }}</span>
        <el-button
          v-if="editable"
          link
          type="danger"
          class="dg-del"
          @pointerdown.stop
          @click.stop="emit('remove', item)"
        >×</el-button>
      </div>
      <div class="dg-body"><slot name="item" :item="item" /></div>
      <div v-if="editable" class="dg-resize" title="拖动调整大小" @pointerdown.stop="startResize($event, item)" />
    </div>
  </div>
</template>

<script setup>
import { computed, onBeforeUnmount, onMounted, ref } from 'vue';

const COLS = 12;
const GAP = 12;
const ROW_HEIGHT = 80;

const props = defineProps({
  items: { type: Array, default: () => [] },
  editable: { type: Boolean, default: true },
  selectedId: { type: String, default: '' },
});
const emit = defineEmits(['update:items', 'select', 'remove']);

const rootRef = ref(null);
const width = ref(1200);
const dragging = ref(null);
const resizing = ref(null);
let observer = null;

const colWidth = computed(() => (width.value - GAP * (COLS - 1)) / COLS);
const canvasHeight = computed(() => {
  const bottom = props.items.reduce((max, item) => Math.max(max, (item.layout?.y || 0) + (item.layout?.h || 4)), 0);
  return Math.max(400, bottom * (ROW_HEIGHT + GAP) + 24);
});

function defaultTitle(item) {
  return ({ chart: '图表', table: '表格', text: '文本', filter: '筛选器', action: '动作' })[item.type] || item.type;
}

function itemStyle(item) {
  const layout = item.layout || { x: 0, y: 0, w: 4, h: 4 };
  const step = colWidth.value + GAP;
  return {
    left: `${layout.x * step}px`,
    top: `${layout.y * (ROW_HEIGHT + GAP)}px`,
    width: `${layout.w * colWidth.value + (layout.w - 1) * GAP}px`,
    height: `${layout.h * ROW_HEIGHT + (layout.h - 1) * GAP}px`,
  };
}

function cloneItems() {
  return props.items.map((item) => ({ ...item, layout: { ...item.layout } }));
}

function overlaps(a, b) {
  return a.layout.x < b.layout.x + b.layout.w
    && a.layout.x + a.layout.w > b.layout.x
    && a.layout.y < b.layout.y + b.layout.h
    && a.layout.y + a.layout.h > b.layout.y;
}

function resolveCollisions(next, movedId) {
  const moved = next.find((i) => i.id === movedId);
  if (!moved) return;
  for (let pass = 0; pass < 12; pass++) {
    let changed = false;
    for (const other of next) {
      if (other.id === movedId || !overlaps(moved, other)) continue;
      other.layout.y = moved.layout.y + moved.layout.h;
      changed = true;
    }
    if (!changed) break;
  }
}

function onPointerMove(event) {
  if (dragging.value) {
    const state = dragging.value;
    const dx = Math.round((event.clientX - state.startX) / (colWidth.value + GAP));
    const dy = Math.round((event.clientY - state.startY) / (ROW_HEIGHT + GAP));
    const next = cloneItems();
    const target = next.find((i) => i.id === state.id);
    if (!target) return;
    target.layout.x = Math.max(0, Math.min(COLS - target.layout.w, state.origin.x + dx));
    target.layout.y = Math.max(0, state.origin.y + dy);
    resolveCollisions(next, target.id);
    emit('update:items', next);
    return;
  }
  if (resizing.value) {
    const state = resizing.value;
    const dx = Math.round((event.clientX - state.startX) / (colWidth.value + GAP));
    const dy = Math.round((event.clientY - state.startY) / (ROW_HEIGHT + GAP));
    const next = cloneItems();
    const target = next.find((i) => i.id === state.id);
    if (!target) return;
    target.layout.w = Math.max(1, Math.min(COLS - target.layout.x, state.origin.w + dx));
    target.layout.h = Math.max(1, Math.min(40, state.origin.h + dy));
    emit('update:items', next);
  }
}

function onPointerUp() {
  dragging.value = null;
  resizing.value = null;
  window.removeEventListener('pointermove', onPointerMove);
  window.removeEventListener('pointerup', onPointerUp);
  document.body.style.userSelect = '';
}

function begin(state, event) {
  if (!props.editable) return;
  event.preventDefault();
  state.startX = event.clientX;
  state.startY = event.clientY;
  document.body.style.userSelect = 'none';
  window.addEventListener('pointermove', onPointerMove);
  window.addEventListener('pointerup', onPointerUp);
}

function startDrag(event, item) {
  const origin = { ...item.layout };
  dragging.value = { id: item.id, origin };
  begin(dragging.value, event);
}

function startResize(event, item) {
  const origin = { ...item.layout };
  resizing.value = { id: item.id, origin };
  begin(resizing.value, event);
}

onMounted(() => {
  if (rootRef.value) {
    width.value = rootRef.value.clientWidth;
    if (typeof ResizeObserver !== 'undefined') {
      observer = new ResizeObserver((entries) => {
        width.value = entries[0]?.contentRect?.width || width.value;
      });
      observer.observe(rootRef.value);
    }
  }
});
onBeforeUnmount(() => {
  observer?.disconnect();
  onPointerUp();
});
</script>

<style scoped>
.dg {
  position: relative;
  width: 100%;
  border: 1px dashed var(--el-border-color);
  border-radius: 8px;
  background-color: var(--el-fill-color-lighter);
  background-image: linear-gradient(to right, var(--el-border-color-lighter) 1px, transparent 1px),
    linear-gradient(to bottom, var(--el-border-color-lighter) 1px, transparent 1px);
  background-size: calc((100% - 132px) / 12 + 12px) 92px;
  overflow: hidden;
}
.dg-item {
  position: absolute;
  display: flex;
  flex-direction: column;
  border: 1px solid var(--el-border-color-light);
  border-radius: 6px;
  background: var(--el-bg-color);
  box-shadow: 0 1px 4px rgb(0 0 0 / 6%);
  overflow: hidden;
}
.dg-item.dg-selected { border-color: var(--el-color-primary); box-shadow: 0 0 0 2px var(--el-color-primary-light-8); }
.dg-item.dg-moving { z-index: 10; opacity: 0.85; }
.dg-head {
  display: flex;
  align-items: center;
  gap: 6px;
  min-height: 30px;
  padding: 0 8px;
  border-bottom: 1px solid var(--el-border-color-lighter);
  background: var(--el-fill-color-lighter);
  cursor: move;
}
.dg-readonly .dg-head { cursor: default; }
.dg-grip { color: var(--el-text-color-placeholder); font-size: 12px; letter-spacing: -2px; }
.dg-title { flex: 1; min-width: 0; overflow: hidden; font-size: 12px; font-weight: 600; text-overflow: ellipsis; white-space: nowrap; }
.dg-del { padding: 0; }
.dg-body { flex: 1; min-height: 0; padding: 6px; overflow: auto; }
.dg-resize {
  position: absolute;
  right: 0;
  bottom: 0;
  width: 14px;
  height: 14px;
  cursor: nwse-resize;
  background: linear-gradient(135deg, transparent 45%, var(--el-color-primary) 46%, var(--el-color-primary) 55%, transparent 56%);
}
</style>
