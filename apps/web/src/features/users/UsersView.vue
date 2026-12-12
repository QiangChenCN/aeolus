<template>
  <div class="adm">
    <h1 class="v-title">账号管理</h1>

    <div class="adm-bar">
      <span class="sp" />
      <el-button type="primary" size="small" @click="openUser()"><el-icon><Plus /></el-icon> 新增用户</el-button>
    </div>
    <el-table :data="users" stripe border>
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
          <el-button size="small" @click="openUser(row)">编辑</el-button>
          <el-button size="small" @click="resetPw(row)">改密</el-button>
          <el-button size="small" @click="openBind(row)">钉钉绑定</el-button>
          <el-button size="small" type="danger" @click="delUser(row)">删除</el-button>
        </template>
      </el-table-column>
    </el-table>

    <el-dialog v-model="bindDlg" :title="`钉钉绑定 · ${bindForm.username}`" width="540px">
      <p class="bind-tip">
        生成一次性链接并发送给用户。用户在钉钉内打开链接授权后，系统会自动把当前钉钉身份绑定到该账号，无需填写 unionid。
      </p>

      <div class="bind-status">
        <span class="muted">当前状态</span>
        <el-tag v-if="bindForm.current" type="success" size="small">已绑定</el-tag>
        <el-tag v-else type="info" size="small">未绑定</el-tag>
      </div>

      <div class="bind-link">
        <div class="bind-link-label">一次性绑定链接（10 分钟有效，仅可使用一次）</div>
        <el-input v-model="bindLink" readonly placeholder="点击「发起绑定」生成链接" />
        <div class="bind-actions">
          <el-button type="primary" :loading="bindLoading" @click="generateBindLink">
            {{ bindLink ? '重新生成' : '发起绑定' }}
          </el-button>
          <el-button :disabled="!bindLink" @click="copyBindLink">复制绑定链接</el-button>
        </div>
      </div>

      <template #footer>
        <el-button :disabled="!bindForm.current" type="danger" plain @click="unbind">解除绑定</el-button>
        <el-button @click="bindDlg = false">关闭</el-button>
      </template>
    </el-dialog>

    <el-dialog v-model="userDlg" :title="userForm.username ? '编辑用户' : '新增用户'" width="420px">
      <el-form label-width="80px">
        <el-form-item label="用户名"><el-input v-model="userForm.username" :disabled="!!userForm._edit" /></el-form-item>
        <el-form-item v-if="!userForm._edit" label="密码">
          <el-input v-model="userForm.password" type="password" show-password />
          <div class="pw-hint">{{ pwHint }}</div>
        </el-form-item>
        <el-form-item label="角色">
          <el-select v-model="userForm.role">
            <el-option v-for="r in roles" :key="r.name" :label="r.name" :value="r.name" />
          </el-select>
        </el-form-item>
        <el-form-item label="姓名"><el-input v-model="userForm.name" placeholder="选填" maxlength="20" /></el-form-item>
        <el-form-item label="手机号"><el-input v-model="userForm.phone" placeholder="选填，11 位手机号" maxlength="11" /></el-form-item>
        <el-form-item label="邮箱"><el-input v-model="userForm.email" placeholder="选填" maxlength="64" /></el-form-item>
        <el-form-item v-if="userForm._edit" label="禁用"><el-switch v-model="userForm.disabled" /></el-form-item>
      </el-form>
      <template #footer>
        <el-button @click="userDlg = false">取消</el-button>
        <el-button type="primary" @click="saveUser">保存</el-button>
      </template>
    </el-dialog>
  </div>
</template>

<script setup>
import { computed, onMounted, reactive, ref } from 'vue';
import { Plus } from '@element-plus/icons-vue';
import { useAppStore } from '@shared/stores/app.js';
import {
  fetchUsers, createUser, updateUser, resetUserPw, deleteUser,
  fetchRoles, fetchPolicy,
} from '@shared/api/dashboards.js';
import { createDingtalkBindTicket, dingtalkUnbind } from '@shared/api/auth.js';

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
const userForm = reactive({ username: '', password: '', role: '', name: '', phone: '', email: '', disabled: false, _edit: false });

// 钉钉绑定：管理员只生成一次性链接，unionid 由钉钉授权后服务端自行获取
const bindDlg = ref(false);
const bindLoading = ref(false);
const bindForm = reactive({ username: '', current: '' });
const bindLink = ref('');

function openBind(row) {
  bindForm.username = row.username;
  bindForm.current = row.dingtalk_unionid || '';
  bindLink.value = '';
  bindDlg.value = true;
  generateBindLink();
}

async function generateBindLink() {
  bindLoading.value = true;
  try {
    const r = await createDingtalkBindTicket(bindForm.username);
    if (!r || !r.ticket) throw new Error((r && r.error) || '生成绑定链接失败');
    bindLink.value = `${window.location.origin}/login?dtBindTicket=${encodeURIComponent(r.ticket)}`;
    ElMessage.success('绑定链接已生成，请在钉钉内打开');
  } catch (e) { ElMessage.error(e.message || '生成绑定链接失败'); }
  finally { bindLoading.value = false; }
}

async function copyBindLink() {
  if (!bindLink.value) return;
  try {
    await navigator.clipboard.writeText(bindLink.value);
    ElMessage.success('已复制，请发送给用户在钉钉内打开');
  } catch {
    ElMessage.warning('复制失败，请手动选择链接复制');
  }
}

async function unbind() {
  try {
    unwrap(await dingtalkUnbind(bindForm.username));
    ElMessage.success('已解除绑定');
    bindDlg.value = false;
    await loadUsers();
  } catch (e) { ElMessage.error(e.message || '解绑失败'); }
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
    ? { username: u.username, password: '', role: u.role, name: u.name || '', phone: u.phone || '', email: u.email || '', disabled: !!u.disabled, _edit: true }
    : { username: '', password: '', role: roles.value[0] ? roles.value[0].name : '', name: '', phone: '', email: '', disabled: false, _edit: false });
  userDlg.value = true;
}
async function saveUser() {
  try {
    if (userForm._edit) {
      unwrap(await updateUser({ username: userForm.username, role: userForm.role, disabled: userForm.disabled, name: userForm.name, phone: userForm.phone, email: userForm.email }));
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
.pw-hint { font-size: 12px; line-height: 1.5; color: var(--el-text-color-secondary); }
.bind-tip { margin: 0 0 var(--sp-16); color: var(--el-text-color-secondary); line-height: 1.6; }
.bind-status { display: flex; align-items: center; gap: 8px; margin-bottom: var(--sp-16); }
.bind-link { padding: 12px; border: 1px solid var(--el-border-color-lighter); border-radius: 8px; background: var(--el-fill-color-blank); }
.bind-link-label { margin-bottom: 8px; color: var(--el-text-color-regular); font-size: 13px; font-weight: 600; }
.bind-actions { display: flex; gap: 8px; margin-top: 10px; }
</style>
