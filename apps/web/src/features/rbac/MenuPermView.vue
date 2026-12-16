<template>
  <div class="menu-perm">
    <h1 class="v-title">菜单权限</h1>
    <p class="hint">
      给角色勾选可见菜单。权限码仍是安全边界：只勾菜单未给对应权限点时，该菜单不会显示。
      「权限管理 · xx」为页签入口，不在侧栏单独出现。
    </p>

    <div class="bar">
      <span class="label">角色</span>
      <el-select v-model="selected" placeholder="请选择角色" class="role-select" @change="applyRole">
        <el-option v-for="r in editableRoles" :key="r.name" :label="r.name" :value="r.name" />
      </el-select>
      <el-button size="small" :disabled="!canEdit" @click="selectAll">全选</el-button>
      <el-button size="small" :disabled="!canEdit" @click="clearAll">清空</el-button>
      <span class="sp" />
      <span class="count">已选 {{ leafCount }} 项</span>
      <el-button type="primary" size="small" :disabled="!canEdit || saving" @click="save">保存</el-button>
    </div>

    <div v-if="!canEdit && selected" class="notice">内置全权限角色（如 admin）始终可见全部菜单，无需配置。</div>

    <div class="tree-wrap" v-loading="loading">
      <el-tree
        ref="treeRef"
        :data="displayTree"
        :props="{ label: 'title', children: 'children' }"
        node-key="key"
        show-checkbox
        default-expand-all
        :check-on-click-node="false"
        :expand-on-click-node="false"
        @check="onTreeCheck"
      />
    </div>
  </div>
</template>

<script setup>
import { computed, nextTick, onMounted, ref } from 'vue';
import { fetchMenuCatalog, fetchRoles, saveRole as apiSaveRole } from '@shared/api/dashboards.js';

const loading = ref(false);
const saving = ref(false);
const roles = ref([]);
const catalog = ref([]);
const allMenuKeys = ref([]);
const selected = ref('');
const treeRef = ref(null);
const leafCount = ref(0);

const leafSet = computed(() => new Set(allMenuKeys.value));
// 页签类节点加后缀，避免管理员误以为侧栏会多出一项
const displayTree = computed(() => decorate(catalog.value));
const editableRoles = computed(() => roles.value.filter((r) => !r.locked));
const currentRole = computed(() => roles.value.find((r) => r.name === selected.value) || null);
const canEdit = computed(() => !!currentRole.value && !currentRole.value.locked);

function decorate(nodes) {
  return (nodes || []).map((n) => ({
    ...n,
    title: n.hidden ? `${n.title}（页签）` : n.title,
    children: n.children ? decorate(n.children) : undefined,
  }));
}

async function load() {
  loading.value = true;
  try {
    const [menuRes, roleRes] = await Promise.all([fetchMenuCatalog(), fetchRoles()]);
    catalog.value = (menuRes && menuRes.catalog) || [];
    allMenuKeys.value = (menuRes && menuRes.all_menu_keys) || [];
    roles.value = (roleRes && roleRes.roles) || [];
    // 默认选中第一个可编辑角色；全是内置角色时留空，避免打开就看到不可保存的 admin。
    const first = editableRoles.value[0];
    selected.value = first ? first.name : '';
    await applyRole();
  } catch (e) {
    ElMessage.error(e.message || '加载菜单权限失败');
  } finally {
    loading.value = false;
  }
}

async function applyRole() {
  await nextTick();
  if (!treeRef.value) return;
  // explicit_menus 为 null 表示旧角色未配置（全菜单可见），不冒充「一个都没勾」
  const checked = currentRole.value && Array.isArray(currentRole.value.explicit_menus)
    ? currentRole.value.explicit_menus : [];
  treeRef.value.setCheckedKeys(checked);
  leafCount.value = checked.length;
}

function checkedLeaves() {
  if (!treeRef.value) return [];
  // el-tree 非严格模式下，全选的父分组也会出现在 getCheckedKeys 里；只保留叶子 key
  return treeRef.value.getCheckedKeys().filter((k) => leafSet.value.has(k));
}

function onTreeCheck() {
  leafCount.value = checkedLeaves().length;
}

function selectAll() {
  treeRef.value?.setCheckedKeys([...leafSet.value]);
  leafCount.value = checkedLeaves().length;
}
function clearAll() {
  treeRef.value?.setCheckedKeys([]);
  leafCount.value = 0;
}

async function save() {
  if (!canEdit.value) return;
  saving.value = true;
  try {
    // 只传 menus：后端 updateRole 对未传的 perms/parents 保持原值，不会误清权限点
    const r = await apiSaveRole('update', { name: selected.value, menus: checkedLeaves() });
    if (r && r.ok === false) throw new Error(r.error || '保存失败');
    ElMessage.success('菜单权限已保存');
    const roleRes = await fetchRoles();
    roles.value = (roleRes && roleRes.roles) || [];
    await applyRole();
  } catch (e) {
    ElMessage.error(e.message || '保存失败');
  } finally {
    saving.value = false;
  }
}

onMounted(load);
</script>

<style scoped>
.menu-perm { padding: var(--sp-20); }
.v-title { margin: 0 0 var(--sp-8); font-size: var(--el-font-size-extra-large); }
.hint { margin: 0 0 var(--sp-16); color: var(--el-text-color-secondary); font-size: var(--el-font-size-small); }
.bar { display: flex; align-items: center; gap: var(--sp-8); margin-bottom: var(--sp-12); }
.bar .label { color: var(--el-text-color-regular); font-size: var(--el-font-size-small); }
.bar .sp { flex: 1; }
.bar .count { color: var(--el-text-color-secondary); font-size: var(--el-font-size-small); }
.role-select { width: 200px; }
.notice { margin-bottom: var(--sp-12); color: var(--el-color-warning); font-size: var(--el-font-size-small); }
.tree-wrap { border: 1px solid var(--el-border-color-lighter); border-radius: var(--el-border-radius-base); padding: var(--sp-12) var(--sp-16); }
</style>
