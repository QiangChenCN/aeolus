<template>
  <div class="bl-mp">
    <div class="bl-mp-phone">
      <div class="bl-mp-screen">
        <!-- 标题栏 -->
        <div class="bl-mp-bar">
          <el-icon class="bl-mp-bar-icon"><ArrowLeft /></el-icon>
          <span class="bl-mp-bar-title">{{ botName || '公众号' }}</span>
          <el-icon class="bl-mp-bar-icon"><User /></el-icon>
        </div>

        <!-- 聊天区 -->
        <div class="bl-mp-chat">
          <div class="bl-mp-sys">{{ PREVIEW_WELCOME }}</div>
          <template v-for="line in chat" :key="line.id">
            <div v-if="line.role === 'system'" class="bl-mp-sys">{{ line.text }}</div>
            <div v-else class="bl-mp-row" :class="{ reverse: line.role === 'user' }">
              <div class="bl-mp-avatar" :class="{ user: line.role === 'user' }">
                <el-icon><component :is="line.role === 'user' ? 'User' : 'MagicStick'" /></el-icon>
              </div>
              <div class="bl-mp-bubble" :class="{ muted: line.muted }">{{ line.text }}</div>
            </div>
          </template>
        </div>

        <!-- 底部菜单栏：三栏 -->
        <div class="bl-mp-menubar">
          <div class="bl-mp-extra">
            <el-icon class="bl-mp-bar-icon"><ChatDotRound /></el-icon>
          </div>
          <div v-for="(button, index) in buttons" :key="button.id" class="bl-mp-col">
            <!-- 子菜单气泡 -->
            <div v-if="button.type === 'group' && openGroupId === button.id" class="bl-mp-pop" :class="popClass(index)">
              <button
                v-for="sub in button.sub_buttons || []"
                :key="sub.id"
                type="button"
                class="bl-mp-pop-item"
                :class="{ active: selectedId === sub.id, error: hasError(sub.id) }"
                @click="clickSub(sub)"
              >
                {{ sub.name || PREVIEW_EMPTY }}
              </button>
              <button
                v-if="(button.sub_buttons || []).length < maxSub"
                type="button"
                class="bl-mp-pop-add"
                @click="emit('add-sub', button.id)"
              >
                <el-icon><Plus /></el-icon>
              </button>
            </div>
            <div v-if="button.type === 'group' && openGroupId === button.id" class="bl-mp-arrow" />
            <button
              type="button"
              class="bl-mp-item"
              :class="{ active: selectedId === button.id }"
              @click="clickTop(button)"
            >
              <el-icon v-if="button.type === 'group'" class="bl-mp-item-icon"><Menu /></el-icon>
              <span class="bl-mp-item-text">{{ button.name || PREVIEW_EMPTY }}</span>
              <i v-if="hasError(button.id)" class="bl-mp-dot" />
            </button>
          </div>
          <button v-if="buttons.length < maxTop" type="button" class="bl-mp-add" @click="emit('add-top')">
            <el-icon><Plus /></el-icon>
          </button>
        </div>
      </div>
    </div>
    <div class="bl-mp-hint">点底部菜单看用户在公众号里的实际效果；子菜单向上弹出。</div>
  </div>
</template>

<script setup>
import { computed, ref, watch } from 'vue';
import { ArrowLeft, ChatDotRound, MagicStick, Menu, Plus, User } from '@element-plus/icons-vue';
import {
  PREVIEW_EMPTY, PREVIEW_WELCOME, pushChatLines, simulateButton,
} from './wxoa-menu-preview.js';
import { MAX_SUB_BUTTONS, MAX_TOP_BUTTONS } from './wxoa-menu-model.js';

/**
 * 公众号菜单手机预览（对齐 LangBot 的 PhonePreview）。
 *
 * 底部三栏按微信的排布画：一级菜单各占一栏，子菜单点击后向上弹出气泡，
 * 点击叶子按钮会在聊天区产生一条模拟消息——和真实点击的效果一致。
 */
const props = defineProps({
  /** 机器人显示名（手机标题栏）。 */
  botName: { type: String, default: '' },
  /** 菜单内容。 */
  menu: { type: Object, default: () => ({ buttons: [] }) },
  /** 校验结果：按钮 id → 错误码列表。 */
  errors: { type: Object, default: () => ({}) },
  /** 当前选中的按钮 id（与编辑器联动）。 */
  selectedId: { type: String, default: '' },
});
const emit = defineEmits(['add-top', 'add-sub', 'select']);

const maxTop = MAX_TOP_BUTTONS;
const maxSub = MAX_SUB_BUTTONS;

const buttons = computed(() => (Array.isArray(props.menu?.buttons) ? props.menu.buttons : []));
const openGroupId = ref(null);
const selectedId = ref(null);
const chat = ref([]);

// 编辑器选中按钮时，手机预览同步高亮（对齐 LangBot 的 selectedId 联动）。
watch(() => props.selectedId, (id) => { if (id) selectedId.value = id; });

/** 某个按钮（含其子按钮）是否有校验错误。 */
function hasError(id) {
  return Boolean(props.errors?.[id]);
}

/** 子菜单气泡的锚点：首列靠左、末列靠右、其余居中（与 LangBot 一致）。 */
function popClass(index) {
  if (index === 0) return 'left';
  if (index === buttons.value.length - 1) return 'right';
  return 'center';
}

function clickTop(button) {
  selectedId.value = button.id;
  emit('select', button.id);
  if (button.type === 'group') {
    openGroupId.value = openGroupId.value === button.id ? null : button.id;
    return;
  }
  openGroupId.value = null;
  chat.value = pushChatLines(chat.value, simulateButton(button));
}

function clickSub(sub) {
  selectedId.value = sub.id;
  emit('select', sub.id);
  chat.value = pushChatLines(chat.value, simulateButton(sub));
}
</script>

<style scoped>
.bl-mp { display: flex; flex-direction: column; align-items: center; gap: 8px; }
.bl-mp-phone {
  width: 100%; max-width: 320px; border-radius: 2.2rem; border: 1px solid var(--el-border-color);
  background: #1f1f1f; padding: 10px; box-shadow: 0 6px 20px rgba(0, 0, 0, 0.12);
}
.bl-mp-screen {
  display: flex; flex-direction: column; height: 520px; overflow: hidden;
  border-radius: 1.7rem; background: #ededed; color: #303133;
}
.bl-mp-bar {
  display: flex; align-items: center; justify-content: space-between; flex: none;
  height: 42px; padding: 0 10px; border-bottom: 1px solid rgba(0, 0, 0, 0.05);
}
.bl-mp-bar-icon { font-size: 16px; opacity: 0.65; }
.bl-mp-bar-title { font-size: 13px; font-weight: 600; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.bl-mp-chat {
  flex: 1; min-height: 0; overflow-y: auto; display: flex; flex-direction: column;
  gap: 8px; padding: 10px;
}
.bl-mp-sys {
  align-self: center; max-width: 90%; padding: 3px 8px; border-radius: 4px;
  background: rgba(0, 0, 0, 0.05); color: #909399; font-size: 11px; text-align: center;
}
.bl-mp-row { display: flex; align-items: flex-start; gap: 6px; }
.bl-mp-row.reverse { flex-direction: row-reverse; }
.bl-mp-avatar {
  display: flex; align-items: center; justify-content: center; flex: none;
  width: 26px; height: 26px; border-radius: 4px; background: #67c23a; color: #fff; font-size: 14px;
}
.bl-mp-avatar.user { background: #c6e2ff; color: #409eff; }
.bl-mp-bubble {
  max-width: 75%; padding: 6px 9px; border-radius: 6px; background: #fff;
  font-size: 12px; line-height: 1.5; white-space: pre-wrap; word-break: break-word;
}
.bl-mp-bubble.muted { font-style: italic; color: #909399; }
.bl-mp-menubar {
  position: relative; display: flex; flex: none; height: 46px;
  border-top: 1px solid rgba(0, 0, 0, 0.1); background: #f7f7f7;
}
.bl-mp-extra {
  display: flex; align-items: center; justify-content: center; flex: none; width: 38px;
  border-right: 1px solid rgba(0, 0, 0, 0.1);
}
.bl-mp-col { position: relative; display: flex; min-width: 0; flex: 1; }
.bl-mp-item {
  position: relative; display: flex; align-items: center; justify-content: center; gap: 3px;
  width: 100%; min-width: 0; padding: 0 4px; border: none; border-right: 1px solid rgba(0, 0, 0, 0.1);
  background: transparent; color: #303133; font-size: 12px; cursor: pointer;
}
.bl-mp-item:last-child { border-right: none; }
.bl-mp-item.active { background: #f0f9eb; color: #529b2e; font-weight: 600; }
.bl-mp-item-icon { font-size: 12px; opacity: 0.6; }
.bl-mp-item-text { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.bl-mp-dot { position: absolute; top: 6px; right: 4px; width: 6px; height: 6px; border-radius: 50%; background: #f56c6c; }
.bl-mp-pop {
  position: absolute; bottom: 100%; z-index: 10; margin-bottom: 8px; min-width: 100%; max-width: 160px;
  border: 1px solid rgba(0, 0, 0, 0.1); border-radius: 6px; background: #fff; box-shadow: 0 2px 10px rgba(0, 0, 0, 0.12);
}
.bl-mp-pop.left { left: 0; }
.bl-mp-pop.right { right: 0; }
.bl-mp-pop.center { left: 50%; transform: translateX(-50%); }
.bl-mp-pop-item {
  display: block; width: 100%; padding: 8px 10px; border: none; border-bottom: 1px solid rgba(0, 0, 0, 0.05);
  background: transparent; font-size: 12px; color: #303133; cursor: pointer; white-space: nowrap;
  overflow: hidden; text-overflow: ellipsis;
}
.bl-mp-pop-item:hover { background: rgba(0, 0, 0, 0.05); }
.bl-mp-pop-item.active { background: #f0f9eb; color: #529b2e; font-weight: 600; }
.bl-mp-pop-item.error { color: #f56c6c; }
.bl-mp-pop-add {
  display: block; width: 100%; padding: 6px; border: none; background: transparent;
  color: #909399; font-size: 12px; cursor: pointer;
}
.bl-mp-arrow {
  position: absolute; bottom: 100%; z-index: 20; margin-bottom: 1px; width: 10px; height: 10px;
  left: 50%; transform: translateX(-50%) rotate(45deg);
  border-right: 1px solid rgba(0, 0, 0, 0.1); border-bottom: 1px solid rgba(0, 0, 0, 0.1); background: #fff;
}
.bl-mp-add {
  display: flex; align-items: center; justify-content: center; flex: 1; border: none;
  background: transparent; color: #909399; cursor: pointer;
}
.bl-mp-hint { font-size: 11px; color: var(--el-text-color-placeholder); text-align: center; }
</style>
