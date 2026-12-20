<template>
  <div class="bl-menu">
    <!-- 头部：标题 + 状态徽标 + 保存/导入/更多操作（对齐 LangBot WxoaMenuEditor） -->
    <div class="bl-menu-header">
      <div class="bl-menu-header-main">
        <div class="bl-menu-header-title">
          <span class="bl-menu-title">公众号自定义菜单</span>
          <el-tag size="small" effect="plain" :type="publishStatusTag">{{ publishStatusText }}</el-tag>
          <el-tag v-if="dirty" size="small" type="warning" effect="plain">有未保存的修改</el-tag>
        </div>
        <p class="bl-menu-hint">
          编辑公众号聊天窗口底部的菜单按钮。接入后，公众平台网页里编辑的菜单会被微信停用，需要在这里发布。
          微信限制：最多 {{ maxTop }} 个一级菜单，每个子菜单最多 {{ maxSub }} 项。
        </p>
      </div>
      <div class="bl-menu-header-actions">
        <el-button size="small" plain :disabled="!supported" @click="openImport">从公众平台导入</el-button>
        <el-button size="small" type="primary" :loading="publishing" @click="saveAndSync">
          {{ supported ? '保存并同步到公众号' : '保存' }}
        </el-button>
        <el-dropdown trigger="click">
          <el-button size="small" text title="更多操作"><el-icon><MoreFilled /></el-icon></el-button>
          <template #dropdown>
            <el-dropdown-menu>
              <el-dropdown-item disabled title="当前后端未提供同步状态查询接口">刷新同步状态</el-dropdown-item>
              <el-dropdown-item disabled title="当前后端未提供删除远程菜单接口">删除公众号上的菜单</el-dropdown-item>
            </el-dropdown-menu>
          </template>
        </el-dropdown>
      </div>
    </div>

    <div v-if="!supported" class="bl-menu-warn">
      当前适配器没有菜单发布能力（需要 menu.publish），下面的配置只保存在本项目，不会同步到微信。
    </div>

    <!-- 三栏：手机预览 | 菜单结构 | 按钮编辑器 -->
    <div class="bl-menu-body">
      <!-- 中栏：菜单结构（点击切换要编辑的按钮） -->
      <div class="bl-menu-structure">
        <div class="bl-menu-col-title">菜单结构 <span>点击切换要编辑的按钮，用箭头调整顺序。</span></div>
        <div
          v-for="(button, index) in menu.buttons" :key="button.id"
          class="bl-menu-struct-item" :class="{ active: selectedId === button.id }"
          @click="selectedId = button.id"
        >
          <span class="bl-menu-index">{{ index + 1 }}</span>
          <span class="bl-menu-struct-name">{{ button.name || '未命名' }}</span>
          <span v-if="errorsOf(button.id).length" class="bl-menu-struct-error">需要完善</span>
          <el-button size="small" text :disabled="index === 0" title="上移" @click.stop="moveUp(index)"><el-icon><ArrowUp /></el-icon></el-button>
          <el-button size="small" text :disabled="index === menu.buttons.length - 1" title="下移" @click.stop="moveDown(index)"><el-icon><ArrowDown /></el-icon></el-button>
        </div>
        <div v-if="!menu.buttons.length" class="bl-route-empty">暂无菜单</div>
        <div class="bl-menu-actions">
          <el-button size="small" :disabled="menu.buttons.length >= maxTop" @click="addButton">添加一级菜单</el-button>
        </div>
      </div>

      <!-- 右栏：按钮编辑器 -->
      <div class="bl-menu-editor">
        <!-- 一级菜单 -->
        <div
          v-for="(button, index) in menu.buttons"
          v-show="selectedId === button.id"
          :key="button.id"
          class="bl-menu-card"
          :class="{ active: selectedId === button.id }"
          @click="selectedId = button.id"
        >
          <div class="bl-menu-card-head">
            <span class="bl-menu-index">{{ index + 1 }}</span>
            <el-input
              :model-value="button.name"
              size="small"
              placeholder="按钮名称"
              class="bl-menu-name"
              @update:model-value="(v) => setButton(index, { name: v })"
            />
            <el-select
              :model-value="button.type"
              size="small"
              class="bl-menu-type"
              @update:model-value="(v) => setButton(index, { type: v })"
            >
              <el-option
                v-for="key in availableTypes(button)"
                :key="key"
                :label="menuTypeLabel(key)"
                :value="key"
              />
            </el-select>
            <el-button size="small" text type="danger" @click.stop="removeButton(index)">删除</el-button>
          </div>

          <div class="bl-menu-fields">
            <template v-if="button.type === 'view' || button.type === 'miniprogram'">
              <el-input
                :model-value="button.url"
                size="small"
                placeholder="https://example.com"
                @update:model-value="(v) => setButton(index, { url: v })"
              />
              <template v-if="button.type === 'miniprogram'">
                <el-input
                  :model-value="button.appid"
                  size="small"
                  placeholder="小程序 AppID"
                  @update:model-value="(v) => setButton(index, { appid: v })"
                />
                <el-input
                  :model-value="button.pagepath"
                  size="small"
                  placeholder="页面路径，如 pages/index"
                  @update:model-value="(v) => setButton(index, { pagepath: v })"
                />
              </template>
            </template>

            <el-input
              v-else-if="button.type === 'reply' || button.type === 'ai'"
              :model-value="button.text"
              type="textarea"
              :rows="2"
              size="small"
              :placeholder="button.type === 'ai' ? '提示 AI 回答的问题' : '点击后回复的固定内容'"
              @update:model-value="(v) => setButton(index, { text: v })"
            />

            <el-input
              v-else-if="button.type === 'event'"
              :model-value="button.key"
              size="small"
              placeholder="事件 key，如 ORDER_QUERY"
              @update:model-value="(v) => setButton(index, { key: v })"
            />

            <div v-else-if="button.type === 'unsupported'" class="bl-menu-unsupported">
              公众平台的「{{ button.original_type || '未知' }}」按钮本项目没有实现，发布前请换成受支持的类型。
            </div>

            <template v-else-if="button.type === 'group'">
              <div v-for="(sub, subIndex) in button.sub_buttons || []" :key="sub.id" class="bl-menu-sub">
                <el-input
                  :model-value="sub.name"
                  size="small"
                  placeholder="子菜单名称"
                  @update:model-value="(v) => setSub(index, subIndex, { name: v })"
                />
                <el-input
                  :model-value="sub.text"
                  size="small"
                  placeholder="点击后回复的内容"
                  @update:model-value="(v) => setSub(index, subIndex, { text: v })"
                />
                <el-button size="small" text type="danger" @click.stop="removeSub(index, subIndex)">删除</el-button>
              </div>
              <el-button
                size="small"
                text
                :disabled="(button.sub_buttons || []).length >= maxSub"
                @click.stop="addSub(index)"
              >
                添加子菜单
              </el-button>
            </template>
          </div>

          <!-- 校验提示（错误码 → 中文） -->
          <div v-if="errorsOf(button.id).length" class="bl-menu-errors">
            <span v-for="e in errorsOf(button.id)" :key="e" class="bl-menu-error">{{ MENU_ERROR_LABELS[e] }}</span>
          </div>
        </div>

      </div>

      <!-- 左：手机预览（对齐 LangBot 的 PhonePreview） -->
      <div class="bl-menu-preview">
        <BotWxoaMenuPreview
          :menu="menu"
          :errors="errors"
          :bot-name="botName"
          :selected-id="selectedId || ''"
          @add-top="addButton"
          @add-sub="addSubById"
          @select="selectedId = $event"
        />
      </div>
    </div>

    <!-- 导入菜单（对齐 LangBot 的 menu.import_console） -->
    <el-dialog v-model="importVisible" title="导入公众号菜单" width="560px" append-to-body>
      <el-radio-group v-model="importMode" class="bl-menu-import-mode">
        <el-radio value="platform">从公众号平台导入</el-radio>
        <el-radio value="paste">粘贴微信菜单 JSON</el-radio>
      </el-radio-group>

      <div class="bl-menu-hint">
        从公众号平台导入会调用微信的「自定义菜单」接口读取当前生效的菜单。
        本项目未接入微信公众号适配器，该方式会如实返回无法拉取的原因。
      </div>

      <el-input
        v-if="importMode === 'paste'"
        v-model="selfmenuText"
        type="textarea"
        :rows="9"
        placeholder='粘贴微信「自定义菜单」接口返回的 JSON，例如 {"selfmenu_info":{"button":[...]}}'
      />

      <template #footer>
        <el-button @click="importVisible = false">取消</el-button>
        <el-button type="primary" :loading="importing" @click="doImport">导入</el-button>
      </template>
    </el-dialog>
  </div>
</template>

<script setup>
import { computed, ref, watch } from 'vue';
import { ElMessage } from 'element-plus';
import { MoreFilled, ArrowUp, ArrowDown } from '@element-plus/icons-vue';
import { publishBotMenu } from '@shared/api/dashboards.js';
import { importBotMenu } from './bot-api.js';
import BotWxoaMenuPreview from './BotWxoaMenuPreview.vue';
import {
  createButton, availableButtonTypes, describeWechatError, MAX_SUB_BUTTONS, MAX_TOP_BUTTONS,
  MENU_ERROR_LABELS, menuTypeLabel, newButtonId, normalizeMenu, validateMenu,
} from './wxoa-menu-model.js';
import { restoreLangBotButtons } from './wxoa-menu-preview.js';

/**
 * 公众号自定义菜单编辑器（对齐 LangBot 的 WxoaMenuEditor）。
 *
 * 左侧编辑菜单结构，右侧是手机预览：底部三栏按微信排布画，子菜单点击后向上弹气泡，
 * 点叶子按钮会在聊天区产生一条模拟消息。
 *
 * 菜单随机器人配置一起保存（adapter_config.custom_menu），
 * 发布动作走后端 menu.publish 接口；本项目未接入微信公众号 API，
 * 接口会如实返回原因，界面不做「假装发布成功」。
 */
const props = defineProps({
  /** 机器人 id（发布/导入时用）。 */
  botId: { type: String, default: '' },
  /** 机器人名称（手机预览标题栏）。 */
  botName: { type: String, default: '' },
  /** 菜单内容（v-model）。 */
  modelValue: { type: Object, default: () => ({ buttons: [] }) },
  /** 当前适配器是否支持菜单发布。 */
  supported: { type: Boolean, default: false },
});
const emit = defineEmits(['update:modelValue', 'save']);

const maxTop = MAX_TOP_BUTTONS;
const maxSub = MAX_SUB_BUTTONS;

const menu = computed(() => normalizeMenu(props.modelValue));
const errors = computed(() => validateMenu(menu.value));
/** 当前选中的按钮 id（编辑器与预览联动）。 */
const selectedId = ref(null);
/** 同步状态：当前后端没有状态查询端点，因此如实显示「未同步到公众号」。 */
const publishStatusText = '未同步到公众号';
const publishStatusTag = 'info';
/** 是否有未保存的修改（与机器人配置一起保存）。 */
const savedSnapshot = ref(JSON.stringify(normalizeMenu(props.modelValue)));
const dirty = computed(() => JSON.stringify(menu.value) !== savedSnapshot.value);

// 结构与编辑器联动：默认选中第一个按钮；新增后自动选中新按钮。
watch(() => menu.value.buttons.map((b) => b.id).join(','), (ids) => {
  const list = ids ? ids.split(',') : [];
  if (!selectedId.value || !list.includes(selectedId.value)) selectedId.value = list[0] || null;
}, { immediate: true });

/** 上移 / 下移一级菜单（对齐 LangBot 的 moveUp / moveDown）。 */
function moveUp(index) {
  if (index <= 0) return;
  const buttons = [...menu.value.buttons];
  [buttons[index - 1], buttons[index]] = [buttons[index], buttons[index - 1]];
  emit('update:modelValue', { buttons });
}
function moveDown(index) {
  if (index >= menu.value.buttons.length - 1) return;
  const buttons = [...menu.value.buttons];
  [buttons[index + 1], buttons[index]] = [buttons[index], buttons[index + 1]];
  emit('update:modelValue', { buttons });
}

/** 某个按钮的错误码列表。 */
function errorsOf(id) {
  return errors.value[id] || [];
}

/** 该按钮可选的类型（unsupported 只在它本身就是 unsupported 时出现）。 */
function availableTypes(button) {
  return availableButtonTypes(button);
}

/** 写按钮字段。 */
function setButton(index, patch) {
  const buttons = menu.value.buttons.map((b, i) => (i === index ? { ...b, ...patch } : b));
  emit('update:modelValue', { buttons });
}

/** 写子菜单字段。 */
function setSub(index, subIndex, patch) {
  const buttons = menu.value.buttons.map((b, i) => {
    if (i !== index) return b;
    const subs = (b.sub_buttons || []).map((s, j) => (j === subIndex ? { ...s, ...patch } : s));
    return { ...b, sub_buttons: subs };
  });
  emit('update:modelValue', { buttons });
}

/** 添加一级菜单。 */
function addButton() {
  if (menu.value.buttons.length >= maxTop) return;
  const buttons = [...menu.value.buttons, createButton(`菜单 ${menu.value.buttons.length + 1}`)];
  emit('update:modelValue', { buttons });
}

/** 删除一级菜单。 */
function removeButton(index) {
  const buttons = menu.value.buttons.filter((_, i) => i !== index);
  emit('update:modelValue', { buttons });
}

/** 添加子菜单。 */
function addSub(index) {
  const buttons = menu.value.buttons.map((b, i) => {
    if (i !== index) return b;
    const subs = [...(b.sub_buttons || [])];
    if (subs.length >= maxSub) return b;
    subs.push({ id: newButtonId(), name: `子菜单 ${subs.length + 1}`, type: 'reply', text: '' });
    return { ...b, sub_buttons: subs };
  });
  emit('update:modelValue', { buttons });
}

/** 按按钮 id 添加子菜单（手机预览里点「+」时用）。 */
function addSubById(parentId) {
  const index = menu.value.buttons.findIndex((b) => b.id === parentId);
  if (index < 0) return;
  addSub(index);
}

/** 删除子菜单。 */
function removeSub(index, subIndex) {
  const buttons = menu.value.buttons.map((b, i) => {
    if (i !== index) return b;
    return { ...b, sub_buttons: (b.sub_buttons || []).filter((_, j) => j !== subIndex) };
  });
  emit('update:modelValue', { buttons });
}

/**
 * 菜单操作报错展示（对齐 LangBot 的 describeError）：
 * 后端返回 errcode/errmsg 时给中文提示；当前后端只返回纯文本，原样显示。
 */
function describeMenuError(error, fallback) {
  if (error && typeof error === 'object') {
    const data = error.data || error.response?.data || error.error || error;
    const errcode = data?.errcode ?? error.errcode;
    const errmsg = data?.errmsg ?? error.errmsg ?? error.message;
    if (errcode !== undefined && errcode !== null) {
      const described = describeWechatError(errcode, errmsg);
      if (described) return described;
    }
  }
  if (typeof error === 'string') return error || fallback;
  return error?.message || fallback;
}

/** 保存并同步：先把菜单随机器人配置保存，再尝试发布到微信。 */
const publishing = ref(false);

async function saveAndSync() {
  emit('save');
  savedSnapshot.value = JSON.stringify(menu.value);
  if (!props.supported) {
    ElMessage.success('菜单已保存');
    return;
  }
  await publish();
}

async function publish() {
  if (!props.botId) return;
  publishing.value = true;
  try {
    const r = await publishBotMenu(props.botId);
    if (r?.ok === false) throw r?.error || new Error('发布失败');
    ElMessage.success('菜单已发布');
  } catch (e) {
    ElMessage.warning(describeMenuError(e, '发布失败'));
  } finally {
    publishing.value = false;
  }
}

/* ---------------- 导入（对齐 LangBot 的 menu.import_console） ---------------- */

const importVisible = ref(false);
const importMode = ref('platform');
const selfmenuText = ref('');
const importing = ref(false);

function openImport() {
  importMode.value = 'platform';
  selfmenuText.value = '';
  importVisible.value = true;
}

async function doImport() {
  if (!props.botId) return;
  importing.value = true;
  try {
    let payload;
    if (importMode.value === 'paste') {
      const parsed = JSON.parse(selfmenuText.value || '{}');
      // 允许只粘 selfmenu_info 或整个响应体两种写法。
      payload = parsed && parsed.selfmenu_info ? parsed : { selfmenu_info: parsed };
    }
    const r = await importBotMenu(props.botId, payload);
    if (r?.ok === false) throw r?.error || new Error('导入失败');
    // 微信侧只存 key，正文留在本地；用本地已保存的菜单把 lb:r:/lb:a: 按钮还原回来。
    const imported = restoreLangBotButtons(normalizeMenu(r.menu), normalizeMenu(props.modelValue));
    emit('update:modelValue', imported);
    importVisible.value = false;
    const warnings = Array.isArray(r.warnings) ? r.warnings : [];
    if (warnings.length) {
      ElMessage.warning(`已导入 ${imported.buttons.length} 个按钮，${warnings.length} 处需要人工处理（详见导入提示）`);
    } else {
      ElMessage.success(`已导入 ${imported.buttons.length} 个按钮，记得保存`);
    }
  } catch (e) {
    ElMessage.warning(describeMenuError(e, '导入失败'));
  } finally {
    importing.value = false;
  }
}
</script>

<style scoped>
.bl-menu { display: flex; flex-direction: column; gap: 12px; }
.bl-menu-hint { font-size: 11px; color: var(--el-text-color-placeholder); line-height: 1.6; }
.bl-menu-warn {
  font-size: 12px; color: var(--el-color-warning);
  background: var(--el-color-warning-light-9); border: 1px solid var(--el-color-warning-light-7);
  border-radius: var(--r-md); padding: 8px 10px;
}
.bl-menu-header { display: flex; align-items: flex-start; justify-content: space-between; gap: 12px; padding: 12px 14px; border: 1px solid var(--el-border-color-lighter); border-radius: var(--r-md); background: var(--el-fill-color-blank); }
.bl-menu-header-main { min-width: 0; }
.bl-menu-header-title { display: flex; flex-wrap: wrap; align-items: center; gap: 8px; }
.bl-menu-title { font-size: 15px; font-weight: 600; }
.bl-menu-header-actions { display: flex; gap: 8px; flex: none; }
.bl-menu-body { display: grid; grid-template-columns: minmax(280px, 320px) minmax(180px, 240px) minmax(320px, 1fr); gap: 16px; align-items: start; }
.bl-menu-preview { order: 1; }
.bl-menu-structure { order: 2; border: 1px solid var(--el-border-color-lighter); border-radius: var(--r-md); padding: 10px 12px; background: var(--el-fill-color-blank); }
.bl-menu-editor { order: 3; min-width: 0; display: flex; flex-direction: column; gap: 10px; }
.bl-menu-col-title { font-size: 13px; font-weight: 600; margin-bottom: 8px; }
.bl-menu-col-title span { display: block; font-size: 11px; font-weight: 400; color: var(--el-text-color-secondary); margin-top: 2px; }
.bl-menu-struct-item { display: flex; align-items: center; gap: 6px; padding: 8px; border: 1px solid var(--el-border-color-lighter); border-radius: var(--r-sm); margin-bottom: 6px; cursor: pointer; }
.bl-menu-struct-item.active { border-color: var(--el-color-primary); background: var(--el-color-primary-light-9); }
.bl-menu-struct-name { flex: 1; min-width: 0; font-size: 12px; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.bl-menu-struct-error { font-size: 10px; color: var(--el-color-warning); }
.bl-menu-card {
  border: 1px solid var(--el-border-color-lighter); border-radius: var(--r-md);
  padding: 10px 12px; display: flex; flex-direction: column; gap: 8px;
  background: var(--el-fill-color-blank);
}
.bl-menu-card.active { border-color: var(--el-color-primary-light-5); }
.bl-menu-card-head { display: flex; align-items: center; gap: 8px; }
.bl-menu-index {
  width: 20px; height: 20px; border-radius: 50%; flex: none;
  background: var(--el-fill-color); color: var(--el-text-color-secondary);
  font-size: 11px; display: inline-flex; align-items: center; justify-content: center;
}
.bl-menu-name { flex: 1; }
.bl-menu-type { width: 140px; }
.bl-menu-fields { display: flex; flex-direction: column; gap: 6px; }
.bl-menu-sub { display: flex; align-items: center; gap: 6px; }
.bl-menu-unsupported {
  font-size: 11px; color: var(--el-color-warning); background: var(--el-color-warning-light-9);
  border: 1px solid var(--el-color-warning-light-7); border-radius: var(--r-sm); padding: 6px 8px;
}
.bl-menu-errors { display: flex; flex-wrap: wrap; gap: 6px; }
.bl-menu-error { font-size: 11px; color: var(--el-color-danger); }
.bl-menu-actions { display: flex; align-items: center; gap: 8px; }
.bl-menu-import-mode { margin-bottom: 8px; }
</style>
