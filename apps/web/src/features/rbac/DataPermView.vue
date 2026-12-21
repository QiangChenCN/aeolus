<template>
  <div class="adm">
    <h1 class="v-title">数据权限</h1>
    <p class="page-hint">
      数据权限决定「某个账号能看哪些站点的数据」，与角色权限（能不能看报表）正交：
      角色给的是功能入口，数据权限给的是行级范围。未配置规则的账号默认可见全部站点。
    </p>

    <div class="adm-bar">
      <el-input v-model="keyword" placeholder="按用户名/姓名过滤" clearable size="small" class="filter" />
      <span class="sp" />
      <span class="meta">站点 {{ teams.length }} 个 · 未归属 {{ ungrouped.length }} 个</span>
      <el-button size="small" :loading="loading" @click="load">刷新</el-button>
    </div>

    <el-table :data="rows" stripe border size="small" v-loading="loading">
      <el-table-column prop="username" label="用户" width="150" />
      <el-table-column prop="name" label="姓名" width="110">
        <template #default="{ row }">{{ row.name || '-' }}</template>
      </el-table-column>
      <el-table-column prop="role" label="角色" width="110" />
      <el-table-column label="可见范围" width="130">
        <template #default="{ row }">
          <el-tag size="small" :type="row.scope === 'all' ? 'success' : 'warning'">{{ SCOPE_LABEL[row.scope] || row.scope }}</el-tag>
        </template>
      </el-table-column>
      <el-table-column label="明细" min-width="260" show-overflow-tooltip>
        <template #default="{ row }">{{ row.detail }}</template>
      </el-table-column>
      <el-table-column label="新站点" width="90">
        <template #default="{ row }">{{ row.inherit_new ? '自动纳入' : '不纳入' }}</template>
      </el-table-column>
      <el-table-column label="操作" width="150" fixed="right">
        <template #default="{ row }">
          <el-button v-perm="'admin:data-perm'" size="small" @click="openRule(row)">配置</el-button>
          <el-button v-if="row.hasRule" v-perm="'admin:data-perm'" size="small" type="danger" plain @click="clearRule(row)">清除</el-button>
        </template>
      </el-table-column>
    </el-table>

    <el-dialog v-model="dlg" :title="`数据权限 · ${form.username}`" width="640px" destroy-on-close>
      <el-form label-width="100px" class="dp-form">
        <el-form-item label="可见范围">
          <el-radio-group v-model="form.scope">
            <el-radio value="all">全部站点</el-radio>
            <el-radio value="teams">指定站点</el-radio>
            <el-radio value="cities">指定城市</el-radio>
            <el-radio value="business_lines">指定业务线</el-radio>
          </el-radio-group>
        </el-form-item>

        <el-form-item v-if="form.scope === 'teams'" label="站点">
          <el-select
            v-model="form.teams" multiple filterable collapse-tags collapse-tags-tooltip
            class="w-full" placeholder="选择可见站点（留空表示该维度下无数据）"
          >
            <el-option v-for="t in teams" :key="t.id" :label="teamLabel(t)" :value="t.id" />
          </el-select>
        </el-form-item>

        <el-form-item v-if="form.scope === 'cities'" label="城市">
          <el-select
            v-model="form.cities" multiple filterable collapse-tags collapse-tags-tooltip
            class="w-full" placeholder="选择可见城市"
          >
            <el-option v-for="c in cities" :key="c" :label="c" :value="c" />
          </el-select>
        </el-form-item>

        <el-form-item v-if="form.scope === 'business_lines'" label="业务线">
          <el-select
            v-model="form.business_lines" multiple filterable collapse-tags collapse-tags-tooltip
            class="w-full" placeholder="选择可见业务线"
          >
            <el-option v-for="b in businessLines" :key="b" :label="b" :value="b" />
          </el-select>
        </el-form-item>

        <el-form-item label="新站点">
          <el-switch v-model="form.inherit_new" size="small" />
          <span class="field-hint">新建站点自动纳入该账号的可见范围</span>
        </el-form-item>
      </el-form>
      <template #footer>
        <el-button size="small" @click="dlg = false">取消</el-button>
        <el-button v-perm="'admin:data-perm'" type="primary" size="small" :loading="saving" @click="save">保存</el-button>
      </template>
    </el-dialog>
  </div>
</template>

<script setup>
import { computed, onMounted, reactive, ref } from 'vue';
import { useAppStore } from '@shared/stores/app.js';
import { fetchDataPerms, saveDataPerm, deleteDataPerm } from '@shared/api/dashboards.js';

function unwrap(r) {
  if (r && r.ok === false) throw new Error(r.error || '操作失败');
  return r;
}

const SCOPE_LABEL = {
  all: '全部站点',
  teams: '指定站点',
  cities: '指定城市',
  business_lines: '指定业务线',
};

const app = useAppStore();
const loading = ref(false);
const saving = ref(false);
const keyword = ref('');
const users = ref([]);
const rules = ref({});
const teams = ref([]);
const ungrouped = ref([]);
const cities = ref([]);
const businessLines = ref([]);
const dlg = ref(false);
const form = reactive({ username: '', scope: 'all', teams: [], cities: [], business_lines: [], inherit_new: false });

const teamName = computed(() => {
  const m = new Map();
  for (const t of teams.value) m.set(String(t.id), String(t.name || t.id));
  return m;
});
const teamLabel = (t) => (t.name && t.name !== t.id ? `${t.name}（${t.id}）` : String(t.id));

function detailOf(scope, rule) {
  if (scope === 'all') return '全部站点';
  const names = (scope === 'teams')
    ? (rule.teams || []).map((id) => teamName.value.get(String(id)) || String(id))
    : (scope === 'cities' ? rule.cities || [] : rule.business_lines || []);
  if (!names.length) return '（未选择，视为无可见数据）';
  const head = names.slice(0, 5).join('、');
  return names.length > 5 ? `${head} 等 ${names.length} 项` : head;
}

/** 每个账号一行：未配置规则的按默认口径（全部站点）展示，并标记 hasRule=false。 */
const rows = computed(() => {
  const kw = keyword.value.trim().toLowerCase();
  return users.value
    .filter((u) => !kw
      || String(u.username || '').toLowerCase().includes(kw)
      || String(u.name || '').toLowerCase().includes(kw))
    .map((u) => {
      const rule = rules.value[u.username];
      const scope = rule ? rule.scope || 'all' : 'all';
      return {
        username: u.username,
        name: u.name || '',
        role: u.role || '',
        scope,
        detail: detailOf(scope, rule || {}),
        inherit_new: !!(rule && rule.inherit_new),
        hasRule: !!rule,
      };
    });
});

async function load() {
  loading.value = true;
  try {
    const r = unwrap(await fetchDataPerms()) || {};
    users.value = r.users || [];
    rules.value = r.rules || {};
    teams.value = r.all_teams || [];
    ungrouped.value = r.ungrouped || [];
    cities.value = r.cities || [];
    businessLines.value = r.business_lines || [];
  } catch (e) {
    ElMessage.error(e.message || '加载数据权限失败');
  } finally {
    loading.value = false;
  }
}

function openRule(row) {
  const rule = rules.value[row.username] || {};
  Object.assign(form, {
    username: row.username,
    scope: rule.scope || 'all',
    teams: [...(rule.teams || [])],
    cities: [...(rule.cities || [])],
    business_lines: [...(rule.business_lines || [])],
    inherit_new: !!rule.inherit_new,
  });
  dlg.value = true;
}

async function save() {
  if (saving.value) return;
  saving.value = true;
  try {
    unwrap(await saveDataPerm({
      username: form.username,
      scope: form.scope,
      teams: form.scope === 'teams' ? form.teams : [],
      cities: form.scope === 'cities' ? form.cities : [],
      business_lines: form.scope === 'business_lines' ? form.business_lines : [],
      inherit_new: form.inherit_new,
    }));
    dlg.value = false;
    ElMessage.success('已保存数据权限');
    await load();
  } catch (e) {
    ElMessage.error(e.message || '保存失败');
  } finally {
    saving.value = false;
  }
}

async function clearRule(row) {
  if (!(await app.confirmDialog({ message: `清除「${row.username}」的数据权限规则？清除后该账号可见全部站点。` }))) return;
  try {
    unwrap(await deleteDataPerm(row.username));
    ElMessage.success('已清除');
    await load();
  } catch (e) {
    ElMessage.error(e.message || '清除失败');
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
.meta { color: var(--el-text-color-secondary); font-size: var(--el-font-size-small); }
.dp-form :deep(.el-form-item) { margin-bottom: var(--sp-16); }
.w-full { width: 100%; }
.field-hint { margin-left: var(--sp-8); font-size: var(--el-font-size-small); color: var(--el-text-color-secondary); }
</style>
