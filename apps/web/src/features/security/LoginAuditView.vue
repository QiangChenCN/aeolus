<template>
  <div class="adm">
    <h1 class="v-title">登录审计</h1>
    <p class="page-hint">记录登录成功 / 失败、账号锁定、登出与账号管理变更（含客户端 IP）。与「操作日志 → 权限决策」互补。</p>

    <div class="adm-bar">
      <el-input v-model="username" placeholder="按用户名过滤" clearable size="small" class="filter" />
      <el-select v-model="action" placeholder="全部动作" clearable size="small" class="filter">
        <el-option v-for="a in ACTION_OPTIONS" :key="a.value" :label="a.label" :value="a.value" />
      </el-select>
      <el-select v-model="result" placeholder="全部结果" clearable size="small" class="filter-sm">
        <el-option label="成功" value="ok" />
        <el-option label="失败" value="fail" />
      </el-select>
      <span class="sp" />
      <el-button size="small" :loading="loading" @click="load">刷新</el-button>
    </div>

    <el-table :data="rows" stripe border size="small" v-loading="loading">
      <el-table-column prop="ts" label="时间" min-width="170">
        <template #default="{ row }">{{ fmtTime(row.ts || row.created_at) }}</template>
      </el-table-column>
      <el-table-column prop="username" label="用户" width="130">
        <template #default="{ row }">{{ row.username || row.user || '-' }}</template>
      </el-table-column>
      <el-table-column prop="action" label="动作" width="170">
        <template #default="{ row }">
          <el-tag size="small" :type="actionType(row.action)">{{ actionLabel(row.action) }}</el-tag>
        </template>
      </el-table-column>
      <el-table-column label="结果" width="90">
        <template #default="{ row }">
          <el-tag size="small" :type="row.ok ? 'success' : 'danger'">{{ row.ok ? '成功' : '失败' }}</el-tag>
        </template>
      </el-table-column>
      <el-table-column prop="ip" label="来源 IP" width="150">
        <template #default="{ row }">{{ row.ip || '-' }}</template>
      </el-table-column>
      <el-table-column prop="role" label="角色" width="110">
        <template #default="{ row }">{{ row.role && row.role !== '-' ? row.role : '-' }}</template>
      </el-table-column>
      <el-table-column label="接口" min-width="180" show-overflow-tooltip>
        <template #default="{ row }">{{ row.method ? `${row.method} ${row.path || ''}` : '-' }}</template>
      </el-table-column>
      <el-table-column prop="reason" label="说明" min-width="200" show-overflow-tooltip>
        <template #default="{ row }">{{ row.reason || '-' }}</template>
      </el-table-column>
    </el-table>
  </div>
</template>

<script setup>
import { onMounted, ref } from 'vue';
import { fetchLoginAudit } from '@shared/api/dashboards.js';

function unwrap(r) {
  if (r && r.ok === false) throw new Error(r.error || '操作失败');
  return r;
}

const ACTION_OPTIONS = [
  { value: 'login', label: '登录' },
  { value: 'login-dingtalk', label: '钉钉免登' },
  { value: 'logout', label: '登出' },
  { value: 'user:', label: '账号管理' },
  { value: 'role.', label: '角色变更' },
  { value: 'session.', label: '会话管理' },
];

const rows = ref([]);
const loading = ref(false);
const username = ref('');
const action = ref('');
const result = ref('');

function fmtTime(v) {
  if (!v) return '-';
  const d = new Date(v);
  return Number.isNaN(d.getTime()) ? String(v) : d.toLocaleString('zh-CN', { hour12: false });
}

function actionLabel(a) {
  const hit = ACTION_OPTIONS.find((o) => String(a || '').startsWith(o.value));
  return hit ? hit.label : String(a || '-');
}

function actionType(a) {
  if (String(a || '').startsWith('login')) return 'primary';
  if (String(a || '').startsWith('logout')) return 'info';
  return 'warning';
}

async function load() {
  loading.value = true;
  try {
    const r = unwrap(await fetchLoginAudit({
      limit: 200,
      username: username.value.trim() || undefined,
      action: action.value || undefined,
      ok: result.value ? result.value === 'ok' : undefined,
    }));
    rows.value = (r && r.rows) || [];
  } catch (e) {
    ElMessage.error(e.message || '加载登录审计失败');
  } finally {
    loading.value = false;
  }
}

onMounted(load);
</script>

<style scoped>
.adm { padding: var(--sp-20); }
.v-title { margin: 0 0 var(--sp-16); font-size: var(--el-font-size-extra-large); }
.page-hint { margin: 0 0 var(--sp-16); color: var(--el-text-color-secondary); line-height: var(--lh-relaxed); font-size: var(--el-font-size-small); }
.adm-bar { display: flex; align-items: center; gap: var(--sp-8); margin-bottom: var(--sp-12); }
.adm-bar .sp { flex: 1; }
.filter { width: 200px; }
.filter-sm { width: 120px; }
</style>
