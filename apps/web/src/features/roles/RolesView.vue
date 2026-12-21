<template>
  <div class="adm">
    <h1 class="v-title">角色管理</h1>
    <p class="hint">在「权限管理」里统一勾选菜单、页签与按钮权限：菜单项控制入口可见性，按钮项控制页面内操作。入口可见不代表接口可用，后端鉴权仍是最终边界。</p>

    <div class="adm-bar">
      <span class="sp" />
      <el-button v-perm="'admin:roles'" type="primary" size="small" @click="openRole()"><el-icon><Plus /></el-icon> 新增角色</el-button>
    </div>
    <el-table :data="roles" stripe border size="small">
      <el-table-column label="角色" width="150">
        <template #default="{ row }">{{ roleLabel(row.name) }}</template>
      </el-table-column>
      <el-table-column label="菜单" width="130">
        <template #default="{ row }">
          <span v-if="row.all" class="muted">全部</span>
          <span v-else-if="Array.isArray(row.explicit_menus)">{{ (row.effective_menus || []).length }} 项</span>
          <span v-else class="muted">跟随权限点</span>
        </template>
      </el-table-column>
      <el-table-column label="操作" width="160" fixed="right">
        <template #default="{ row }">
          <el-button v-perm="'admin:roles'" size="small" @click="openRole(row)">编辑</el-button>
          <el-button v-perm="'admin:roles'" size="small" type="danger" :disabled="row.builtin || row.locked" @click="delRole(row)">删除</el-button>
        </template>
      </el-table-column>
    </el-table>

    <el-dialog
      v-model="roleDlg"
      :title="roleForm._edit ? '编辑角色' : '新增角色'"
      width="720px"
      top="6vh"
      destroy-on-close
    >
      <div class="role-section">
        <div class="section-title">基础信息</div>
        <el-form label-width="88px">
          <el-form-item label="角色名">
            <el-input v-if="!roleForm._edit" v-model="roleForm.name" size="small" />
            <el-input v-else :model-value="roleLabel(roleForm.name)" disabled size="small" />
          </el-form-item>
        </el-form>
      </div>

      <el-divider />

      <div class="role-section">
        <div class="section-title">权限管理</div>
        <div class="menu-preview">已选菜单/页签 {{ roleForm.menus.length }} 项 · 已选权限 {{ roleForm.perms.length }} 项</div>
        <div class="tree-wrap">
          <el-tree
            :data="displayMenuTree"
            :props="{ label: 'title', children: 'children' }"
            node-key="key"
            :default-expanded-keys="[]"
            :expand-on-click-node="false"
          >
            <template #default="{ node, data }">
              <span class="tree-node" :class="{ 'is-top': data.isTop, 'is-menu': data.kind === 'menu' }">
                <el-checkbox
                  v-if="nodeState(data).selectable"
                  :model-value="nodeState(data).checked"
                  :indeterminate="nodeState(data).indeterminate"
                  size="small"
                  @change="toggleNode(data, $event)"
                />
                <span v-else class="tree-check-placeholder" />
                <span class="tree-label">{{ node.label }}</span>
                <el-tag v-if="data.kind === 'action'" size="small" type="info" class="action-badge">按钮 · {{ data.perm }}</el-tag>
              </span>
            </template>
          </el-tree>
        </div>
      </div>
      <template #footer>
        <el-button size="small" @click="roleDlg = false">取消</el-button>
        <el-button v-perm="'admin:roles'" type="primary" size="small" @click="saveRole">保存</el-button>
      </template>
    </el-dialog>
  </div>
</template>

<script setup>
import { computed, onMounted, reactive, ref } from 'vue';
import { Plus } from '@element-plus/icons-vue';
import { useAppStore } from '@shared/stores/app.js';
import { fetchRoles, fetchMenuCatalog, saveRole as apiSaveRole } from '@shared/api/dashboards.js';

const app = useAppStore();
const roles = ref([]);
const allPerms = ref([]);
const menuCatalog = ref([]);

/** 内置角色只做展示中文化；底层 name 仍是稳定标识，提交值保持不变 */
const ROLE_LABELS = {
  admin: '管理员',
  operator: '操作员',
  viewer: '只读用户',
  station: '站长',
  manager: '主管',
  staff: '成员',
};
const roleLabel = (name) => ROLE_LABELS[name] || name || '—';
const roleDlg = ref(false);
const roleForm = reactive({
  name: '',
  perms: [],
  menus: [],
  _edit: false,
});

/** 按钮项在树里的 key：菜单key + ':' + action.key（与菜单 key 不冲突） */
const actionNodeKey = (menuKey, a) => `action:${menuKey}:${a.key}`;

/** 叶子菜单/页签才可写入 menus；父级分组只做三态汇总，自身权限仍单独计入 */
function decorate(nodes, depth = 0) {
  return (nodes || []).map((n) => {
    const actions = (n.actions || []).map((a) => ({
      key: actionNodeKey(n.key, a.key),
      title: a.title,
      kind: 'action',
      perm: a.perm,
      hint: a.hint,
      depth: depth + 1,
    }));
    const menuChildren = n.children ? decorate(n.children, depth + 1) : [];
    const children = [...menuChildren, ...actions];
    const ownPerms = [n.perm, ...(n.perms || [])].filter(Boolean);
    return {
      ...n,
      key: n.key,
      title: n.hidden ? `${n.title}（页签）` : n.title,
      kind: 'menu',
      isTop: depth === 0,
      depth,
      ownPerms,
      // 与后端 ALL_MENU_KEYS 对齐：只有未再分子菜单的节点是可绑定菜单 key
      bindable: menuChildren.length === 0,
      children: children.length ? children : undefined,
    };
  });
}
const displayMenuTree = computed(() => decorate(menuCatalog.value));

const bindableMenuKeys = computed(() => {
  const keys = new Set();
  const walk = (nodes) => {
    for (const n of nodes || []) {
      if (n.kind === 'menu' && n.bindable) keys.add(n.key);
      walk(n.children);
    }
  };
  walk(displayMenuTree.value);
  return keys;
});

function normalizedMenus(menus) {
  const list = bindableMenuKeys.value.size
    ? (menus || []).filter((key) => bindableMenuKeys.value.has(key))
    : [...(menus || [])];
  return [...new Set(list)];
}

/** 节点自身及其下所有可勾选项：可绑定菜单写入 menus，按钮/节点权限写入 perms */
function selectableOf(node) {
  const items = new Map();
  const add = (n) => {
    if (n.kind === 'action') {
      items.set(`perm:${n.perm}`, { type: 'perm', value: n.perm });
      return;
    }
    if (n.bindable) items.set(`menu:${n.key}`, { type: 'menu', value: n.key });
    for (const p of n.ownPerms || []) items.set(`perm:${p}`, { type: 'perm', value: p });
    for (const c of n.children || []) add(c);
  };
  add(node);
  return [...items.values()];
}

function nodeState(node) {
  const items = selectableOf(node);
  if (!items.length) return { selectable: false, checked: false, indeterminate: false };
  const hit = items.filter((it) => (it.type === 'menu'
    ? roleForm.menus.includes(it.value)
    : roleForm.perms.includes(it.value))).length;
  return {
    selectable: true,
    checked: hit === items.length,
    indeterminate: hit > 0 && hit < items.length,
  };
}

function toggleNode(node, checked) {
  const menus = new Set(roleForm.menus);
  const perms = new Set(roleForm.perms);
  for (const item of selectableOf(node)) {
    const set = item.type === 'menu' ? menus : perms;
    if (checked) set.add(item.value);
    else set.delete(item.value);
  }
  roleForm.menus = [...menus];
  roleForm.perms = [...perms];
}

async function loadRoles() {
  try {
    const [roleRes, menuRes] = await Promise.all([fetchRoles(), fetchMenuCatalog()]);
    roles.value = (roleRes && roleRes.roles) || [];
    allPerms.value = (roleRes && roleRes.all_perms) || [];
    menuCatalog.value = (menuRes && menuRes.catalog) || [];
  } catch (e) { ElMessage.error(e.message || '加载角色失败'); }
}

function openRole(r) {
  const savedMenus = r && Array.isArray(r.explicit_menus)
    ? r.explicit_menus
    : ((r && r.effective_menus) || []);
  Object.assign(roleForm, {
    name: r ? r.name : '',
    // all 角色的显式 perms 为空，但生效权限是全量；接口修复前先用 all_perms 兜底展示
    perms: r ? (r.all && allPerms.value.length ? allPerms.value.slice() : (r.perms || []).slice()) : [],
    menus: normalizedMenus(savedMenus),
    _edit: !!r,
  });
  roleDlg.value = true;
}

async function saveRole() {
  try {
    const op = roleForm._edit ? 'update' : 'create';
    const payload = {
      name: roleForm.name,
      perms: roleForm.perms,
      // 菜单/页签和按钮都在同一棵树里勾选，分别写入 menus 与 perms
      menus: normalizedMenus(roleForm.menus),
    };
    const r = await apiSaveRole(op, payload);
    if (r && r.ok === false) throw new Error(r.error || '保存失败');
    roleDlg.value = false;
    ElMessage.success('已保存');
    await loadRoles();
  } catch (e) { ElMessage.error(e.message || '保存失败'); }
}

async function delRole(r) {
  if (r.builtin || r.locked) { ElMessage.warning('内置/锁定角色不可删除'); return; }
  if (!(await app.confirmDialog({ message: `删除角色「${roleLabel(r.name)}」？` }))) return;
  try {
    const res = await apiSaveRole('delete', { name: r.name });
    if (res && res.ok === false) throw new Error(res.error || '删除失败');
    ElMessage.success('已删除');
    await loadRoles();
  } catch (e) { ElMessage.error(e.message || '删除失败'); }
}

onMounted(loadRoles);
</script>

<style scoped>
.adm { padding: var(--sp-20); }
.v-title { margin: 0 0 var(--sp-8); font-size: var(--el-font-size-extra-large); }
.hint { margin: 0 0 var(--sp-16); color: var(--el-text-color-secondary); font-size: var(--el-font-size-small); }
.adm-bar { display: flex; align-items: center; margin-bottom: var(--sp-12); }
.adm-bar .sp { flex: 1; }
.muted { color: var(--el-text-color-secondary); }
:deep(.el-dialog__body) { max-height: calc(100vh - 180px); overflow-y: auto; }
.role-section + .role-section { margin-top: var(--sp-4); }
.section-title { margin-bottom: var(--sp-12); font-weight: var(--fw-semibold); }
.menu-preview { margin-bottom: var(--sp-8); color: var(--el-text-color-secondary); font-size: var(--el-font-size-small); }
.tree-wrap { border: 1px solid var(--el-border-color-lighter); border-radius: var(--el-border-radius-base); padding: var(--sp-8) var(--sp-12); max-height: 340px; overflow: auto; }
.tree-node { display: flex; align-items: center; gap: var(--sp-6); }
.tree-label { flex: 1; }
.tree-node.is-top .tree-label { font-weight: var(--fw-semibold); }
.tree-check-placeholder { width: 14px; flex: none; }
.action-badge { flex: none; }
</style>
