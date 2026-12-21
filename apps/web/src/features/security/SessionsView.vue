<template>
  <div class="adm">
    <h1 class="v-title">在线会话</h1>
    <p class="page-hint">展示当前所有有效登录会话（账号密码登录与钉钉免登）。强制下线会立即吊销该会话令牌，用户需重新登录。</p>

    <div class="adm-bar">
      <el-input v-model="keyword" placeholder="按用户名或 IP 过滤" clearable size="small" class="filter" />
      <span class="sp" />
      <el-button size="small" :loading="loading" @click="load">刷新</el-button>
    </div>

    <el-table :data="filtered" stripe border size="small" v-loading="loading">
      <el-table-column prop="user" label="用户" width="140" />
      <el-table-column prop="role" label="角色" width="120" />
      <el-table-column prop="ip" label="来源 IP" width="160">
        <template #default="{ row }">{{ row.ip || '-' }}</template>
      </el-table-column>
      <el-table-column label="类型" width="110">
        <template #default="{ row }">
          <el-tag size="small" :type="row.kind === 'apikey' ? 'warning' : 'info'">
            {{ row.kind === 'apikey' ? 'API Key' : '账号登录' }}
          </el-tag>
        </template>
      </el-table-column>
      <el-table-column prop="issued_at" label="登录时间" min-width="170">
        <template #default="{ row }">{{ fmtTime(row.issued_at) }}</template>
      </el-table-column>
      <el-table-column label="空闲过期" min-width="170">
        <template #default="{ row }">{{ fmtTime(row.idle_expires_at) }}</template>
      </el-table-column>
      <el-table-column label="绝对过期" min-width="170">
        <template #default="{ row }">{{ fmtTime(row.absolute_expires_at) }}</template>
      </el-table-column>
      <el-table-column prop="fp" label="会话指纹" width="120" />
      <el-table-column label="操作" width="110" fixed="right">
        <template #default="{ row }">
          <el-button v-perm="'admin:policy'" size="small" type="danger" plain @click="revoke(row)">强制下线</el-button>
        </template>
      </el-table-column>
    </el-table>
  </div>
</template>

<script setup>
import { computed, onMounted, ref } from 'vue';
import { useAppStore } from '@shared/stores/app.js';
import { fetchSessions, revokeSession } from '@shared/api/dashboards.js';

function unwrap(r) {
  if (r && r.ok === false) throw new Error(r.error || '操作失败');
  return r;
}

const app = useAppStore();
const sessions = ref([]);
const loading = ref(false);
const keyword = ref('');

const filtered = computed(() => {
  const kw = keyword.value.trim().toLowerCase();
  if (!kw) return sessions.value;
  return sessions.value.filter(
    (s) => String(s.user || '').toLowerCase().includes(kw) || String(s.ip || '').toLowerCase().includes(kw),
  );
});

function fmtTime(v) {
  if (!v) return '-';
  const d = new Date(v);
  return Number.isNaN(d.getTime()) ? '-' : d.toLocaleString('zh-CN', { hour12: false });
}

async function load() {
  loading.value = true;
  try {
    const r = unwrap(await fetchSessions());
    sessions.value = (r && r.sessions) || [];
  } catch (e) {
    ElMessage.error(e.message || '加载在线会话失败');
  } finally {
    loading.value = false;
  }
}

async function revoke(row) {
  if (!(await app.confirmDialog({ message: `强制下线「${row.user}」的该会话？` }))) return;
  try {
    unwrap(await revokeSession(row.fp));
    ElMessage.success('已强制下线');
    await load();
  } catch (e) {
    ElMessage.error(e.message || '强制下线失败');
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
.filter { width: 240px; }
</style>
