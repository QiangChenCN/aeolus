<template>
  <div class="ads">
    <div class="ads-bar">
      <h1 class="v-title">展示站点设置</h1>
      <span class="sp" />
      <span v-if="loaded" class="ads-count">已选 {{ selected.length }} / {{ options.length }}</span>
      <el-button
        type="primary" :loading="saving" :disabled="!dirty || !selected.length"
        @click="save"
      >保存设置</el-button>
    </div>

    <el-card class="ads-card" shadow="never">
      <template #header>
        <div class="ads-head">
          <span class="ads-card-h">实时监控展示站点</span>
          <span class="sp" />
          <el-button size="small" :disabled="!options.length || loading" @click="selectAll">全选</el-button>
        </div>
      </template>

      <el-table
        :data="options" v-loading="loading" row-key="id"
        max-height="520" class="ads-table"
        empty-text="未获取到可选站点，请稍后重试或检查取数服务"
      >
        <el-table-column label="展示" width="76" align="center">
          <template #default="{ row }">
            <el-checkbox
              :model-value="selected.includes(row.id)"
              @change="(v) => toggle(row.id, !!v)"
            />
          </template>
        </el-table-column>
        <el-table-column prop="name" label="站点名称" min-width="220" show-overflow-tooltip />
        <el-table-column prop="id" label="站点ID" min-width="180" show-overflow-tooltip />
      </el-table>

      <div class="ads-foot">
        <span v-if="dirty && selected.length" class="ads-dirty">有未保存的修改</span>
        <span v-else-if="!selected.length && options.length" class="ads-warn">至少保留一个站点；未配置时实时监控默认展示全部站点。</span>
      </div>
    </el-card>
  </div>
</template>

<script setup>
import { computed, onMounted, ref } from 'vue';
import { ElMessage } from 'element-plus';

import { fetchAssessmentTeams, saveAssessmentTeams } from '@shared/api/dashboards.js';

const loading = ref(true);
const saving = ref(false);
const loaded = ref(false);
const options = ref([]);
const selected = ref([]);
const baseline = ref([]);

const asId = (v) => String(v);
const dirty = computed(() => {
  const a = [...selected.value].sort();
  const b = [...baseline.value].sort();
  return a.length !== b.length || a.some((id, i) => id !== b[i]);
});

async function load() {
  loading.value = true;
  try {
    const res = await fetchAssessmentTeams();
    if (!res || res.ok === false) throw new Error(res?.error || '站点配置加载失败');
    options.value = (res.all || [])
      .map((t) => ({ id: asId(t.id), name: String(t.name || t.id) }))
      .filter((t) => t.id);
    const allowed = new Set(options.value.map((t) => t.id));
    selected.value = (res.teams || []).map(asId).filter((id) => allowed.has(id));
    baseline.value = [...selected.value];
    loaded.value = true;
  } catch (e) {
    ElMessage.error(e?.message || '站点配置加载失败');
  } finally {
    loading.value = false;
  }
}

function toggle(id, checked) {
  const next = new Set(selected.value);
  if (checked) next.add(id);
  else next.delete(id);
  selected.value = options.value.map((t) => t.id).filter((x) => next.has(x));
}

function selectAll() {
  selected.value = options.value.map((t) => t.id);
}

async function save() {
  if (!selected.value.length) {
    ElMessage.warning('至少保留一个站点');
    return;
  }
  saving.value = true;
  try {
    const res = await saveAssessmentTeams([...selected.value]);
    if (!res || res.ok === false) throw new Error(res?.error || '保存失败');
    selected.value = (res.teams || selected.value).map(asId);
    baseline.value = [...selected.value];
    ElMessage.success('展示站点已保存');
  } catch (e) {
    ElMessage.error(e?.message || '保存失败');
  } finally {
    saving.value = false;
  }
}

onMounted(load);
</script>

<style scoped>
.ads { padding: var(--sp-20); display: flex; flex-direction: column; gap: var(--sp-12); }
.ads-bar { display: flex; align-items: center; gap: var(--sp-12); flex-wrap: wrap; }
.v-title { margin: 0; }
.sp { flex: 1; }
.ads-count { color: var(--el-text-color-regular); font-size: var(--el-font-size-small); }
.ads-card { flex: 1; }
.ads-head { display: flex; align-items: center; gap: var(--sp-8); }
.ads-card-h { font-weight: 600; }
.ads-table { width: 100%; }
.ads-foot { margin-top: var(--sp-12); font-size: var(--el-font-size-small); }
.ads-warn, .ads-dirty { color: var(--el-text-color-secondary); }
.ads-warn { color: var(--el-color-warning); }
.ads-dirty { color: var(--el-color-primary); }
</style>
