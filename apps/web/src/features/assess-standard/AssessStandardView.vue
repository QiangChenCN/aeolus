<template>
  <div class="as-page as-sg">
    <AssessPageHeader
      v-model:month="month"
      title="标准达成设置"
      hint="为所选月份单独配置参与站点与各自标准"
      :saving="saving"
      :saved="savedInfo"
      :updated-at="updatedAt"
      :updated-by="updatedBy"
      @month-change="load"
      @save="save"
    />

    <div class="as-sg-layout">
      <!-- 左侧：参与站点清单（搜索 + 添加 + 切换） -->
      <aside class="as-sg-side">
        <div class="as-sg-side__head">
          <span class="as-sg-side__title">参与站点（{{ teamRows.length }}）</span>
          <el-select
            v-model="addTeam" filterable placeholder="添加站点" class="as-sg-add"
            @change="onAddTeam"
          >
            <el-option v-for="t in availableToAdd" :key="t.id" :label="t.name" :value="String(t.id)" />
          </el-select>
        </div>
        <el-input
          v-if="teamRows.length" v-model="siteFilter" clearable placeholder="搜索站点名 / ID"
          size="small" class="as-sg-search"
        />
        <div v-if="!teamRows.length" class="as-empty">
          <template v-if="!configured">
            {{ month }} 月份<strong>尚未保存过考核配置</strong>：用上方「添加站点」选择参与考核的站点，保存后该月才生效。
          </template>
          <template v-else>
            {{ month }} 月份已保存为空（无参与站点）。用上方「添加站点」加入站点；留空表示该月不参与考核。
          </template>
        </div>
        <div v-else class="as-sg-list">
          <button
            v-for="row in filteredRows" :key="row.tid" type="button"
            class="as-sg-site" :class="{ 'is-active': row.tid === activeTid }"
            @click="activeTid = row.tid"
          >
            <span class="as-sg-site__name">{{ teamName(row.tid) }}</span>
            <span class="as-sg-site__id as-mono">{{ row.tid }}</span>
            <span class="as-sg-site__meta">
              门槛 {{ row.cfg.thresholdPct ?? '—' }}% · 封顶 {{ row.cfg.capPct ?? '—' }}%
            </span>
          </button>
          <div v-if="!filteredRows.length" class="as-empty">无匹配站点</div>
        </div>
      </aside>

      <!-- 右侧：选中站点的档位阶梯与三项参数 -->
      <AssessSectionCard
        v-if="activeRow" :title="`${teamName(activeRow.tid)} · 运力标准`"
        :notice="!configured ? `${month} 月份尚未保存过配置，保存后生效` : ''"
        fill
      >
        <template #actions>
          <span class="as-mono">{{ activeRow.tid }}</span>
          <el-button v-perm="'config:write'" type="danger" plain size="small" @click="onRemoveTeam(activeRow.tid)">
            移除该站点
          </el-button>
        </template>

        <div class="as-sg-scroll">
          <div class="as-sg-block">
            <div class="as-sg-block__head">
              <span class="as-sg-block__title">五档运力标准</span>
              <span class="as-meta">按档位填写对应的单量与时长要求</span>
            </div>
            <div class="as-sg-levels">
              <div v-for="lv in LEVEL_NO" :key="lv" class="as-sg-level">
                <div class="as-sg-level__badge">标准 {{ lv }}</div>
                <div class="as-sg-level__field">
                  <label>单量</label>
                  <el-input-number
                    v-model="activeRow.cfg.levels[lv - 1].orders"
                    :min="0" :max="999" :controls="false"
                    @change="resetSaved"
                  />
                </div>
                <div class="as-sg-level__field">
                  <label>时长(h)</label>
                  <el-input-number
                    v-model="activeRow.cfg.levels[lv - 1].hours"
                    :min="0" :max="24" :step="0.5" :precision="1" :controls="false"
                    @change="resetSaved"
                  />
                </div>
              </div>
            </div>
          </div>

          <div class="as-sg-block">
            <div class="as-sg-block__head">
              <span class="as-sg-block__title">达成与计分参数</span>
            </div>
            <div class="as-sg-params">
              <div class="as-sg-param">
                <label>门槛（%）</label>
                <div class="as-pct-cell">
                  <el-input-number
                    v-model="activeRow.cfg.thresholdPct" :min="0" :max="100" :controls="false"
                    placeholder="未设置" @change="resetSaved"
                  />
                  <span class="as-unit">%</span>
                </div>
                <span class="as-meta">低于门槛标红预警</span>
              </div>
              <div class="as-sg-param">
                <label>封顶（%）</label>
                <div class="as-pct-cell">
                  <el-input-number
                    v-model="activeRow.cfg.capPct" :min="0" :max="200" :controls="false"
                    placeholder="未设置" @change="resetSaved"
                  />
                  <span class="as-unit">%</span>
                </div>
                <span class="as-meta">达成率计算上限</span>
              </div>
              <div class="as-sg-param">
                <label>背单时长（h）</label>
                <div class="as-pct-cell">
                  <el-input-number
                    v-model="activeRow.cfg.carryHours" :min="0" :max="24" :step="0.5" :precision="1"
                    :controls="false" placeholder="4" @change="resetSaved"
                  />
                  <span class="as-unit">h</span>
                </div>
                <span class="as-meta">全天背单时长门槛</span>
              </div>
            </div>
          </div>
        </div>
      </AssessSectionCard>

      <el-empty v-else description="从左侧选择或添加站点以配置该月运力标准" :image-size="72" class="as-sg-empty" />
    </div>
  </div>
</template>

<script setup>
import { computed, onMounted, ref } from 'vue';
import { ElMessage } from 'element-plus';

import AssessPageHeader from '../../components/assess/AssessPageHeader.vue';
import AssessSectionCard from '../../components/assess/AssessSectionCard.vue';
import { useAssessMeta, fmtTime } from '../../components/assess/useAssessMeta.js';
import { fetchTeams, fetchStandardGradeGlobal, saveStandardGradeGlobal } from '@shared/api/dashboards.js';

const LEVEL_NO = [1, 2, 3, 4, 5];
/* 新增站点时的初始值（仅作填充，用户可随意改；不构成"默认档位"） */
const FILL_LEVELS = [
  { level: 1, orders: 18, hours: 6 },
  { level: 2, orders: 21, hours: 6 },
  { level: 3, orders: 26, hours: 6 },
  { level: 4, orders: 32, hours: 7 },
  { level: 5, orders: 39, hours: 8 },
];
const FILL_THRESHOLD = 80;
const FILL_CAP = 100;
const FILL_CARRY_HOURS = 4;

const { month, saving, savedInfo, updatedAt, updatedBy, resetSaved, markSaved } = useAssessMeta();
const allTeams = ref([]);
const teams = ref({});
const configured = ref(false);
const addTeam = ref('');
const siteFilter = ref('');
const activeTid = ref('');

function teamName(tid) {
  const t = (allTeams.value || []).find((x) => String(x.id) === String(tid));
  return t ? t.name : String(tid);
}

const availableToAdd = computed(() =>
  (allTeams.value || []).filter((t) => !(String(t.id) in teams.value)),
);
/* 站点表格数据：每行一个站点（{ tid, cfg }），cfg 即该站点的档位 / 门槛配置 */
const teamRows = computed(() =>
  Object.entries(teams.value).map(([tid, cfg]) => ({ tid, cfg })),
);
const filteredRows = computed(() => {
  const q = siteFilter.value.trim().toLowerCase();
  if (!q) return teamRows.value;
  return teamRows.value.filter((r) =>
    r.tid.toLowerCase().includes(q) || teamName(r.tid).toLowerCase().includes(q),
  );
});
const activeRow = computed(() => teamRows.value.find((r) => r.tid === activeTid.value) || null);

function newSite() {
  return {
    levels: FILL_LEVELS.map((l) => ({ ...l })),
    thresholdPct: FILL_THRESHOLD,
    capPct: FILL_CAP,
    carryHours: FILL_CARRY_HOURS,
  };
}

function onAddTeam(tid) {
  if (!tid) return;
  const key = String(tid);
  if (!(key in teams.value)) teams.value[key] = newSite();
  addTeam.value = '';
  activeTid.value = key;
  siteFilter.value = '';
  resetSaved();
}

function onRemoveTeam(tid) {
  const key = String(tid);
  const idx = teamRows.value.findIndex((r) => r.tid === key);
  delete teams.value[key];
  if (activeTid.value === key) {
    const rest = teamRows.value;
    activeTid.value = rest[Math.min(idx, rest.length - 1)]?.tid || '';
  }
  resetSaved();
}

async function load() {
  resetSaved();
  try {
    const t = await fetchTeams();
    allTeams.value = (t && t.teams) || [];
  } catch (e) { /* 忽略：站点列表不影响核心配置 */ }
  try {
    const res = await fetchStandardGradeGlobal(month.value);
    configured.value = !!(res && res.configured);
    const nt = {};
    for (const [tid, cfg] of Object.entries((res && res.teams) || {})) {
      const lv = (cfg.levels || []).slice(0, 5);
      while (lv.length < 5) lv.push(FILL_LEVELS[lv.length]);
      nt[String(tid)] = {
        levels: lv.map((x, i) => ({
          level: i + 1, orders: Number(x.orders) || 0, hours: Number(x.hours) || 0,
        })),
        thresholdPct: cfg.threshold_pct != null ? Number(cfg.threshold_pct) : null,
        capPct: cfg.cap_pct != null ? Number(cfg.cap_pct) : null,
        carryHours: cfg.carry_min_hours != null ? Number(cfg.carry_min_hours) : FILL_CARRY_HOURS,
      };
    }
    teams.value = nt;
    if (!activeTid.value || !(activeTid.value in nt)) {
      activeTid.value = Object.keys(nt)[0] || '';
    }
    updatedAt.value = fmtTime(res && res.updated_at);
    updatedBy.value = (res && res.updated_by) || '';
  } catch (e) {
    ElMessage.error(e.message || '加载标准达成设置失败');
  }
}

function _levels(arr) {
  return (arr || []).map((l) => ({
    level: l.level, orders: Number(l.orders) || 0, hours: Number(l.hours) || 0,
  }));
}

/** 门槛/封顶：清空输入框 = 未设置（存null），与后端「未设置」语义一致。 */
function _pct(v) {
  if (v === '' || v === null || v === undefined) return null;
  const n = Number(v);
  return Number.isFinite(n) ? n : null;
}

/** 背单时长：清空/非法 → 默认 4 小时（与后端 sgNormCarry 一致）。 */
function _carry(v) {
  if (v === '' || v === null || v === undefined) return FILL_CARRY_HOURS;
  const n = Number(v);
  return Number.isFinite(n) ? Math.max(0, Math.min(24, n)) : FILL_CARRY_HOURS;
}

async function save() {
  saving.value = true;
  resetSaved();
  try {
    const body = { month: month.value, teams: {} };
    for (const [tid, cfg] of Object.entries(teams.value)) {
      body.teams[tid] = {
        levels: _levels(cfg.levels),
        threshold_pct: _pct(cfg.thresholdPct),
        cap_pct: _pct(cfg.capPct),
        carry_min_hours: _carry(cfg.carryHours),
      };
    }
    const res = await saveStandardGradeGlobal(body);
    if (res && res.ok) {
      ElMessage.success('标准达成设置已保存');
      markSaved(res);
      configured.value = true;
    } else if (res && res.error) {
      ElMessage.error(res.error);
    }
  } catch (e) {
    ElMessage.error(e.message || '保存失败');
  } finally {
    saving.value = false;
  }
}

onMounted(load);
</script>

<style scoped>
.as-sg-layout { flex: 1 1 auto; min-height: 0; display: flex; gap: var(--sp-12); }
.as-sg-side {
  width: 268px; flex: none; display: flex; flex-direction: column; gap: var(--sp-8);
  padding: var(--sp-12); background: var(--el-fill-color-light); border-radius: var(--r-card);
  min-height: 0;
}
.as-sg-side__head { display: flex; flex-direction: column; gap: var(--sp-8); }
.as-sg-side__title { font-weight: var(--fw-semibold); color: var(--el-text-color-regular); }
.as-sg-add { width: 100%; }
.as-sg-search { flex: none; }
.as-sg-list { flex: 1 1 auto; min-height: 0; overflow: auto; display: flex; flex-direction: column; gap: var(--sp-6); }
.as-sg-site {
  display: flex; flex-direction: column; gap: var(--sp-2); align-items: flex-start;
  padding: var(--sp-8) var(--sp-10); border: 1px solid transparent; border-radius: var(--el-border-radius-base);
  background: var(--el-bg-color); cursor: pointer; text-align: left; width: 100%;
  transition: border-color var(--dur-base) ease, background var(--dur-base) ease;
}
.as-sg-site:hover { border-color: var(--el-color-primary-light-5); }
.as-sg-site.is-active { border-color: var(--c-brand); background: var(--c-brand-soft); }
.as-sg-site__name { font-weight: var(--fw-semibold); color: var(--el-text-color-primary); }
.as-sg-site__id { font-size: 12px; }
.as-sg-site__meta { font-size: 12px; color: var(--el-text-color-secondary); }
.as-sg-scroll { flex: 1 1 auto; min-height: 0; overflow: auto; display: flex; flex-direction: column; gap: var(--sp-20); }
.as-sg-block { display: flex; flex-direction: column; gap: var(--sp-10); }
.as-sg-block__head { display: flex; align-items: center; gap: var(--sp-12); flex-wrap: wrap; }
.as-sg-block__title { font-weight: var(--fw-semibold); color: var(--el-text-color-primary); }
.as-sg-levels { display: flex; flex-direction: column; gap: var(--sp-6); }
.as-sg-level {
  display: flex; align-items: center; gap: var(--sp-12);
  padding: var(--sp-8) var(--sp-12); background: var(--el-fill-color-light);
  border-radius: var(--el-border-radius-base);
}
.as-sg-level__badge {
  width: 76px; flex: none; text-align: center; font-weight: var(--fw-semibold);
  color: var(--c-brand-dark); background: var(--c-brand-soft);
  border-radius: var(--el-border-radius-base); padding: var(--sp-4) 0; font-size: var(--el-font-size-small);
}
.as-sg-level__field { display: flex; align-items: center; gap: var(--sp-8); flex: 1 1 0; }
.as-sg-level__field label { font-size: var(--el-font-size-small); color: var(--el-text-color-secondary); flex: none; }
.as-sg-level__field :deep(.el-input-number) { width: 120px; }
.as-sg-params { display: flex; gap: var(--sp-12); flex-wrap: wrap; }
.as-sg-param {
  flex: 1 1 180px; display: flex; flex-direction: column; gap: var(--sp-6);
  padding: var(--sp-12); border: 1px solid var(--el-border-color-lighter);
  border-radius: var(--el-border-radius-base);
}
.as-sg-param label { font-weight: var(--fw-semibold); font-size: var(--el-font-size-small); }
.as-sg-param :deep(.el-input-number) { max-width: 140px; }
.as-sg-empty { flex: 1 1 auto; display: flex; align-items: center; justify-content: center; }
</style>
