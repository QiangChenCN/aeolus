<template>
  <div class="as-page as-sq">
    <AssessPageHeader
      v-model:month="month"
      title="服务质量设置"
      :saving="saving"
      :saved="savedInfo"
      :updated-at="updatedAt"
      :updated-by="updatedBy"
      @month-change="load"
      @save="save"
    >
      <template #meta>
        <span
          v-if="weightSum.filled"
          class="as-pill"
          :class="Math.abs(weightSum.sum - 100) > 0.1 ? 'as-pill--error' : 'as-pill--info'"
        >权重项合计 {{ weightSum.sum }}%</span>
      </template>
    </AssessPageHeader>

    <div class="as-sq-layout">
      <!-- 左侧：考核项导航。每个考核项的计分方式、分层方式与阈值完成度一目了然 -->
      <aside class="as-sq-nav">
        <div class="as-sq-nav__title">考核项（{{ metrics.length }}）</div>
        <button
          v-for="m in metrics" :key="m.key" type="button"
          class="as-sq-nav__item" :class="{ 'is-active': activeMetric === m.key }"
          @click="activeMetric = m.key"
        >
          <span class="as-sq-nav__name">{{ m.name }}</span>
          <span class="as-sq-nav__tags">
            <span class="as-sq-nav__kind">{{ kindLabel(kinds[m.key]) }}</span>
            <span class="as-sq-nav__layer">{{ layeringLabel(layeringOf(m.key)) }}</span>
          </span>
          <span class="as-sq-nav__bar">
            <span class="as-sq-nav__fill" :style="{ width: fillPct(m.key) + '%' }" />
          </span>
          <span class="as-sq-nav__count">{{ tiersOf(m.key).length }} 档 · 阈值 {{ fillCount(m.key) }}/{{ fillTotal(m.key) }}</span>
        </button>
      </aside>

      <!-- 右侧：当前考核项的评分规则与阈值矩阵（只展示需要独立填写的代表格） -->
      <AssessSectionCard
        v-if="activeMetric" :title="`${activeMetricName} · 评分规则`"
        :notice="!configured ? `${month} 月份尚未保存过配置，保存后生效` : ''"
        fill
      >
        <div class="as-sq-scroll">
          <div class="as-sq-basic">
            <div class="as-sq-field">
              <label>计分方式</label>
              <el-select v-model="kinds[activeMetric]" size="small" placeholder="请选择" class="as-sq-field-ctrl">
                <el-option v-for="k in kindOptions" :key="k.key" :label="k.name" :value="k.key" />
              </el-select>
            </div>
            <div class="as-sq-field">
              <label>{{ kinds[activeMetric] === 'adjust' ? '得分区间' : '指标权重' }}</label>
              <div v-if="kinds[activeMetric] === 'weight'" class="as-sq-range">
                <el-input-number
                  v-model="weights[activeMetric]" :min="0" :max="100"
                  :controls="false" size="small" placeholder="—"
                  @change="resetSaved"
                />
                <span class="as-unit">%（权重项合计须为 100%）</span>
              </div>
              <div v-else-if="kinds[activeMetric] === 'adjust'" class="as-sq-range">
                <el-input-number
                  v-model="ranges[activeMetric].min" :controls="false" size="small" placeholder="下限"
                  @change="resetSaved"
                />
                <span class="as-unit">~</span>
                <el-input-number
                  v-model="ranges[activeMetric].max" :controls="false" size="small" placeholder="上限"
                  @change="resetSaved"
                />
                <span class="as-unit">分</span>
              </div>
              <span v-else class="as-unit">先选计分方式</span>
            </div>
            <div class="as-sq-field as-sq-field--wide">
              <label>分层方式</label>
              <el-select v-model="layering[activeMetric]" size="small" class="as-sq-field-ctrl" @change="resetSaved">
                <el-option v-for="l in layeringOptions" :key="l.key" :label="l.name" :value="l.key" />
              </el-select>
              <span class="as-meta">{{ layeringHint(layeringOf(activeMetric)) }}</span>
            </div>
          </div>

          <div class="as-sq-block">
            <div class="as-sq-block__head">
              <span class="as-sq-block__title">档位（得分锚点）</span>
              <span class="as-meta">{{ directionHint(activeMetric) }}</span>
              <el-button
                v-perm="'config:write'" size="small" text type="primary" class="as-sq-block__act"
                @click="addTier(activeMetric)"
              >+ 档位</el-button>
            </div>
            <div v-if="sortedTiers.length" class="as-sq-tiers">
              <div v-for="(t, i) in sortedTiers" :key="t.key" class="as-sq-tier">
                <span class="as-sq-tier__rank">{{ i + 1 }}</span>
                <el-input-number
                  :model-value="t.score" :min="0" :max="100"
                  :controls="false" size="small" placeholder="得分"
                  @change="(v) => setTierScore(activeMetric, t.key, v)"
                />
                <span class="as-unit">分档</span>
                <el-button
                  v-if="tiersOf(activeMetric).length > 2"
                  v-perm="'config:write'" size="small" text type="danger"
                  @click="removeTier(activeMetric, t.key)"
                >删除</el-button>
              </div>
            </div>
            <div v-else class="as-empty">未设置档位，点「+ 档位」添加（至少 2 档；留空表示该项不参与分档评分）</div>
          </div>

          <div v-if="sortedTiers.length && matrixCols.length" class="as-sq-block">
            <div class="as-sq-block__head">
              <span class="as-sq-block__title">阈值矩阵 · {{ layeringLabel(layeringOf(activeMetric)) }}</span>
              <span class="as-meta">按分层方式只展示需独立填写的场景，未分层维度自动同步</span>
            </div>
            <div class="as-sq-grid" :style="{ '--as-cols': matrixCols.length }">
              <div class="as-sq-grid__corner">档位 \ 场景</div>
              <div v-for="col in matrixCols" :key="col.key" class="as-sq-grid__head">{{ col.label }}</div>
              <template v-for="t in sortedTiers" :key="t.key">
                <div class="as-sq-grid__rowhead">{{ t.score }} 分</div>
                <div v-for="col in matrixCols" :key="col.key" class="as-sq-grid__cell">
                  <el-input-number
                    :model-value="tierValue(activeMetric, col.dt, col.wx, t.key)"
                    :min="0"
                    :max="activeMetricUnit === '%' ? 100 : undefined"
                    :controls="false" size="small" placeholder="—"
                    @change="(v) => setTier(activeMetric, col.dt, col.wx, t.key, v)"
                  />
                  <span v-if="activeMetricUnit" class="as-unit">{{ unitLabel(activeMetricUnit) }}</span>
                </div>
              </template>
            </div>
          </div>
        </div>
      </AssessSectionCard>
    </div>

    <AssessSectionCard title="特殊日期设置">
      <div class="as-sq-sp">
        <div v-for="(o, i) in dateOverrides" :key="o.id" class="as-sq-sp-row">
          <el-date-picker
            v-model="o.date" type="date" value-format="YYYY-MM-DD"
            :disabled-date="notInMonth" placeholder="选择日期" size="small" class="as-sq-sp-date"
          />
          <el-select v-model="o.treat_as" size="small" class="as-sq-sp-treat" placeholder="如何计算">
            <el-option label="按周中算" value="weekday" />
            <el-option label="按周末算" value="weekend" />
          </el-select>
          <el-button v-perm="'config:write'" size="small" text type="danger" @click="removeOverride(i)">删除</el-button>
        </div>
        <div class="as-foot">
          <el-button v-perm="'config:write'" type="primary" plain size="small" @click="addOverride">
            + 添加特殊日期
          </el-button>
          <span v-if="!dateOverrides.length" class="as-meta">暂无特殊日期（命中日期按对应周中/周末口径计算）</span>
        </div>
      </div>
    </AssessSectionCard>
  </div>
</template>

<script setup>
import { computed, onMounted, ref } from 'vue';
import { ElMessage } from 'element-plus';

import AssessPageHeader from '../../components/assess/AssessPageHeader.vue';
import AssessSectionCard from '../../components/assess/AssessSectionCard.vue';
import { useAssessMeta, fmtTime } from '../../components/assess/useAssessMeta.js';
import {
  fetchServiceQualityTargets, saveServiceQualityTargets,
} from '@shared/api/dashboards.js';

/** 档位（得分锚点）：按月、按考核项可配 {metricKey: [{key, score}]}；
 *  key 为阈值存储键；无固定/默认档位，空列表 = 该项未设置（由用户自行添加）。 */
const tiersMap = ref({});
let _tierSeq = 0;
function tiersOf(mk) {
  return tiersMap.value[mk] || [];
}

const { month, saving, savedInfo, updatedAt, updatedBy, resetSaved, markSaved } = useAssessMeta();
const metrics = ref([]);
const dateTypes = ref([]);
const weather = ref([]);
/** 该月是否配置了天气分层（false = 天气维度不参与，仅展示周中/周末两列）。 */
const weatherConfigured = ref(false);
const targets = ref({});
const weights = ref({});
const ranges = ref({});
const layering = ref({});
const layeringOptions = ref([]);
const kinds = ref({});
const kindOptions = ref([]);
const configured = ref(false);
const dateOverrides = ref([]);
const activeMetric = ref('');
let _ovId = 0;

const activeMetricName = computed(() => {
  const m = metrics.value.find((x) => x.key === activeMetric.value);
  return m ? m.name : '';
});
const activeMetricUnit = computed(() => {
  const m = metrics.value.find((x) => x.key === activeMetric.value);
  return m ? m.unit : '';
});
/** 档位按得分升序展示，与后端 sqNormTierList 落盘顺序一致 */
const sortedTiers = computed(() => tiersOf(activeMetric.value).slice().sort((a, b) => Number(a.score) - Number(b.score)));

function kindLabel(k) {
  const o = kindOptions.value.find((x) => x.key === k);
  return o ? o.name : '未选';
}
function layeringLabel(l) {
  const o = layeringOptions.value.find((x) => x.key === l);
  return o ? o.name : l;
}
function layeringHint(l) {
  return {
    none: '全部场景共用一组阈值',
    date: '周中与周末各自独立',
    weather: '各天气档各自独立，周中/周末共用',
    date_weather: '周中/周末 × 天气档各自独立',
  }[l] || '';
}
function directionHint(mk) {
  const m = metrics.value.find((x) => x.key === mk);
  return m && m.direction === 'pos' ? '高分档阈值须大于低分档' : '高分档阈值须小于低分档';
}

/** 实际参与编辑/保存的天气列：未配置天气分层时只有内部固定列 normal（「不分天气」）。 */
const wxList = computed(() =>
  weatherConfigured.value ? weather.value : [{ key: 'normal', name: '不分天气' }]
);
/** 分层锚点：取实际日期类型/天气列的首列（未配置天气时即 weekday/normal）。 */
function anchorDt() {
  return dateTypes.value[0]?.key || 'weekday';
}
function anchorWx() {
  return wxList.value[0]?.key || 'normal';
}
/** 当前考核项分层方式下，实际需要独立填写的 (dt, wx) 场景列 */
const matrixCols = computed(() => {
  const mk = activeMetric.value;
  if (!mk) return [];
  const L = layeringOf(mk);
  const dts = dateTypes.value.map((d) => ({ key: d.key, name: d.name }));
  const wxs = wxList.value.map((w) => ({ key: w.key, name: w.name }));
  let cells = [];
  if (L === 'none') cells = [{ dt: anchorDt(), wx: anchorWx(), name: '全部场景' }];
  else if (L === 'date') cells = dts.map((d) => ({ dt: d.key, wx: anchorWx(), name: d.name }));
  else if (L === 'weather') cells = wxs.map((w) => ({ dt: anchorDt(), wx: w.key, name: w.name }));
  else {
    cells = [];
    for (const d of dts) for (const w of wxs) {
      cells.push({ dt: d.key, wx: w.key, name: `${d.name} · ${w.name}` });
    }
  }
  return cells.map((c) => ({ ...c, key: `${c.dt}__${c.wx}`, label: c.name }));
});

/** 阈值填写完成度（仅统计当前分层方式下的代表格） */
function fillCount(mk) {
  const cols = matrixColsFor(mk);
  const list = tiersOf(mk);
  let n = 0;
  for (const c of cols) for (const t of list) {
    if (tierValue(mk, c.dt, c.wx, t.key) !== null) n += 1;
  }
  return n;
}
function fillTotal(mk) {
  return matrixColsFor(mk).length * tiersOf(mk).length;
}
function fillPct(mk) {
  const total = fillTotal(mk);
  return total ? Math.round((fillCount(mk) / total) * 100) : 0;
}
function matrixColsFor(mk) {
  const L = layeringOf(mk);
  const dts = dateTypes.value.map((d) => ({ key: d.key, name: d.name }));
  const wxs = wxList.value.map((w) => ({ key: w.key, name: w.name }));
  if (L === 'none') return [{ dt: anchorDt(), wx: anchorWx() }];
  if (L === 'date') return dts.map((d) => ({ dt: d.key, wx: anchorWx() }));
  if (L === 'weather') return wxs.map((w) => ({ dt: anchorDt(), wx: w.key }));
  const out = [];
  for (const d of dts) for (const w of wxs) out.push({ dt: d.key, wx: w.key });
  return out;
}

function addOverride() {
  dateOverrides.value.push({ id: _ovId++, date: '', treat_as: '' });
  resetSaved();
}
function removeOverride(i) {
  dateOverrides.value.splice(i, 1);
  resetSaved();
}
/** 日期选择器禁用非本月的日期。 */
function notInMonth(date) {
  const d = new Date(date);
  const [y, m] = month.value.split('-').map(Number);
  return d.getFullYear() !== y || d.getMonth() + 1 !== m;
}

function emptyTiers(mk) {
  const out = {};
  for (const t of tiersOf(mk)) out[t.key] = null;
  return out;
}

// ===================== 档位编辑（按考核项独立） =====================
function tierIndex(mk, key) {
  return tiersOf(mk).findIndex((t) => t.key === key);
}
function tierScoreOf(mk, key) {
  const t = tiersOf(mk).find((x) => x.key === key);
  return t && Number.isFinite(Number(t.score)) ? Number(t.score) : null;
}
function setTierScore(mk, key, v) {
  const t = tiersOf(mk).find((x) => x.key === key);
  if (!t) return;
  t.score = _num(v);
  resetSaved();
}
function addTier(mk) {
  _tierSeq += 1;
  if (!tiersMap.value[mk]) tiersMap.value[mk] = [];
  tiersMap.value[mk].push({ key: `tx${_tierSeq}_${Date.now()}`, score: null });
  resetSaved();
}
function removeTier(mk, key) {
  const list = tiersMap.value[mk] || [];
  const i = tierIndex(mk, key);
  if (i < 0 || list.length <= 2) return; // 每个考核项至少保留 2 档
  list.splice(i, 1);
  resetSaved();
}
/** 档位合法性（逐考核项）：留空 = 未设置放行；非空须 ≥2 档且每档得分 0~100 互不相同。 */
function tierListError() {
  for (const m of metrics.value) {
    const list = tiersOf(m.key);
    if (!list.length) continue; // 未设置：放行
    if (list.length < 2) return `${m.name}：至少需要 2 个档位（或全部删除表示未设置）`;
    const scores = [];
    for (const t of list) {
      const s = Number(t.score);
      if (!Number.isFinite(s) || s < 0 || s > 100) return `${m.name}：每个档位的得分须为 0~100 的数值`;
      scores.push(Math.round(s * 100) / 100);
    }
    if (new Set(scores).size !== scores.length) return `${m.name}：各档位的得分不能重复`;
  }
  return null;
}

/** 单位显示：'%'→%，'s'→秒 */
function unitLabel(u) {
  return u === 's' ? '秒' : u;
}

// ===================== 分层方式 =====================
// 四个选项决定阈值在「日期类型 / 天气」两维上的区分粒度：
//   none 不分层        → 只有锚点格可填，其余场景镜像同步
//   date 日期分层      → 每个日期类型一套（锚点在首天气列）
//   weather 天气分层   → 每个天气一套（锚点在首日期类型）
//   date_weather       → 各场景各自独立（默认）
function layeringOf(mk) {
  return layering.value[mk] || (weatherConfigured.value ? 'date_weather' : 'date');
}
/** 分层方式归一：未配置天气分层时天气维度不参与，weather / date_weather 一律按 date 展示与保存。 */
function coerceLayering(v) {
  const key = v || (weatherConfigured.value ? 'date_weather' : 'date');
  if (!weatherConfigured.value && key !== 'none') return 'date';
  return key;
}
/** 该 (dt, wx) 在本项分层方式下由哪个格子代表（未分层维度回落到首日期类型 / 首天气列）。 */
function repFor(mk, dtKey, wxKey) {
  const L = layeringOf(mk);
  if (L === 'none') return [anchorDt(), anchorWx()];
  if (L === 'date') return [dtKey, anchorWx()];
  if (L === 'weather') return [anchorDt(), wxKey];
  return [dtKey, wxKey];
}
/** 取某格某档的显示值。 */
function tierValue(mk, dtKey, wxKey, tier) {
  const cell = targets.value[mk]?.[dtKey]?.[wxKey];
  const v = cell ? cell[tier] : null;
  return v === null || v === undefined || v === '' ? null : Number(v);
}
function setTier(mk, dtKey, wxKey, tier, v) {
  if (!targets.value[mk]) targets.value[mk] = {};
  if (!targets.value[mk][dtKey]) targets.value[mk][dtKey] = {};
  if (!targets.value[mk][dtKey][wxKey]) targets.value[mk][dtKey][wxKey] = emptyTiers(mk);
  targets.value[mk][dtKey][wxKey][tier] = _num(v);
  resetSaved();
}

/** 权重项合计（用于页面提示；保存时后端也会校验 100%） */
const weightSum = computed(() => {
  let sum = 0;
  let filled = 0;
  for (const m of metrics.value) {
    if (kinds.value[m.key] !== 'weight') continue;
    const w = weights.value[m.key];
    if (w !== null && w !== undefined && w !== '') {
      sum += Number(w);
      filled += 1;
    }
  }
  return { sum: Math.round(sum * 100) / 100, filled };
});

function buildEditable(raw) {
  const t = raw || {};
  const editable = {};
  for (const m of metrics.value) {
    const src = t[m.key] || {};
    editable[m.key] = {};
    for (const dt of dateTypes.value) {
      editable[m.key][dt.key] = {};
      const srcDt = src[dt.key] || {};
      for (const wx of wxList.value) {
        const cell = srcDt[wx.key] || {};
        const cellOut = {};
        for (const tier of tiersOf(m.key)) {
          const v = cell[tier.key];
          cellOut[tier.key] = v === null || v === undefined ? null : Number(v);
        }
        editable[m.key][dt.key][wx.key] = cellOut;
      }
    }
  }
  return editable;
}

async function load() {
  resetSaved();
  try {
    const res = await fetchServiceQualityTargets(month.value);
    metrics.value = (res && res.metrics) || [];
    dateTypes.value = (res && res.date_types) || [];
    weather.value = (res && res.weather) || [];
    // 档位配置（按考核项 {metric: [{key,score}]}；空 = 该项未设置，不注入默认档位）
    const tRes = (res && res.tiers) || {};
    const tMap = {};
    for (const m of metrics.value) {
      const list = Array.isArray(tRes) ? tRes : (tRes[m.key] || []);
      tMap[m.key] = list.map((t) => ({ key: t.key, score: Number(t.score) }));
    }
    tiersMap.value = tMap;
    weatherConfigured.value = !!(res && res.weather_configured);
    configured.value = !!(res && res.configured);
    targets.value = buildEditable(res && res.targets);
    const w = (res && res.weights) || {};
    const wEdit = {};
    for (const m of metrics.value) {
      const v = w[m.key];
      wEdit[m.key] = v === null || v === undefined ? null : Number(v);
    }
    weights.value = wEdit;
    const rg = (res && res.ranges) || {};
    const rgEdit = {};
    for (const m of metrics.value) {
      const r = rg[m.key] || {};
      rgEdit[m.key] = {
        min: r.min === null || r.min === undefined ? null : Number(r.min),
        max: r.max === null || r.max === undefined ? null : Number(r.max),
      };
    }
    ranges.value = rgEdit;
    kindOptions.value = (res && res.kinds_meta) || [];
    // 未配置天气分层时，天气维度不参与 → 分层方式只保留「不分层 / 日期分层」
    layeringOptions.value = weatherConfigured.value
      ? (res && res.layering_meta) || []
      : ((res && res.layering_meta) || []).filter((l) => l.key === 'none' || l.key === 'date');
    const lv = (res && res.layering) || {};
    const lvEdit = {};
    for (const m of metrics.value) lvEdit[m.key] = coerceLayering(lv[m.key]);
    layering.value = lvEdit;
    const k = (res && res.kinds) || {};
    const kEdit = {};
    for (const m of metrics.value) {
      kEdit[m.key] = k[m.key] === undefined ? null : k[m.key];
    }
    kinds.value = kEdit;
    updatedAt.value = fmtTime(res && res.updated_at);
    updatedBy.value = (res && res.updated_by) || '';
    const ov = (res && res.date_overrides) || {};
    dateOverrides.value = Object.keys(ov).sort().map((date) => ({
      id: _ovId++, date, treat_as: ov[date] === 'weekend' ? 'weekend' : 'weekday',
    }));
    if (!metrics.value.some((m) => m.key === activeMetric.value)) {
      activeMetric.value = metrics.value[0]?.key || '';
    }
  } catch (e) {
    ElMessage.error(e.message || '加载服务质量设置失败');
  }
}

function _num(v) {
  if (v === '' || v === null || v === undefined) return null;
  const n = Number(v);
  return Number.isFinite(n) ? n : null;
}

async function save() {
  saving.value = true;
  resetSaved();
  try {
    // 档位合法性先校验（≥2 档、得分 0~100 且互不相同）
    const tierErr = tierListError();
    if (tierErr) {
      ElMessage.error(tierErr);
      return;
    }
    const body = {
      month: month.value, tiers: {}, targets: {}, weights: {}, ranges: {}, kinds: {}, layering: {},
      date_overrides: {},
    };
    for (const m of metrics.value) {
      const kind = kinds.value[m.key] ?? null;
      const w = weights.value[m.key];
      const r = ranges.value[m.key] || {};
      const metricTiers = tiersOf(m.key);
      // 该考核项的档位列表（key 稳定，分值可改；增删不影响其他考核项）
      body.tiers[m.key] = metricTiers.map((t) => ({ key: t.key, score: Number(t.score) }));
      body.kinds[m.key] = kind;
      body.layering[m.key] = layeringOf(m.key);
      // 权重项存百分比；调分项存得分区间（权重留空）
      body.weights[m.key] = kind === 'weight' ? _num(w) : null;
      body.ranges[m.key] = kind === 'adjust'
        ? { min: _num(r.min), max: _num(r.max) }
        : { min: null, max: null };
      // 按分层方式展开成完整矩阵（非代表格取其代表列的值）；阈值键 = 该考核项档位 key
      const perMetric = {};
      for (const dt of dateTypes.value) {
        const perWx = {};
        for (const wx of wxList.value) {
          const [rDt, rWx] = repFor(m.key, dt.key, wx.key);
          const cell = {};
          for (const t of metricTiers) cell[t.key] = tierValue(m.key, rDt, rWx, t.key);
          perWx[wx.key] = cell;
        }
        perMetric[dt.key] = perWx;
      }
      body.targets[m.key] = perMetric;
    }
    // 特殊日期覆盖表：日期 → 按周中/周末算（仅保留日期与计算方式都填了的条目）
    for (const o of dateOverrides.value) {
      if (o.date && (o.treat_as === 'weekday' || o.treat_as === 'weekend')) {
        body.date_overrides[o.date] = o.treat_as;
      }
    }
    const res = await saveServiceQualityTargets(body);
    if (res && res.ok) {
      ElMessage.success('服务质量设置已保存');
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
.as-sq-layout { flex: 1 1 auto; min-height: 0; display: flex; gap: var(--sp-12); }
.as-sq-nav {
  width: 220px; flex: none; display: flex; flex-direction: column; gap: var(--sp-6);
  padding: var(--sp-12); background: var(--el-fill-color-light);
  border-radius: var(--r-card); overflow: auto;
}
.as-sq-nav__title { font-weight: var(--fw-semibold); color: var(--el-text-color-regular); padding: 0 var(--sp-4) var(--sp-4); }
.as-sq-nav__item {
  display: flex; flex-direction: column; gap: var(--sp-4); align-items: flex-start;
  padding: var(--sp-8) var(--sp-10); border: 1px solid transparent; border-radius: var(--el-border-radius-base);
  background: var(--el-bg-color); cursor: pointer; text-align: left; width: 100%;
  transition: border-color var(--dur-base) ease, background var(--dur-base) ease;
}
.as-sq-nav__item:hover { border-color: var(--el-color-primary-light-5); }
.as-sq-nav__item.is-active { border-color: var(--c-brand); background: var(--c-brand-soft); }
.as-sq-nav__name { font-weight: var(--fw-semibold); color: var(--el-text-color-primary); }
.as-sq-nav__tags { display: flex; gap: var(--sp-6); font-size: 12px; color: var(--el-text-color-secondary); }
.as-sq-nav__kind { color: var(--el-color-primary); }
.as-sq-nav__bar { width: 100%; height: 3px; border-radius: var(--r-pill); background: var(--el-fill-color); overflow: hidden; }
.as-sq-nav__fill { display: block; height: 100%; background: var(--c-brand); }
.as-sq-nav__count { font-size: 12px; color: var(--el-text-color-secondary); font-variant-numeric: tabular-nums; }
.as-sq-scroll { flex: 1 1 auto; min-height: 0; overflow: auto; display: flex; flex-direction: column; gap: var(--sp-20); }
.as-sq-basic { display: flex; gap: var(--sp-16); flex-wrap: wrap; }
.as-sq-field { display: flex; flex-direction: column; gap: var(--sp-6); min-width: 170px; }
.as-sq-field--wide { flex: 1 1 260px; }
.as-sq-field label { font-size: var(--el-font-size-small); color: var(--el-text-color-secondary); font-weight: var(--fw-medium); }
.as-sq-field-ctrl { width: 100%; }
.as-sq-range { display: flex; align-items: center; gap: var(--sp-4); }
.as-sq-range :deep(.el-input-number) { width: 76px; }
.as-sq-block { display: flex; flex-direction: column; gap: var(--sp-10); }
.as-sq-block__head { display: flex; align-items: center; gap: var(--sp-12); flex-wrap: wrap; }
.as-sq-block__title { font-weight: var(--fw-semibold); color: var(--el-text-color-primary); }
.as-sq-block__act { margin-left: auto; }
.as-sq-tiers { display: flex; gap: var(--sp-8); flex-wrap: wrap; }
.as-sq-tier {
  display: flex; align-items: center; gap: var(--sp-6);
  padding: var(--sp-6) var(--sp-10); background: var(--el-fill-color-light);
  border-radius: var(--el-border-radius-base);
}
.as-sq-tier__rank {
  width: 18px; height: 18px; border-radius: 50%; background: var(--c-brand-soft);
  color: var(--c-brand-dark); font-size: 12px; font-weight: var(--fw-semibold);
  display: inline-flex; align-items: center; justify-content: center;
}
.as-sq-tier :deep(.el-input-number) { width: 66px; }
.as-sq-grid {
  display: grid; grid-template-columns: 96px repeat(var(--as-cols), minmax(124px, 1fr));
  border: 1px solid var(--el-border-color-lighter); border-radius: var(--el-border-radius-base);
  overflow: auto;
}
.as-sq-grid__corner, .as-sq-grid__head, .as-sq-grid__rowhead, .as-sq-grid__cell {
  padding: var(--sp-8) var(--sp-10); border-bottom: 1px solid var(--el-border-color-lighter);
  border-right: 1px solid var(--el-border-color-lighter);
}
.as-sq-grid__corner, .as-sq-grid__head {
  background: var(--el-fill-color-light); font-weight: var(--fw-semibold);
  font-size: var(--el-font-size-small); text-align: center;
}
.as-sq-grid__rowhead {
  background: var(--el-fill-color-lighter); font-variant-numeric: tabular-nums;
  font-weight: var(--fw-semibold); color: var(--el-text-color-regular); text-align: center;
}
.as-sq-grid__cell { display: flex; align-items: center; justify-content: center; gap: var(--sp-4); }
.as-sq-grid__cell :deep(.el-input-number) { width: 78px; }
.as-sq-sp { display: flex; flex-direction: column; gap: var(--sp-8); }
.as-sq-sp-row { display: flex; align-items: center; gap: var(--sp-8); }
.as-sq-sp-date { width: 170px; }
.as-sq-sp-treat { width: 132px; }
</style>
