<template>
  <div class="tester">
    <div class="tester-bar">
      <el-input v-model="keyword" placeholder="搜索服务或方法，如 日程 / calendar / todo" clearable style="width: 320px" />
      <el-button link type="primary" :loading="loadingCatalog" @click="loadCatalog">刷新目录</el-button>
      <span class="tip">{{ methodCount }} 个方法可用 · 来自 CLI 在线 schema</span>
    </div>
    <el-alert v-if="catalogError" type="error" :closable="false" show-icon class="tester-alert">{{ catalogError }}</el-alert>

    <div class="tester-body">
      <div class="tester-left">
        <div v-for="g in groups" :key="g.name" class="grp">
          <div class="grp-h">{{ g.name }} <span class="grp-n">{{ g.methods.length }}</span></div>
          <div class="grp-desc">{{ g.description }}</div>
          <div
            v-for="m in g.methods" :key="m.name" class="method"
            :class="{ active: selected && selected.name === m.name }"
            :title="m.description" @click="select(m)"
          >{{ shortName(m.name) }}</div>
        </div>
        <el-empty v-if="!groups.length && !loadingCatalog" description="没有匹配的方法" :image-size="40" />
      </div>

      <div v-if="selected" class="tester-right">
        <div class="detail-name">{{ selected.name }}</div>
        <div class="detail-desc">{{ selected.description }}</div>
        <el-alert v-if="detailError" type="error" :closable="false" show-icon class="tester-alert">{{ detailError }}</el-alert>

        <div class="mode-bar">
          <el-button size="small" :type="mode === 'form' ? 'primary' : ''" @click="mode = 'form'">表单填写</el-button>
          <el-button size="small" :type="mode === 'raw' ? 'primary' : ''" @click="mode = 'raw'">原始 JSON</el-button>
        </div>

        <div v-if="mode === 'form'" class="form-area">
          <WecomSchemaField
            :value="formData" :schema="requestSchema" :schemas="detail && detail.schemas || {}"
            @update:value="(v) => { formData = v }"
          />
          <div v-if="!Object.keys(requestSchema.properties || {}).length" class="tip">
            该方法无需请求参数，直接执行即可。
          </div>
        </div>
        <el-input v-else v-model="rawJson" type="textarea" :rows="8" placeholder='{}' class="raw-area" />

        <div class="cmd-preview">
          <div class="cmd-label">等价命令</div>
          <code>{{ commandPreview }}</code>
        </div>

        <div class="actions">
          <el-button v-perm="'admin:bot'" type="primary" :loading="running" @click="run">执行调用</el-button>
          <el-button size="small" @click="clearForm">清空参数</el-button>
        </div>
        <pre v-if="result" class="console">{{ result }}</pre>
      </div>

      <div v-else class="tester-right placeholder">
        <el-empty description="从左侧选择一个方法，参数表单会自动生成" :image-size="60" />
      </div>
    </div>
  </div>
</template>

<script setup>
import { computed, onMounted, ref } from 'vue';
import { ElMessage } from 'element-plus';
import { wecomSchema, wecomInvoke } from '@shared/api/wecom.js';
import WecomSchemaField from './WecomSchemaField.vue';

const catalog = ref([]);
const keyword = ref('');
const loadingCatalog = ref(false);
const catalogError = ref('');
const selected = ref(null);
const detail = ref(null);
const detailError = ref('');
const detailBusy = ref(false);
const formData = ref({});
const rawJson = ref('{}');
const mode = ref('form');
const running = ref(false);
const result = ref('');

const methodCount = computed(() => catalog.value.reduce((s, g) => s + (g.methods?.length || 0), 0));

const groups = computed(() => {
  const k = keyword.value.trim().toLowerCase();
  return catalog.value
    .map((g) => ({
      ...g,
      methods: (g.methods || []).filter((m) => !k
        || g.name.toLowerCase().includes(k)
        || String(g.description || '').toLowerCase().includes(k)
        || m.name.toLowerCase().includes(k)
        || String(m.description || '').toLowerCase().includes(k)),
    }))
    .filter((g) => g.methods.length);
});

/** 解析 request 的 $ref，得到可直接渲染的 JSON Schema。 */
const requestSchema = computed(() => {
  const req = (detail.value && detail.value.request) || {};
  const schemas = (detail.value && detail.value.schemas) || {};
  if (req.$ref) {
    const name = String(req.$ref).split('/').pop();
    return schemas[name] || { type: 'object', properties: {} };
  }
  if (req.properties) return req;
  return { type: 'object', properties: {} };
});

const payload = computed(() => {
  if (mode.value === 'raw') {
    try {
      return rawJson.value.trim() ? JSON.parse(rawJson.value) : {};
    } catch {
      return null;
    }
  }
  return formData.value && typeof formData.value === 'object' ? formData.value : {};
});

const commandPreview = computed(() => {
  if (!selected.value) return '';
  const parts = selected.value.name.split('.');
  const json = payload.value === null ? '…' : JSON.stringify(payload.value);
  return `wecom-cli ${parts[0]} ${parts.slice(1).join(' ')} --json '${json}'`;
});

function parseData(r) {
  if (r && r.data !== undefined) return r.data;
  try { return JSON.parse(r?.stdout || ''); } catch { return null; }
}

async function loadCatalog() {
  loadingCatalog.value = true;
  catalogError.value = '';
  try {
    const r = await wecomSchema();
    if (!r || r.ok === false) throw new Error((r && r.error) || '目录加载失败');
    const data = parseData(r);
    catalog.value = Array.isArray(data) ? data : [];
    if (!catalog.value.length) catalogError.value = 'CLI 未返回服务目录，请检查授权与网络后重试';
  } catch (e) {
    catalogError.value = e.message || '目录加载失败';
  } finally {
    loadingCatalog.value = false;
  }
}

async function select(m) {
  if (selected.value && selected.value.name === m.name) return;
  selected.value = m;
  detail.value = null;
  detailError.value = '';
  formData.value = {};
  rawJson.value = '{}';
  result.value = '';
  loadDetail();
}

async function loadDetail() {
  const m = selected.value;
  if (!m) return;
  detailBusy.value = true;
  try {
    const r = await wecomSchema(m.name);
    if (!r || r.ok === false) throw new Error((r && r.error) || '参数定义加载失败');
    detail.value = parseData(r) || {};
  } catch (e) {
    detailError.value = e.message || '参数定义加载失败';
  } finally {
    detailBusy.value = false;
  }
}

async function run() {
  if (!selected.value) return;
  if (payload.value === null) {
    ElMessage.error('请求 JSON 格式不正确');
    return;
  }
  running.value = true;
  result.value = '';
  try {
    const parts = selected.value.name.split('.');
    const r = await wecomInvoke({
      service: parts[0],
      method: parts.slice(1).join('.'),
      json: payload.value,
    });
    result.value = JSON.stringify(r, null, 2).slice(0, 20000);
    if (!r || r.ok === false) ElMessage.error((r && r.error) || '调用失败');
    else ElMessage.success('调用成功');
  } catch (e) {
    result.value = e.message || '调用失败';
    ElMessage.error(e.message || '调用失败');
  } finally {
    running.value = false;
  }
}

function clearForm() {
  formData.value = {};
  rawJson.value = '{}';
  result.value = '';
}

function shortName(name) {
  const parts = String(name).split('.');
  return parts.length > 2 ? `${parts[1]}.${parts.slice(2).join('.')}` : name;
}

onMounted(loadCatalog);
</script>

<style scoped>
.tester-bar { display: flex; align-items: center; gap: var(--sp-8); flex-wrap: wrap; margin-bottom: var(--sp-8); }
.tester-alert { margin-bottom: var(--sp-8); }
.tester-body { display: grid; grid-template-columns: 260px 1fr; gap: var(--sp-12); }
.tester-left { border: 1px solid var(--el-border-color-lighter); border-radius: 4px; max-height: 440px; overflow: auto; }
.grp { padding: 6px 8px; border-bottom: 1px solid var(--el-border-color-lighter); }
.grp-h { font-weight: 600; font-size: 13px; }
.grp-n { color: var(--el-text-color-secondary); font-weight: normal; }
.grp-desc { color: var(--el-text-color-secondary); font-size: 11px; line-height: 1.4; margin-bottom: 4px; }
.method { padding: 5px 8px; font-size: 12px; cursor: pointer; border-radius: 3px; }
.method:hover { background: var(--el-fill-color-light); }
.method.active { background: var(--el-color-primary-light-9); color: var(--el-color-primary); font-weight: 600; }
.tester-right { border: 1px solid var(--el-border-color-lighter); border-radius: 4px; padding: var(--sp-12); max-height: 440px; overflow: auto; }
.tester-right.placeholder { display: flex; align-items: center; justify-content: center; }
.detail-name { font-weight: 700; font-size: 14px; }
.detail-desc { color: var(--el-text-color-secondary); font-size: 12px; margin: 4px 0 8px; line-height: 1.5; }
.mode-bar { display: flex; gap: var(--sp-8); margin-bottom: var(--sp-8); }
.form-area { min-height: 60px; }
.cmd-preview { margin-top: var(--sp-12); background: #f5f7fa; border-radius: 4px; padding: 8px; }
.cmd-label { font-size: 11px; color: var(--el-text-color-secondary); margin-bottom: 4px; }
.cmd-preview code { font-size: 12px; word-break: break-all; white-space: pre-wrap; }
.actions { margin-top: var(--sp-12); display: flex; gap: var(--sp-8); }
.console { margin-top: var(--sp-12); padding: var(--sp-12); max-height: 220px; overflow: auto; background: #f5f7fa; border-radius: 4px; font-size: 12px; white-space: pre-wrap; word-break: break-all; }
.tip { color: var(--el-text-color-secondary); font-size: 12px; }
</style>
