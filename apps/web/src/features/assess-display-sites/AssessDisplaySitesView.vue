<template>
  <div class="as-page as-ads">
    <AssessPageHeader
      title="展示站点设置"
      hide-month
      :saving="saving"
      :saved="savedInfo"
      @save="save"
    >
      <template #lead>
        <span class="as-header__hint">控制「实时监控」看板展示的站点范围；未配置时默认展示全部站点</span>
      </template>
      <template #meta>
        <span v-if="sourceLabel" class="as-meta">站点目录：{{ sourceLabel }}</span>
        <span v-if="loaded" class="as-pill as-pill--info">已选 {{ selected.length }} / {{ options.length }}</span>
      </template>
    </AssessPageHeader>

    <div class="as-ads-layout">
      <!-- 左：站点目录（可选站点） -->
      <AssessSectionCard title="可选站点" :notice="`${unselected.length} 个未展示`" fill>
        <template #actions>
          <el-button size="small" :disabled="!unselected.length" @click="selectAll">全部加入展示</el-button>
        </template>
        <el-input
          v-model="leftQuery" clearable placeholder="搜索站点名 / ID"
          size="small" class="as-ads-search"
        />
        <div v-loading="loading" class="as-ads-list">
          <div v-for="t in filteredUnselected" :key="t.id" class="as-ads-item">
            <div class="as-ads-item__info">
              <span class="as-ads-item__name">{{ t.name }}</span>
              <span class="as-mono">{{ t.id }}</span>
            </div>
            <el-button v-perm="'config:write'" size="small" text type="primary" @click="toggle(t.id, true)">加入</el-button>
          </div>
          <div v-if="!filteredUnselected.length" class="as-empty">
            {{ options.length && !unselected.length ? '所有站点均已加入展示' : '未获取到可选站点，请稍后重试或检查取数服务' }}
          </div>
        </div>
      </AssessSectionCard>

      <!-- 右：实时监控展示站点（已选） -->
      <AssessSectionCard
        title="实时监控展示站点"
        :notice="!selected.length && options.length ? '至少保留一个站点；未配置时默认展示全部站点' : ''"
        fill
      >
        <template #actions>
          <el-button size="small" :disabled="!selected.length" @click="clearSelected">全部移出</el-button>
        </template>
        <el-input
          v-model="rightQuery" clearable placeholder="搜索已展示站点"
          size="small" class="as-ads-search"
        />
        <div v-loading="loading" class="as-ads-list">
          <div v-for="t in filteredSelected" :key="t.id" class="as-ads-item is-selected">
            <div class="as-ads-item__info">
              <span class="as-ads-item__name">{{ t.name }}</span>
              <span class="as-mono">{{ t.id }}</span>
            </div>
            <el-button v-perm="'config:write'" size="small" text type="danger" @click="toggle(t.id, false)">移出</el-button>
          </div>
          <div v-if="!filteredSelected.length" class="as-empty">
            {{ selected.length ? '无匹配站点' : '尚未选择展示站点（保存时至少保留一个）' }}
          </div>
        </div>
      </AssessSectionCard>
    </div>

    <div v-if="dirty && selected.length" class="as-foot">
      <span class="as-inline-warn">有未保存的修改，点击右上角「保存设置」后生效</span>
    </div>
  </div>
</template>

<script setup>
import { computed, onMounted, ref } from 'vue';
import { ElMessage } from 'element-plus';

import AssessPageHeader from '../../components/assess/AssessPageHeader.vue';
import AssessSectionCard from '../../components/assess/AssessSectionCard.vue';
import { fetchAssessmentTeams, saveAssessmentTeams } from '@shared/api/dashboards.js';

const loading = ref(true);
const saving = ref(false);
const savedInfo = ref(false);
const loaded = ref(false);
const source = ref('');
const sourceError = ref('');
const options = ref([]);
const selected = ref([]);
const baseline = ref([]);
const leftQuery = ref('');
const rightQuery = ref('');

const asId = (v) => String(v);
const dirty = computed(() => {
  const a = [...selected.value].sort();
  const b = [...baseline.value].sort();
  return a.length !== b.length || a.some((id, i) => id !== b[i]);
});
const sourceLabel = computed(() => {
  if (!loaded.value) return '';
  return source.value === 'fallback' ? '本地兜底缓存' : '风神实时';
});
const selectedSet = computed(() => new Set(selected.value));
const unselected = computed(() => options.value.filter((t) => !selectedSet.value.has(t.id)));
const selectedItems = computed(() => options.value.filter((t) => selectedSet.value.has(t.id)));
const filterBy = (list, q) => {
  const s = q.trim().toLowerCase();
  return s ? list.filter((t) => t.name.toLowerCase().includes(s) || t.id.toLowerCase().includes(s)) : list;
};
const filteredUnselected = computed(() => filterBy(unselected.value, leftQuery.value));
const filteredSelected = computed(() => filterBy(selectedItems.value, rightQuery.value));

async function load() {
  loading.value = true;
  try {
    const res = await fetchAssessmentTeams();
    if (!res) throw new Error('站点配置加载失败');
    options.value = (res.all || [])
      .map((t) => ({ id: asId(t.id), name: String(t.name || t.id) }))
      .filter((t) => t.id);
    const allowed = new Set(options.value.map((t) => t.id));
    selected.value = (res.teams || []).map(asId).filter((id) => allowed.has(id));
    baseline.value = [...selected.value];
    source.value = res.source || '';
    sourceError.value = res.error || '';
    loaded.value = true;
    // ok:false 仅表示上游站点目录取数失败、已回落到落盘目录；站点仍可用，
    // 不能在渲染前直接抛错把降级数据全部丢掉（表现为「展示站点设置」空白）。
    if (res.ok === false) {
      const msg = res.error || '站点目录取数失败，当前展示上次落盘的站点';
      if (options.value.length) ElMessage.warning(msg);
      else ElMessage.error(msg);
    }
  } catch (e) {
    ElMessage.error(e?.message || '站点配置加载失败');
  } finally {
    loading.value = false;
  }
}

function toggle(id, checked) {
  const next = new Set(selected.value);
  if (checked) {
    if (!next.has(id)) { next.add(id); savedInfo.value = false; }
  } else if (next.delete(id)) {
    savedInfo.value = false;
  }
  selected.value = options.value.map((t) => t.id).filter((x) => next.has(x));
}

function selectAll() {
  selected.value = options.value.map((t) => t.id);
  savedInfo.value = false;
}

function clearSelected() {
  selected.value = [];
  savedInfo.value = false;
}

async function save() {
  if (!selected.value.length) {
    ElMessage.warning('至少保留一个站点');
    return;
  }
  saving.value = true;
  savedInfo.value = false;
  try {
    const res = await saveAssessmentTeams([...selected.value]);
    if (!res || res.ok === false) throw new Error(res?.error || '保存失败');
    selected.value = (res.teams || selected.value).map(asId);
    baseline.value = [...selected.value];
    savedInfo.value = true;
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
.as-ads-layout { flex: 1 1 auto; min-height: 0; display: flex; gap: var(--sp-12); }
.as-ads-search { flex: none; }
.as-ads-list { flex: 1 1 auto; min-height: 0; overflow: auto; display: flex; flex-direction: column; gap: var(--sp-6); padding-top: var(--sp-8); }
.as-ads-item {
  display: flex; align-items: center; gap: var(--sp-8);
  padding: var(--sp-8) var(--sp-10); border: 1px solid var(--el-border-color-lighter);
  border-radius: var(--el-border-radius-base); background: var(--el-bg-color);
}
.as-ads-item.is-selected { border-left: 3px solid var(--c-brand); background: var(--c-brand-soft); }
.as-ads-item__info { flex: 1 1 auto; min-width: 0; display: flex; flex-direction: column; gap: 2px; }
.as-ads-item__name { font-weight: var(--fw-medium); color: var(--el-text-color-primary); overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
</style>
