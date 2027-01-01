<template>
  <div class="as-page as-ap">
    <AssessPageHeader
      v-model:month="month"
      title="时段设置"
      :saving="saving"
      :saved="savedInfo"
      :updated-at="updatedAt"
      :updated-by="updatedBy"
      :save-disabled="!editable"
      @month-change="load"
      @save="save"
    >
      <template #meta>
        <span v-if="rows.length" class="as-pill" :class="weightOk ? 'as-pill--info' : 'as-pill--warn'">
          权重合计 {{ weightTotal }}%
        </span>
      </template>
    </AssessPageHeader>

    <!-- 时间轴：直观看到当天时段划分、顺序与衔接 -->
    <AssessSectionCard title="时段分布" :fill="false">
      <template #notice>
        <span v-if="!configured" class="as-pill as-pill--warn">
          {{ month }} 月份尚未保存过配置，请添加时段或复制上月配置，保存后生效
        </span>
        <span v-if="!editable" class="as-pill as-pill--info">历史月份只读，不可修改</span>
      </template>
      <template #actions>
        <el-button
          v-perm="'config:write'" type="primary" plain
          :disabled="!editable" @click="copyPrevMonth"
        >复制上月配置</el-button>
      </template>

      <div v-if="timeline.length" class="as-ap-timeline">
        <div class="as-ap-track">
          <div
            v-for="seg in timeline" :key="seg.id"
            class="as-ap-seg" :style="{ left: seg.left + '%', width: seg.width + '%' }"
            :title="seg.tip"
          >
            <span class="as-ap-seg__name">{{ seg.name || '未命名' }}</span>
            <span class="as-ap-seg__time">{{ seg.start }}–{{ seg.end }}{{ seg.nextDay ? '（次日）' : '' }}</span>
          </div>
        </div>
        <div class="as-ap-scale">
          <span>00:00</span><span>06:00</span><span>12:00</span><span>18:00</span><span>24:00</span>
        </div>
        <div v-if="gapHints.length" class="as-ap-hints">
          <span v-for="(h, i) in gapHints" :key="i" class="as-inline-warn">{{ h }}</span>
        </div>
      </div>
      <div v-else class="as-empty">暂无时段，点击下方「+ 添加时段」或「复制上月配置」开始设置</div>
    </AssessSectionCard>

    <!-- 时段明细：保留全部字段编辑、排序与删除 -->
    <AssessSectionCard :title="`考核时段明细（${rows.length} 个）`" fill>
      <el-table :data="rows" border height="100%" row-key="id" class="as-table as-table--fill">
        <el-table-column label="序号" width="64" align="center">
          <template #default="{ $index }"><span class="as-mono">{{ $index + 1 }}</span></template>
        </el-table-column>
        <el-table-column label="时段名称" min-width="150">
          <template #default="{ row }">
            <el-input v-model="row.name" :disabled="!editable" placeholder="如 午高峰" maxlength="20" @change="resetSaved" />
          </template>
        </el-table-column>
        <el-table-column label="开始时间" min-width="126" align="center">
          <template #default="{ row }">
            <el-time-picker
              v-model="row.start" format="HH:mm" value-format="HH:mm"
              :clearable="false" :disabled="!editable" placeholder="HH:mm" class="as-ap-time"
              @change="resetSaved"
            />
          </template>
        </el-table-column>
        <el-table-column label="结束时间" min-width="126" align="center">
          <template #default="{ row }">
            <el-time-picker
              v-model="row.end" format="HH:mm" value-format="HH:mm"
              :clearable="false" :disabled="!editable" placeholder="HH:mm" class="as-ap-time"
              @change="resetSaved"
            />
          </template>
        </el-table-column>
        <el-table-column label="时段时长(h)" min-width="112" align="center">
          <template #default="{ row }"><span class="as-mono">{{ durationLabel(row) }}</span></template>
        </el-table-column>
        <el-table-column label="单量要求" min-width="110" align="center">
          <template #default="{ row }">
            <el-input-number
              v-model="row.orders" :min="0" :max="999" :precision="0"
              :controls="false" :disabled="!editable" @change="resetSaved"
            />
          </template>
        </el-table-column>
        <el-table-column label="有效在线时长要求(h)" min-width="176" align="center">
          <template #default="{ row }">
            <el-input-number
              v-model="row.online" :min="0" :max="24" :step="0.5" :precision="2"
              :controls="false" :disabled="!editable" @change="resetSaved"
            />
          </template>
        </el-table-column>
        <el-table-column label="时段权重" min-width="136" align="center">
          <template #default="{ row }">
            <div class="as-pct-cell">
              <el-input-number
                v-model="row.weight" :min="0" :max="100" :precision="2"
                :controls="false" :disabled="!editable" @change="resetSaved"
              />
              <span class="as-unit">%</span>
            </div>
          </template>
        </el-table-column>
        <el-table-column label="时段系数" min-width="120" align="center">
          <template #default="{ row }">
            <el-input-number
              v-model="row.coefficient" :min="0" :max="10" :precision="2"
              :controls="false" :disabled="!editable" @change="resetSaved"
            />
          </template>
        </el-table-column>
        <el-table-column label="操作" width="160" align="center" fixed="right">
          <template #default="{ $index }">
            <el-button v-perm="'config:write'" link :disabled="!editable || $index === 0" @click="move($index, -1)">上移</el-button>
            <el-button v-perm="'config:write'" link :disabled="!editable || $index === rows.length - 1" @click="move($index, 1)">下移</el-button>
            <el-button v-perm="'config:write'" link type="danger" :disabled="!editable" @click="removeRow($index)">删除</el-button>
          </template>
        </el-table-column>
      </el-table>

      <div class="as-foot">
        <el-button v-perm="'config:write'" type="primary" plain :disabled="!editable" @click="addRow">
          + 添加时段
        </el-button>
      </div>
    </AssessSectionCard>
  </div>
</template>

<script setup>
import { computed, onMounted, ref } from 'vue';
import { ElMessage, ElMessageBox } from 'element-plus';

import AssessPageHeader from '../../components/assess/AssessPageHeader.vue';
import AssessSectionCard from '../../components/assess/AssessSectionCard.vue';
import { useAssessMeta, fmtTime } from '../../components/assess/useAssessMeta.js';
import {
  fetchPeriodConfig, savePeriodConfig,
} from '@shared/api/dashboards.js';

const { month, saving, savedInfo, updatedAt, updatedBy, resetSaved, markSaved } = useAssessMeta();
const rows = ref([]);
const configured = ref(false);
const editable = ref(true);
let _rid = 0;

/** 时间轴分段：按行顺序与时段时长映射到 24h 刻度，仅作可视化，不改变数据 */
const timeline = computed(() => {
  let used = 0;
  return rows.value.map((r) => {
    const dur = durationValue(r.start, r.end);
    const h = dur === null ? 0 : Math.min(dur, 24);
    const left = Math.min(100, (used / 24) * 100);
    const width = Math.max(0, Math.min(100 - left, (h / 24) * 100));
    used += h;
    return {
      id: r.id,
      name: r.name || '未命名',
      start: r.start,
      end: r.end,
      nextDay: !!toMin(r.end) && !!toMin(r.start) && toMin(r.end) <= toMin(r.start),
      left,
      width,
      tip: `${r.name || '未命名'} ${r.start}–${r.end} · ${dur === null ? '—' : dur.toFixed(2) + 'h'} · 单量 ${r.orders ?? '—'}`,
    };
  });
});
/** 相邻时段首尾衔接提示（仅提示，不自动改写用户配置） */
const gapHints = computed(() => {
  const out = [];
  for (let i = 1; i < rows.value.length; i++) {
    const prev = rows.value[i - 1];
    const cur = rows.value[i];
    if (prev.end && cur.start && prev.end !== cur.start) {
      out.push(`第 ${i} 段结束 ${prev.end} 与第 ${i + 1} 段开始 ${cur.start} 不衔接`);
    }
  }
  return out;
});
const weightTotal = computed(() =>
  Math.round(rows.value.reduce((s, r) => s + numOr(r.weight, 0), 0) * 100) / 100,
);
const weightOk = computed(() => Math.abs(weightTotal.value - 100) <= 0.1);

function numOr(v, fallback) {
  if (v === '' || v === null || v === undefined) return fallback;
  const n = Number(v);
  return Number.isFinite(n) ? n : fallback;
}

function toMin(v) {
  const m = /^([01]\d|2[0-3]):([0-5]\d)$/.exec(String(v || ''));
  return m ? Number(m[1]) * 60 + Number(m[2]) : null;
}

/** 与后端 periodDurationH 同口径：左闭右开，end <= start 视为次日。 */
function durationValue(start, end) {
  const a = toMin(start);
  const b = toMin(end);
  if (a === null || b === null) return null;
  let d = b - a;
  if (d <= 0) d += 1440;
  return Math.round((d / 60) * 100) / 100;
}

function durationLabel(row) {
  const d = durationValue(row.start, row.end);
  return d === null ? '—' : d.toFixed(2);
}

function addHours(hhmm, hours) {
  const a = toMin(hhmm);
  if (a === null) return '00:00';
  const total = (a + Math.round(hours * 60)) % 1440;
  return `${String(Math.floor(total / 60)).padStart(2, '0')}:${String(total % 60).padStart(2, '0')}`;
}

function toRow(p = {}) {
  const start = p.start || '00:00';
  const end = p.end || '00:00';
  return {
    id: ++_rid,
    name: p.name || '',
    start,
    end,
    orders: numOr(p.orders, 0),
    online: numOr(p.effective_online_req_h, durationValue(start, end) ?? 0),
    weight: numOr(p.weight, 100),
    coefficient: numOr(p.coefficient, 1),
  };
}

function fillRows(list) {
  rows.value = (list || []).map((p) => toRow(p));
  resetSaved();
}

async function load() {
  resetSaved();
  try {
    const res = await fetchPeriodConfig(month.value);
    configured.value = !!(res && res.configured);
    editable.value = !res || res.editable !== false;
    updatedAt.value = fmtTime(res && res.updated_at);
    updatedBy.value = (res && res.updated_by) || '';
    // 未保存过的月份不预填任何默认时段：从空列表开始，或复制上月配置。
    fillRows(configured.value ? (res && res.periods) : []);
  } catch (e) {
    ElMessage.error(e.message || '加载时段设置失败');
  }
}

function validate() {
  const seen = new Set();
  for (let i = 0; i < rows.value.length; i++) {
    const r = rows.value[i];
    const no = `第 ${i + 1} 行`;
    const name = String(r.name || '').trim();
    if (!name) return `${no}：时段名称不能为空`;
    if (seen.has(name)) return `${no}：时段名称「${name}」重复`;
    seen.add(name);
    if (toMin(r.start) === null || toMin(r.end) === null) return `${no}：起止时间格式须为 HH:MM`;
    const o = numOr(r.orders, null);
    if (o === null || o < 0 || !Number.isInteger(o)) return `${no}：单量要求须为非负整数`;
    const h = numOr(r.online, null);
    if (h === null || h < 0) return `${no}：有效在线时长要求须为非负数字`;
    const w = numOr(r.weight, null);
    if (w === null || w < 0 || w > 100) return `${no}：时段权重须在 0~100 之间`;
    const c = numOr(r.coefficient, null);
    if (c === null || c < 0 || c > 10) return `${no}：时段系数须在 0~10 之间`;
  }
  return '';
}

async function save() {
  if (!editable.value) return;
  const err = validate();
  if (err) {
    ElMessage.warning(err);
    return;
  }
  saving.value = true;
  resetSaved();
  try {
    const periods = rows.value.map((r) => ({
      start: r.start,
      end: r.end,
      name: String(r.name).trim(),
      orders: numOr(r.orders, 0),
      effective_online_req_h: numOr(r.online, 0),
      weight: numOr(r.weight, 100),
      coefficient: numOr(r.coefficient, 1),
    }));
    const res = await savePeriodConfig({ month: month.value, periods });
    if (res && res.ok) {
      ElMessage.success('时段设置已保存');
      configured.value = true;
      markSaved(res);
      fillRows(res.periods);
      savedInfo.value = true;
    } else {
      ElMessage.error((res && res.error) || '保存失败');
    }
  } catch (e) {
    ElMessage.error(e.message || '保存失败');
  } finally {
    saving.value = false;
  }
}

/** 当前选中月份的上一个月（YYYY-MM），跨年自动回落到上年 12 月。 */
function prevMonthOf(ym) {
  const [y, m] = String(ym).split('-').map(Number);
  const d = new Date(y, m - 2, 1);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`;
}

/** 复制上月配置：确认后载入上月已保存的时段列表，点「保存设置」后写入当前月。 */
async function copyPrevMonth() {
  if (!editable.value) return;
  const src = prevMonthOf(month.value);
  let res;
  try {
    res = await fetchPeriodConfig(src);
  } catch (e) {
    ElMessage.error(e.message || '读取上月配置失败');
    return;
  }
  if (!res || !res.configured || !Array.isArray(res.periods) || !res.periods.length) {
    ElMessage.warning(`${src}（上月）尚未保存过配置，无可复制`);
    return;
  }
  try {
    await ElMessageBox.confirm(
      `将用 ${src}（上月）的 ${res.periods.length} 个时段覆盖当前编辑内容，覆盖后需点击「保存设置」才会生效。是否继续？`,
      '复制上月配置',
      { type: 'warning', confirmButtonText: '复制', cancelButtonText: '取消' },
    );
  } catch (e) {
    return; // 取消
  }
  fillRows(res.periods);
  ElMessage.success(`已载入 ${src}（上月）的配置，点击「保存设置」后生效`);
}

function addRow() {
  if (!editable.value) return;
  const last = rows.value[rows.value.length - 1];
  const start = last ? last.end : '00:00';
  rows.value.push(toRow({
    start,
    end: addHours(start, 2),
    name: '',
    orders: 0,
    weight: 100,
    coefficient: 1,
    effective_online_req_h: 2,
  }));
  resetSaved();
}

function move(i, delta) {
  const j = i + delta;
  if (j < 0 || j >= rows.value.length) return;
  const arr = rows.value.slice();
  [arr[i], arr[j]] = [arr[j], arr[i]];
  rows.value = arr;
  resetSaved();
}

function removeRow(i) {
  rows.value.splice(i, 1);
  resetSaved();
}

onMounted(load);
</script>

<style scoped>
.as-ap-timeline { display: flex; flex-direction: column; gap: var(--sp-8); }
.as-ap-track {
  position: relative; height: 52px; border-radius: var(--el-border-radius-base);
  background: var(--el-fill-color-light); overflow: hidden;
}
.as-ap-seg {
  position: absolute; top: 0; bottom: 0; display: flex; flex-direction: column;
  align-items: center; justify-content: center; gap: 2px; padding: 0 var(--sp-4);
  background: var(--c-brand-soft); border-right: 2px solid var(--c-brand);
  color: var(--el-text-color-primary); overflow: hidden;
}
.as-ap-seg:nth-child(even) { background: var(--el-color-primary-light-8); }
.as-ap-seg__name { font-weight: var(--fw-semibold); font-size: var(--el-font-size-small); white-space: nowrap; }
.as-ap-seg__time { font-size: 11px; color: var(--el-text-color-secondary); white-space: nowrap; font-variant-numeric: tabular-nums; }
.as-ap-scale { display: flex; justify-content: space-between; font-size: 11px; color: var(--el-text-color-secondary); font-variant-numeric: tabular-nums; }
.as-ap-hints { display: flex; gap: var(--sp-12); flex-wrap: wrap; }
.as-ap-time { width: 100% !important; }
.as-ap-time :deep(.el-input__wrapper) { padding-left: var(--sp-8); padding-right: var(--sp-8); }
</style>
