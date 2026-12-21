<template>
  <div class="adm">
    <h1 class="v-title">账号管理</h1>

    <div class="adm-bar">
      <span class="sp" />
      <el-button v-perm="'admin:users'" type="primary" size="small" @click="openUser()"><el-icon><Plus /></el-icon> 新增用户</el-button>
    </div>
    <el-table :data="users" stripe border size="small">
      <el-table-column prop="username" label="用户名" width="160" />
      <el-table-column prop="name" label="姓名" width="120" />
      <el-table-column prop="phone" label="手机号" width="140" />
      <el-table-column prop="email" label="邮箱" min-width="180" show-overflow-tooltip />
      <el-table-column prop="role" label="角色" width="140" />
      <el-table-column label="状态" width="160">
        <template #default="{ row }">
          <el-tag v-if="row.disabled" size="small" type="info">已禁用</el-tag>
          <el-tag v-if="row.locked" size="small" type="warning">已锁定</el-tag>
          <el-tag v-if="row.must_change" size="small" type="danger">需改密</el-tag>
          <span v-if="!row.disabled && !row.locked && !row.must_change" class="muted">正常</span>
        </template>
      </el-table-column>
      <el-table-column prop="created_at" label="创建时间" min-width="160" />
      <el-table-column label="钉钉绑定" min-width="180">
        <template #default="{ row }">
          <span v-if="row.dingtalk_unionid" class="dt-id" :title="row.dingtalk_unionid">{{ row.dingtalk_unionid.slice(0, 14) }}…</span>
          <span v-else class="muted">未绑定</span>
        </template>
      </el-table-column>
      <el-table-column label="操作" width="330" fixed="right">
        <template #default="{ row }">
          <el-button v-perm="'admin:users'" size="small" @click="openUser(row)">编辑</el-button>
          <el-button v-perm="'admin:users'" size="small" @click="resetPw(row)">改密</el-button>
          <el-button v-if="row.dingtalk_unionid" v-perm="'admin:users'" size="small" type="danger" plain @click="openUnbind(row)">钉钉解绑</el-button>
          <el-button v-perm="'admin:users'" size="small" type="danger" @click="delUser(row)">删除</el-button>
        </template>
      </el-table-column>
    </el-table>

    <!-- 账号管理只保留解绑：绑定统一由用户在个人中心自助完成（已登录 + 钉钉授权双重验证）。 -->
    <el-dialog v-model="unbindDlg" :title="`钉钉解绑 · ${unbindForm.username}`" width="420px">
      <p class="bind-tip">
        确认解除该账号与钉钉的绑定？解绑后该用户将无法在钉钉内免登，需重新在个人中心自助绑定。
      </p>
      <template #footer>
        <el-button size="small" @click="unbindDlg = false">取消</el-button>
        <el-button v-perm="'admin:users'" size="small" type="danger" :loading="unbinding" @click="confirmUnbind">确认解绑</el-button>
      </template>
    </el-dialog>

    <el-dialog
      v-model="userDlg"
      :title="userForm._edit ? '编辑用户' : '新增用户'"
      width="600px"
      class="user-dialog"
      destroy-on-close
    >
      <el-form label-position="top" class="user-form">
        <div class="form-grid">
          <el-form-item label="姓名">
            <el-input v-model="userForm.name" placeholder="选填" maxlength="20" size="small" />
          </el-form-item>
          <el-form-item label="用户名">
            <el-input v-model="userForm.username" :disabled="!!userForm._edit" @input="onUsernameInput" size="small" />
            <div v-if="!userForm._edit" class="field-hint">输入中文姓名自动生成，也可手动修改</div>
          </el-form-item>
        </div>

        <div class="form-grid">
          <el-form-item v-if="!userForm._edit" label="密码">
            <el-input v-model="userForm.password" type="password" show-password size="small" @paste="onPasswordPaste" />
          </el-form-item>
          <el-form-item v-if="userForm._edit" label="账号状态">
            <div class="status-row">
              <el-switch v-model="userForm.disabled" size="small" />
              <span class="status-label">{{ userForm.disabled ? '已禁用' : '正常' }}</span>
            </div>
          </el-form-item>
          <el-form-item v-if="userForm._edit" label="强制双因子">
            <div class="status-row">
              <el-switch v-model="userForm.mfa_required" size="small" />
              <span class="status-label">{{ userForm.mfa_required ? '已要求' : '未要求' }}</span>
            </div>
            <div class="field-hint">要求后该账号必须绑定验证器 App 才能登录</div>
          </el-form-item>
          <el-form-item label="角色">
            <el-select v-model="userForm.role" class="w-full" size="small">
              <el-option v-for="r in roles" :key="r.name" :label="r.name" :value="r.name" />
            </el-select>
          </el-form-item>
        </div>
        <div v-if="!userForm._edit" class="pw-hint">{{ pwHint }}</div>

        <div class="form-section">联系方式<span class="form-section-note">选填</span></div>
        <div class="form-grid">
          <el-form-item label="手机号">
            <el-input v-model="userForm.phone" placeholder="11 位手机号" maxlength="11" size="small" />
          </el-form-item>
          <el-form-item label="邮箱">
            <el-input v-model="userForm.email" placeholder="name@example.com" maxlength="64" size="small" />
          </el-form-item>
        </div>
      </el-form>
      <template #footer>
        <el-button size="small" @click="userDlg = false">取消</el-button>
        <el-button v-perm="'admin:users'" type="primary" size="small" @click="saveUser">保存</el-button>
      </template>
    </el-dialog>
  </div>
</template>

<script setup>
import { computed, onMounted, reactive, ref, watch } from 'vue';
import { Plus } from '@element-plus/icons-vue';
import { useAppStore } from '@shared/stores/app.js';
import {
  fetchUsers, createUser, updateUser, resetUserPw, deleteUser,
  fetchRoles, fetchPolicy,
} from '@shared/api/dashboards.js';
import { dingtalkUnbind } from '@shared/api/auth.js';
import { nameToUsername } from '../../utils/username.js';

// 后端校验失败返回 HTTP 200 + { ok:false, error }，request() 只判 HTTP 状态，
// 这里统一拆包，避免「提示已保存但用户没加上」这类静默失败。
function unwrap(r) {
  if (r && r.ok === false) throw new Error(r.error || '操作失败');
  return r;
}

const app = useAppStore();
const users = ref([]);
const roles = ref([]);
const policy = ref(null);
const pwHint = computed(() => {
  const p = policy.value || {};
  const parts = [`${p.min_length ?? 8}–${p.max_length ?? 64} 位`];
  if (p.require_upper) parts.push('大写字母');
  if (p.require_lower) parts.push('小写字母');
  if (p.require_digit) parts.push('数字');
  if (p.require_symbol) parts.push('符号');
  if (p.breach_check) parts.push('非常见弱口令');
  return '密码要求：' + parts.join('、');
});
const userDlg = ref(false);
const userForm = reactive({ username: '', password: '', role: '', name: '', phone: '', email: '', disabled: false, mfa_required: false, _edit: false });
// 用户名一旦被用户手动改动，后续姓名变化不再覆盖，保证手动修改始终有效。
const usernameManuallyEdited = ref(false);

// 新增用户时，姓名输入实时生成拼音用户名；编辑模式下用户名字段只读，不参与生成。
watch(() => userForm.name, (name) => {
  if (userForm._edit || usernameManuallyEdited.value) return;
  userForm.username = nameToUsername(name);
});

// 仅由 el-input 的真实用户输入触发；程序化回填 v-model 不会派发 input 事件。
function onUsernameInput() {
  usernameManuallyEdited.value = true;
}

// 密码策略 allow_paste=false 时禁用密码框粘贴（管理员建号/改密场景）。
function onPasswordPaste(e) {
  if (policy.value && policy.value.allow_paste === false) {
    e.preventDefault();
    ElMessage.warning('系统密码策略不允许粘贴');
  }
}

// 钉钉解绑：管理员仅保留解绑权限，绑定由用户在个人中心自助完成。
const unbindDlg = ref(false);
const unbinding = ref(false);
const unbindForm = reactive({ username: '' });

function openUnbind(row) {
  unbindForm.username = row.username;
  unbindDlg.value = true;
}

async function confirmUnbind() {
  if (unbinding.value) return;
  unbinding.value = true;
  try {
    unwrap(await dingtalkUnbind(unbindForm.username));
    ElMessage.success('已解除绑定');
    unbindDlg.value = false;
    await loadUsers();
  } catch (e) { ElMessage.error(e.message || '解绑失败'); }
  finally { unbinding.value = false; }
}

async function loadUsers() {
  try { const r = unwrap(await fetchUsers()); users.value = (r && r.users) || []; } catch (e) { ElMessage.error(e.message || '加载用户失败'); }
}
async function loadRoles() {
  try {
    const r = unwrap(await fetchRoles());
    roles.value = (r && r.roles) || [];
  } catch (e) { ElMessage.error(e.message || '加载角色失败'); }
}
async function loadPolicy() {
  try { policy.value = (unwrap(await fetchPolicy()) || {}).policy || null; } catch { /* 策略仅用于展示，取不到不阻断页面 */ }
}
function openUser(u) {
  Object.assign(userForm, u
    ? { username: u.username, password: '', role: u.role, name: u.name || '', phone: u.phone || '', email: u.email || '', disabled: !!u.disabled, mfa_required: !!u.mfa_required, _edit: true }
    : { username: '', password: '', role: roles.value[0] ? roles.value[0].name : '', name: '', phone: '', email: '', disabled: false, mfa_required: false, _edit: false });
  usernameManuallyEdited.value = false;
  userDlg.value = true;
}
async function saveUser() {
  try {
    if (userForm._edit) {
      unwrap(await updateUser({ username: userForm.username, role: userForm.role, disabled: userForm.disabled, name: userForm.name, phone: userForm.phone, email: userForm.email, mfa_required: !!userForm.mfa_required }));
    } else {
      unwrap(await createUser({ username: userForm.username, password: userForm.password, role: userForm.role, name: userForm.name, phone: userForm.phone, email: userForm.email }));
    }
    userDlg.value = false;
    ElMessage.success('已保存');
    await loadUsers();
  } catch (e) { ElMessage.error(e.message || '保存失败'); }
}
async function resetPw(u) {
  const np = prompt('为 ' + u.username + ' 设置新密码');
  if (!np) return;
  try { unwrap(await resetUserPw({ username: u.username, password: np })); ElMessage.success('已重置密码'); }
  catch (e) { ElMessage.error(e.message || '重置失败'); }
}
async function delUser(u) {
  if (!(await app.confirmDialog({ message: `删除用户「${u.username}」？` }))) return;
  try { unwrap(await deleteUser(u.username)); ElMessage.success('已删除'); await loadUsers(); }
  catch (e) { ElMessage.error(e.message || '删除失败'); }
}
onMounted(() => { loadUsers(); loadRoles(); loadPolicy(); });
</script>

<style scoped>
.adm { padding: var(--sp-20); }
.v-title { margin: 0 0 var(--sp-16); font-size: var(--el-font-size-extra-large); }
.adm-bar { display: flex; align-items: center; margin-bottom: var(--sp-12); }
.adm-bar .sp { flex: 1; }
.muted { color: var(--el-text-color-secondary); }
.dt-id { font-family: var(--font-mono, monospace); font-size: 12px; color: var(--el-text-color-primary); word-break: break-all; }
.pw-hint { margin: calc(var(--sp-8) * -1) 0 var(--sp-16); font-size: var(--el-font-size-small); line-height: var(--lh-normal); color: var(--el-text-color-secondary); }
.bind-tip { margin: 0 0 var(--sp-16); color: var(--el-text-color-secondary); line-height: 1.6; }

/* 账号弹窗：两列栅格 + 顶置标签 + 分区标题，紧凑且层级清晰。 */
.user-dialog { max-width: calc(100vw - var(--sp-32)); }
.user-form :deep(.el-form-item) { margin-bottom: var(--sp-16); }
.user-form :deep(.el-form-item__label) {
  padding-bottom: var(--sp-6);
  line-height: var(--lh-normal);
  font-weight: var(--fw-semibold);
  color: var(--el-text-color-regular);
}
.form-grid { display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); column-gap: var(--sp-16); }
.w-full { width: 100%; }
.field-hint {
  margin-top: var(--sp-6);
  font-size: var(--el-font-size-small);
  line-height: var(--lh-normal);
  color: var(--el-text-color-secondary);
}
.form-section {
  display: flex;
  align-items: center;
  gap: var(--sp-8);
  margin: var(--sp-8) 0 var(--sp-16);
  font-weight: var(--fw-semibold);
  color: var(--el-text-color-primary);
}
.form-section::after { content: ''; flex: 1; height: 1px; background: var(--el-border-color-lighter); }
.form-section-note { font-weight: 400; font-size: var(--el-font-size-small); color: var(--el-text-color-placeholder); }
.status-row { display: flex; align-items: center; gap: var(--sp-8); height: 24px; }
.status-label { font-size: var(--el-font-size-small); color: var(--el-text-color-secondary); }
@media (max-width: 640px) { .form-grid { grid-template-columns: 1fr; } }
</style>
